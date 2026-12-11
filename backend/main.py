import io
import json
import os
import re
import time
import wave
from collections import deque
from pathlib import Path
from threading import Lock
from typing import Annotated
from urllib.request import urlopen

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError

import providers
from schemas import Proposal, Provider, SequenceProposal

load_dotenv(Path(__file__).with_name(".env"))

MAX_AUDIO_BYTES = 2_000_000
SAMPLE_RATE = 16000
CATALOG_URL = "https://vehiculo-iot-ingrid.duckdns.org/vehicles/1/commands"
NEGATION = re.compile(r"\b(no|nunca|jamás|tampoco)\b", re.IGNORECASE)
SEQUENCE_SEPARATOR = re.compile(r"\s+(?:y(?:\s+(?:luego|despu[eé]s))?|luego|despu[eé]s)\s+", re.IGNORECASE)
REJECT_TRANSCRIPT = re.compile(r"\b(no|nunca|jamás|tampoco|y|luego|después|además)\b", re.IGNORECASE)
attempts = deque()
rate_lock = Lock()

app = FastAPI(title="Baymax", description="Servicio auxiliar de interpretación de voz.")


@app.middleware("http")
async def check_upload(request: Request, call_next):
    if request.method == "POST" and request.url.path == "/voice/interpret":
        length = request.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdecimal() or len(length) > 8:
            return JSONResponse({"detail": "Falta un tamaño de solicitud válido."}, 411)
        if int(length) > MAX_AUDIO_BYTES + 65536:
            return JSONResponse({"detail": "El audio supera el límite de 2 MB."}, 413)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in os.getenv(
        "VOICE_ALLOWED_ORIGINS", "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5500,http://127.0.0.1:5500"
    ).split(",") if x.strip()],
    allow_methods=["POST"],
    allow_headers=["Content-Type"],
)


def reserve_request():
    with rate_lock:
        now = time.monotonic()
        while attempts and now - attempts[0] >= 60:
            attempts.popleft()
        if len(attempts) >= 10:
            raise HTTPException(429, "Límite del servicio alcanzado. Espera un minuto.")
        attempts.append(now)


def read_catalog():
    try:
        with urlopen(CATALOG_URL, timeout=6) as response:
            items = json.load(response)
        catalog = {
            str(item["codigo"]): item["nombre"]
            for item in items if item["activo"] == 1 and item["nombre"] not in {
                "GIRAR_IZQUIERDA", "GIRAR_DERECHA"
            }
        }
        if not catalog:
            raise ValueError("Catálogo vacío")
        return catalog
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(502, "No se pudo consultar el catálogo IoT.") from exc


def validate_audio(audio: UploadFile) -> bytes:
    mime = (audio.content_type or "").split(";")[0].strip().lower()
    if mime not in {"audio/wav", "audio/x-wav"}:
        raise HTTPException(415, "Se requiere un archivo WAV.")
    payload = audio.file.read(MAX_AUDIO_BYTES + 1)
    if len(payload) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "El audio supera el límite de 2 MB.")
    try:
        with wave.open(io.BytesIO(payload), "rb") as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, SAMPLE_RATE):
                raise HTTPException(422, "El WAV debe ser mono PCM de 16 bits y 16 kHz.")
            frames = wav.getnframes()
            if frames > SAMPLE_RATE * 8:
                raise HTTPException(422, "La grabación supera los ocho segundos.")
            samples = wav.readframes(frames)
    except (wave.Error, EOFError):
        raise HTTPException(422, "No se pudo leer el WAV.") from None
    if len(samples) != frames * 2:
        raise HTTPException(422, "La grabación está incompleta.")
    if not any(samples):
        raise HTTPException(422, "No se detectó audio.")
    return payload


@app.post(
    "/voice/interpret",
    response_model=Proposal | SequenceProposal,
)
def interpret_voice(
    provider: Annotated[Provider, Form()],
    audio: Annotated[UploadFile | None, File()] = None,
    transcript: Annotated[str | None, Form(max_length=1000)] = None,
) -> Proposal | SequenceProposal:
    if (audio is None) == (transcript is None):
        raise HTTPException(422, "Envía audio o la transcripción de una instrucción.")
    if transcript is not None:
        transcript = transcript.strip()
        if not transcript or NEGATION.search(transcript):
            return Proposal.rejected(transcript)
    try:
        settings = providers.required_settings(provider)
    except LookupError as exc:
        raise HTTPException(503, str(exc)) from None
    reserve_request()
    wav = validate_audio(audio) if audio is not None else None
    catalog = read_catalog()
    catalog_json = json.dumps(catalog, ensure_ascii=False)

    def interpret_text(text):
        return providers.interpret(provider, settings, None, catalog_json, transcript=text)

    def is_allowed(proposal):
        return (
            proposal.valido and proposal.transcripcion.strip()
            and not REJECT_TRANSCRIPT.search(proposal.transcripcion)
            and proposal.codigo in catalog and proposal.duracion_ms >= 500
        )

    try:
        proposal = None
        if transcript is None:
            proposal = providers.interpret(provider, settings, wav, catalog_json)
            transcript = proposal.transcripcion.strip()
        if not transcript or NEGATION.search(transcript):
            return Proposal.rejected(transcript)
        parts = [part.strip(" ,.;") for part in SEQUENCE_SEPARATOR.split(transcript)]
        if len(parts) > 2 or any(not part or REJECT_TRANSCRIPT.search(part) for part in parts):
            return Proposal.rejected(transcript)
        if len(parts) == 2:
            actions = [interpret_text(part) for part in parts]
            if not all(is_allowed(action) and catalog.get(action.codigo) != "DETENER" for action in actions):
                return Proposal.rejected(transcript)
            return SequenceProposal(valido=True, transcripcion=transcript, acciones=actions)
        proposal = proposal if proposal is not None else interpret_text(transcript)
    except ValidationError:
        raise HTTPException(502, "El proveedor devolvió una propuesta inválida.") from None
    except Exception as exc:
        status = getattr(exc, "status_code", getattr(exc, "code", None))
        if status == 403 and provider == "gemini" and "free tier is not available" in str(exc).lower():
            raise HTTPException(403, "El proyecto de Gemini no tiene acceso al nivel gratuito. Selecciona Groq o configura un proyecto elegible.") from None
        if status in {401, 403}:
            raise HTTPException(403, "El proveedor rechazó el acceso. Revisa la clave y el proyecto.") from None
        if status == 429:
            raise HTTPException(429, "La cuota del proveedor se agotó.") from None
        if isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower():
            raise HTTPException(504, "El proveedor tardó demasiado en responder.") from None
        raise HTTPException(502, "No se pudo interpretar el audio con el proveedor.") from None
    return proposal if is_allowed(proposal) else Proposal.rejected(transcript)

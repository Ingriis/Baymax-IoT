import io
import json
import os
import re
import secrets
import time
import wave
from collections import deque
from pathlib import Path
from threading import Lock
from typing import Annotated
from urllib.request import urlopen

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPBearer
from pydantic import ValidationError

import providers
from schemas import Proposal, Provider

load_dotenv(Path(__file__).with_name(".env"))

MAX_AUDIO_BYTES = 2_000_000
SAMPLE_RATE = 16000
CATALOG_URL = "https://vehiculo-iot-ingrid.duckdns.org/vehicles/1/commands"
REJECT_TRANSCRIPT = re.compile(r"\b(no|nunca|jamás|tampoco|y|luego|después|además)\b", re.IGNORECASE)
attempts = deque()
rate_lock = Lock()

app = FastAPI(title="Baymax", description="Servicio auxiliar de interpretación de voz.")


@app.middleware("http")
async def check_upload(request: Request, call_next):
    if request.method == "POST" and request.url.path == "/voice/interpret":
        configured = os.getenv("VOICE_ACCESS_TOKEN", "").strip()
        if not configured:
            return JSONResponse({"detail": "Configura el token de acceso del servicio."}, 503)
        authorization = request.headers.get("Authorization", "")
        if not secrets.compare_digest(authorization.encode(), f"Bearer {configured}".encode()):
            return JSONResponse({"detail": "Token de acceso incorrecto."}, 401)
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
    allow_headers=["Authorization", "Content-Type"],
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
            for item in items if item["activo"] == 1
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
    response_model=Proposal,
    dependencies=[Depends(HTTPBearer(auto_error=False))],
)
def interpret_voice(provider: Annotated[Provider, Form()], audio: Annotated[UploadFile, File()]) -> Proposal:
    try:
        settings = providers.required_settings(provider)
    except LookupError as exc:
        raise HTTPException(503, str(exc)) from None
    reserve_request()
    wav = validate_audio(audio)
    catalog = read_catalog()
    try:
        proposal = providers.interpret(provider, settings, wav, json.dumps(catalog, ensure_ascii=False))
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
    transcript = proposal.transcripcion.strip()
    if (not proposal.valido or not transcript or REJECT_TRANSCRIPT.search(transcript)
            or proposal.codigo not in catalog or proposal.duracion_ms < 500):
        return Proposal.rejected(transcript)
    return proposal

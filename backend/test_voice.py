import io
import unittest
import wave
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

import main
from schemas import Proposal


def wav_bytes(seconds=1):
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\x00\x01" * 16000 * seconds)
    return output.getvalue()


class VoiceTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(main.providers, "required_settings", return_value=("test-key", "test-model")))
        self.enterContext(patch.object(main, "read_catalog", return_value={"1": "AVANZAR"}))
        self.provider = self.enterContext(patch.object(main.providers, "interpret"))
        self.client = self.enterContext(TestClient(main.app))
        main.attempts.clear()

    def send(self, audio=None, provider="gemini", mime="audio/wav"):
        return self.client.post(
            "/voice/interpret",
            headers={"Origin": "http://localhost:5500"},
            data={"provider": provider},
            files={"audio": ("test.wav", wav_bytes() if audio is None else audio, mime)},
        )

    def test_valid_proposal_on_both_routes(self):
        self.provider.return_value = Proposal(
            valido=True, transcripcion="Avanza", codigo="1", duracion_ms=500
        )
        for provider in ("gemini", "groq"):
            with self.subTest(provider=provider):
                result = self.send(provider=provider)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json(), self.provider.return_value.model_dump())
                self.assertEqual(self.provider.call_args.args[0], provider)
                self.assertEqual(result.headers["access-control-allow-origin"], "http://localhost:5500")

    def test_accepts_browser_transcript_without_audio(self):
        self.provider.return_value = Proposal(
            valido=True, transcripcion="Sube las horquillas", codigo="1", duracion_ms=725
        )
        response = self.client.post("/voice/interpret", files={
            "provider": (None, "groq"),
            "transcript": (None, "Sube las horquillas"),
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["codigo"], "1")
        self.assertIsNone(self.provider.call_args.args[2])
        self.assertEqual(self.provider.call_args.kwargs["transcript"], "Sube las horquillas")

    def test_two_actions_are_validated_in_spoken_order(self):
        self.enterContext(patch.object(main, "read_catalog", return_value={
            "5": "SUBIR_HORQUILLAS", "1": "AVANZAR",
        }))
        self.provider.side_effect = [
            Proposal(valido=True, transcripcion="sube las horquillas", codigo="5", duracion_ms=600),
            Proposal(valido=True, transcripcion="avanza", codigo="1", duracion_ms=500),
        ]
        result = self.client.post("/voice/interpret", files={
            "provider": (None, "groq"), "transcript": (None, "sube las horquillas y avanza"),
        })
        self.assertEqual(result.status_code, 200)
        self.assertEqual([item["codigo"] for item in result.json()["acciones"]], ["5", "1"])
        self.assertEqual([call.kwargs["transcript"] for call in self.provider.call_args_list],
                         ["sube las horquillas", "avanza"])

    def test_sequence_is_rejected_as_a_whole_if_second_action_is_invalid(self):
        self.provider.side_effect = [
            Proposal(valido=True, transcripcion="avanza", codigo="1", duracion_ms=500),
            Proposal.rejected("salta"),
        ]
        result = self.client.post("/voice/interpret", files={
            "provider": (None, "groq"), "transcript": (None, "avanza y salta"),
        })
        self.assertFalse(result.json()["valido"])
        self.assertNotIn("acciones", result.json())

    def test_rejects_unknown_codes_negation_and_multiple_orders(self):
        for code, transcript in [("99", "Avanza"), ("1", "No avances"), ("1", "Avanza y gira")]:
            with self.subTest(code=code, transcript=transcript):
                self.provider.return_value = Proposal(
                    valido=True, transcripcion=transcript, codigo=code, duracion_ms=500
                )
                self.assertEqual(self.send().json(), Proposal.rejected(transcript).model_dump())

    def test_rejects_invalid_and_overlong_audio(self):
        self.assertEqual(self.send(audio=b"not a wav").status_code, 422)
        self.assertEqual(self.send(audio=wav_bytes(9)).status_code, 422)
        self.assertEqual(self.send(mime="text/plain").status_code, 415)
        self.provider.assert_not_called()

    def test_reports_missing_settings(self):
        with patch.object(main.providers, "required_settings", side_effect=LookupError("Proveedor sin configurar")):
            self.assertEqual(self.send().status_code, 503)
        self.provider.assert_not_called()

    def test_explains_unavailable_gemini_free_tier(self):
        class GeminiPermissionError(Exception):
            code = 403

        self.provider.side_effect = GeminiPermissionError("The Gemini API free tier is not available for this project.")
        result = self.send(provider="gemini")
        self.assertEqual(result.status_code, 403)
        self.assertIn("nivel gratuito", result.json()["detail"])

    def test_reports_quota_and_timeout(self):
        class QuotaError(Exception):
            status_code = 429

        for error, status in [(QuotaError(), 429), (TimeoutError(), 504)]:
            with self.subTest(status=status):
                self.provider.side_effect = error
                self.assertEqual(self.send().status_code, status)


class ProviderAdapterTests(unittest.TestCase):
    proposal = Proposal(valido=True, transcripcion="Avanza", codigo="1", duracion_ms=500)

    def test_gemini_sends_audio_and_requests_json(self):
        with patch("google.genai.Client") as constructor:
            client = constructor.return_value.__enter__.return_value
            generate = client.models.generate_content
            generate.return_value = SimpleNamespace(text=self.proposal.model_dump_json())
            result = main.providers.interpret("gemini", ("key", "model"), wav_bytes(), '{"1":"AVANZAR"}')
            self.assertEqual(result, self.proposal)
            self.assertEqual(generate.call_args.kwargs["contents"][1].inline_data.mime_type, "audio/wav")
            self.assertEqual(generate.call_args.kwargs["config"].response_mime_type, "application/json")
            self.assertEqual(generate.call_args.kwargs["config"].response_json_schema, Proposal.model_json_schema())

    def test_groq_uses_whisper_transcript(self):
        with patch("groq.Groq") as constructor:
            client = constructor.return_value.__enter__.return_value
            client.audio.transcriptions.create.return_value = SimpleNamespace(text="Avanza")
            generated = self.proposal.model_copy(update={"transcripcion": "Otro texto"})
            client.chat.completions.create.return_value = SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=generated.model_dump_json()))]
            )
            result = main.providers.interpret("groq", ("key", "model"), wav_bytes(), '{"1":"AVANZAR"}')
            self.assertEqual(result, self.proposal)
            self.assertEqual(client.audio.transcriptions.create.call_args.kwargs["language"], "es")

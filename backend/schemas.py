from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

Provider = Literal["gemini", "groq"]


class Proposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    valido: bool
    transcripcion: str = Field(max_length=1000)
    codigo: str | None
    duracion_ms: int = Field(ge=0, le=1000)

    @classmethod
    def rejected(cls, transcript: str) -> "Proposal":
        return cls(valido=False, transcripcion=transcript, codigo=None, duracion_ms=0)


class SequenceProposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    valido: Literal[True]
    transcripcion: str = Field(max_length=1000)
    acciones: list[Proposal] = Field(min_length=2, max_length=2)

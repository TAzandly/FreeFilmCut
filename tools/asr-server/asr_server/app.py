from __future__ import annotations

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .engine import get_whisper, health_payload
from .models import DEFAULT_TIER, TIERS
from .pipeline import transcribe_wav_bytes

app = FastAPI(title="asr-server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return health_payload()


@app.post("/v1/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(DEFAULT_TIER),
    language: str = Form("auto"),
):
    if model not in TIERS:
        raise HTTPException(400, detail=f"unknown model: {model}")
    data = await file.read()
    if not data:
        raise HTTPException(400, detail="empty file")
    try:
        get_whisper(model)
        return transcribe_wav_bytes(data, tier=model, language=language)
    except FileNotFoundError as e:
        raise HTTPException(503, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(500, detail=str(e)) from e
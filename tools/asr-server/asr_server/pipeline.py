from __future__ import annotations

import tempfile
from pathlib import Path

from .engine import get_whisper
from .transcribe import map_whisper_result


def transcribe_wav_bytes(
    wav_bytes: bytes,
    *,
    tier: str,
    language: str | None,
) -> dict:
    model = get_whisper(tier)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        f.write(wav_bytes)
        tmp = Path(f.name)
    try:
        lang = None if not language or language == "auto" else language
        segments_iter, info = model.transcribe(
            str(tmp),
            language=lang,
            word_timestamps=True,
            vad_filter=True,
        )
        segments = list(segments_iter)
        text = "".join(s.text for s in segments).strip()
        return map_whisper_result(
            text=text,
            language=getattr(info, "language", None) or language or "unknown",
            segments=segments,
        )
    finally:
        tmp.unlink(missing_ok=True)
from __future__ import annotations

from typing import Any, Iterable


def map_whisper_result(
    *,
    text: str,
    language: str,
    segments: Iterable[Any],
) -> dict[str, Any]:
    out_segments = []
    out_words = []
    for seg in segments:
        out_segments.append(
            {
                "text": getattr(seg, "text", "") or "",
                "start": float(getattr(seg, "start", 0.0) or 0.0),
                "end": float(getattr(seg, "end", 0.0) or 0.0),
            }
        )
        for w in getattr(seg, "words", None) or []:
            token = (getattr(w, "word", None) or getattr(w, "text", "") or "").strip()
            if not token:
                continue
            out_words.append(
                {
                    "text": token,
                    "start": float(getattr(w, "start", 0.0) or 0.0),
                    "end": float(getattr(w, "end", 0.0) or 0.0),
                }
            )
    return {
        "text": text or "",
        "language": language or "unknown",
        "segments": out_segments,
        "words": out_words,
    }
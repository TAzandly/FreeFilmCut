from __future__ import annotations

from .engine import get_whisper
from .transcribe import map_whisper_result
from .wav_decode import wav_bytes_to_float32


def transcribe_wav_bytes(
	wav_bytes: bytes,
	*,
	tier: str,
	language: str | None,
) -> dict:
	model = get_whisper(tier)
	audio = wav_bytes_to_float32(wav_bytes)
	lang = None if not language or language == "auto" else language
	segments_iter, info = model.transcribe(
		audio,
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

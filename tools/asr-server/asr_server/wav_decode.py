from __future__ import annotations

import io
import wave

import numpy as np


def wav_bytes_to_float32(wav_bytes: bytes) -> np.ndarray:
	"""Decode PCM WAV to mono float32 in [-1, 1] for faster-whisper.

	Avoids PyAV (`av.open(..., metadata_errors=...)`), which breaks on some
	av 19.x builds used with faster-whisper's file-path decode path.
	"""
	with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
		channels = wf.getnchannels()
		sample_width = wf.getsampwidth()
		n_frames = wf.getnframes()
		raw = wf.readframes(n_frames)

	if sample_width == 2:
		audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
	elif sample_width == 4:
		audio = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
	elif sample_width == 1:
		audio = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
	else:
		raise ValueError(f"unsupported WAV sample width: {sample_width}")

	if channels > 1:
		audio = audio.reshape(-1, channels).mean(axis=1)

	return np.ascontiguousarray(audio)

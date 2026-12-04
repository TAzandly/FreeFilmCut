import io
import wave

import numpy as np

from asr_server.wav_decode import wav_bytes_to_float32


def _make_wav_bytes(*, frames: int = 1600, rate: int = 16000) -> bytes:
	buf = io.BytesIO()
	with wave.open(buf, "wb") as wf:
		wf.setnchannels(1)
		wf.setsampwidth(2)
		wf.setframerate(rate)
		# silence
		wf.writeframes(b"\x00\x00" * frames)
	return buf.getvalue()


def test_wav_bytes_to_float32_mono_pcm16():
	raw = _make_wav_bytes()
	audio = wav_bytes_to_float32(raw)
	assert isinstance(audio, np.ndarray)
	assert audio.dtype == np.float32
	assert audio.ndim == 1
	assert len(audio) == 1600
	assert float(np.max(np.abs(audio))) == 0.0

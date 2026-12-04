from __future__ import annotations

from pathlib import Path
from typing import Any

from .cuda_dlls import ensure_cuda12_dll_search_path
from .device import pick_device_and_compute
from .models import DEFAULT_TIER, resolve_model_source

# Must run before ctranslate2/faster-whisper load CUDA libs.
ensure_cuda12_dll_search_path()

_models: dict[str, Any] = {}
_active_tier = DEFAULT_TIER
_device, _compute = pick_device_and_compute()
_device_note: str | None = None


def models_root() -> Path:
	import os

	base = os.environ.get("LOCALAPPDATA") or os.environ.get("HOME") or "."
	return Path(base) / "FreeFilmCut" / "models" / "faster-whisper"


def model_dir(tier: str) -> Path:
	src = resolve_model_source(tier)
	return models_root() / src.local_dirname


def _resolve_load_path(tier: str, path: Path) -> Path:
	src = resolve_model_source(tier)
	if src.subdir:
		nested = path / src.subdir
		if (nested / "model.bin").exists():
			return nested
	alt = path / f"faster-whisper-{tier}-int8"
	if (alt / "model.bin").exists():
		return alt
	return path


def _is_cuda_runtime_error(error: BaseException) -> bool:
	msg = str(error).lower()
	return any(
		token in msg
		for token in (
			"cublas",
			"cudart",
			"cudnn",
			"cuda",
			"nvrtc",
			"cannot be loaded",
			"not found or cannot be loaded",
		)
	)


def _load_whisper(load_path: Path, device: str, compute_type: str) -> Any:
	from faster_whisper import WhisperModel

	return WhisperModel(
		str(load_path),
		device=device,
		compute_type=compute_type,
	)


def get_whisper(tier: str | None = None) -> Any:
	global _active_tier, _device, _compute, _device_note

	tier = tier or DEFAULT_TIER
	if tier not in _models:
		path = model_dir(tier)
		if not path.exists():
			raise FileNotFoundError(f"model not found: {path}")
		load_path = _resolve_load_path(tier, path)

		try:
			_models[tier] = _load_whisper(load_path, _device, _compute)
		except Exception as error:
			# Device count can be >0 while cuBLAS/CUDA 12 runtime DLLs are missing.
			if _device == "cuda" and _is_cuda_runtime_error(error):
				_device_note = f"CUDA unavailable ({error}); using CPU"
				_device, _compute = "cpu", "int8"
				_models.clear()
				_models[tier] = _load_whisper(load_path, _device, _compute)
			else:
				raise
	_active_tier = tier
	return _models[tier]


def health_payload() -> dict[str, Any]:
	payload: dict[str, Any] = {
		"ok": True,
		"device": _device,
		"model": _active_tier,
		"computeType": _compute,
		"version": "0.1.0",
	}
	if _device_note:
		payload["note"] = _device_note
	return payload

from __future__ import annotations

from pathlib import Path
from typing import Any

from .device import pick_device_and_compute
from .models import DEFAULT_TIER, resolve_model_source

_models: dict[str, Any] = {}
_active_tier = DEFAULT_TIER
_device, _compute = pick_device_and_compute()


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


def get_whisper(tier: str | None = None) -> Any:
    from faster_whisper import WhisperModel

    global _active_tier
    tier = tier or DEFAULT_TIER
    if tier not in _models:
        path = model_dir(tier)
        if not path.exists():
            raise FileNotFoundError(f"model not found: {path}")
        load_path = _resolve_load_path(tier, path)
        _models[tier] = WhisperModel(
            str(load_path),
            device=_device,
            compute_type=_compute,
        )
    _active_tier = tier
    return _models[tier]


def health_payload() -> dict[str, Any]:
    return {
        "ok": True,
        "device": _device,
        "model": _active_tier,
        "computeType": _compute,
        "version": "0.1.0",
    }
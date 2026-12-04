from __future__ import annotations

from dataclasses import dataclass

TIERS = ("small", "medium", "large-v3-turbo")
DEFAULT_TIER = "large-v3-turbo"


@dataclass(frozen=True)
class ModelSource:
    tier: str
    hf_repo: str  # Hugging Face repo id for snapshot_download
    local_dirname: str
    # optional: subdirectory inside downloaded repo that contains model.bin
    subdir: str | None = None


_SOURCES = {
    "small": ModelSource(
        "small",
        "rhasspy/faster-whisper-small-int8",
        "small-int8",
    ),
    "medium": ModelSource(
        "medium",
        "mukowaty/faster-whisper-int8",
        "medium-int8",
        subdir="faster-whisper-medium-int8",
    ),
    "large-v3-turbo": ModelSource(
        "large-v3-turbo",
        "Rhizkit/faster-whisper-large-v3-turbo-int8",
        "large-v3-turbo-int8",
    ),
}


def resolve_model_source(tier: str) -> ModelSource:
    if tier not in _SOURCES:
        raise ValueError(f"unknown tier: {tier}")
    return _SOURCES[tier]
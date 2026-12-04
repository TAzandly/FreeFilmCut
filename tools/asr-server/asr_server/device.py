from __future__ import annotations


def pick_device_and_compute() -> tuple[str, str]:
    """Return (device, compute_type). Prefer CUDA; else CPU int8."""
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() > 0:
            return "cuda", "int8_float16"
    except Exception:
        pass
    return "cpu", "int8"
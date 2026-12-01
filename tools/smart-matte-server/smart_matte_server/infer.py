from __future__ import annotations

import os
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime as ort
from PIL import Image

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

def _default_model_candidates() -> list[Path]:
    local = os.environ.get("LOCALAPPDATA") or os.environ.get("HOME") or ""
    return [
        Path(local)
        / "FreeFilmCut"
        / "models"
        / "birefnet-lite-512"
        / "onnx"
        / "model_fp16.onnx",
        # Dev machine fallback used during initial bake tests
        Path(
            r"C:/Users/pc/.cursor/projects/d-GrokbotWork-FreeFilmCut/assets/birefnet-lite-512/onnx/model_fp16.onnx"
        ),
    ]


DEFAULT_MODEL_PATH = next(
    (p for p in _default_model_candidates() if p.is_file()),
    _default_model_candidates()[0],
)


def preprocess_rgb(img: Image.Image, size: tuple[int, int] = (512, 512)) -> np.ndarray:
    rgb = img.convert("RGB").resize(size, Image.BILINEAR)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return np.ascontiguousarray(np.transpose(arr, (2, 0, 1))[None, ...])


class MatteModel:
    def __init__(self, model_path: Path):
        so = ort.SessionOptions()
        providers: list[str] = []
        if "DmlExecutionProvider" in ort.get_available_providers():
            providers.append("DmlExecutionProvider")
        providers.append("CPUExecutionProvider")
        self.session = ort.InferenceSession(
            str(model_path), sess_options=so, providers=providers
        )
        self.input_name = self.session.get_inputs()[0].name
        self.providers = self.session.get_providers()
        self._inference_lock = Lock()

    def matte(self, img: Image.Image) -> Image.Image:
        with self._inference_lock:
            feed = {self.input_name: preprocess_rgb(img)}
            out = self.session.run(None, feed)[0]
            x = np.squeeze(out).astype(np.float32)
            x = 1.0 / (1.0 + np.exp(-np.clip(x, -40, 40)))
            matte = Image.fromarray((np.clip(x, 0, 1) * 255).astype(np.uint8), mode="L")
            return matte.resize(img.size, Image.BILINEAR)


def default_model_path() -> Path:
    env = os.environ.get("SMART_MATTE_MODEL")
    if env:
        return Path(env)
    for candidate in _default_model_candidates():
        if candidate.is_file():
            return candidate
    return _default_model_candidates()[0]
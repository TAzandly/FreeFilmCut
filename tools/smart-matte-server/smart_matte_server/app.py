from __future__ import annotations

import io

from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image

from .infer import MatteModel, default_model_path

app = FastAPI(title="smart-matte-server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)
_model: MatteModel | None = None


def get_model() -> MatteModel:
    global _model
    if _model is None:
        _model = MatteModel(default_model_path())
    return _model


@app.get("/health")
def health():
    m = get_model()
    return {
        "ok": True,
        "device": m.providers[0] if m.providers else "unknown",
        "model": "BiRefNet_lite-512-fp16",
        "version": "0.1.0",
    }


@app.post("/v1/matte/image")
async def matte_image(file: UploadFile = File(...)):
    data = await file.read()
    img = Image.open(io.BytesIO(data)).convert("RGB")
    matte = get_model().matte(img)
    buf = io.BytesIO()
    matte.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")
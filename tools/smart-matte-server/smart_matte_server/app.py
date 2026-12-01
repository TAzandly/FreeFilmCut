from __future__ import annotations

import io
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from PIL import Image

from .infer import MatteModel, default_model_path
from .jobs import (
    MAX_UPLOAD_BYTES,
    JobStatus,
    JobStore,
    public_job_view,
    run_video_matte_job,
)

app = FastAPI(title="smart-matte-server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)
_model: MatteModel | None = None
_job_store = JobStore()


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


def _parse_optional_float(raw: str | None) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        value = float(raw)
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail=f"invalid float: {raw}"
        ) from exc
    if not (value == value) or value < 0:  # NaN / negative
        raise HTTPException(status_code=400, detail=f"invalid float: {raw}")
    return value


@app.post("/v1/matte/video")
async def matte_video(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    startSec: str | None = Form(None),
    durationSec: str | None = Form(None),
):
    """Bake a grayscale matte MP4.

    Optional `startSec` / `durationSec` limit work to the timeline clip's
    source trim window (instead of the entire media file).
    """
    if file.size is not None and file.size > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="upload exceeds 2GB limit")
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="upload exceeds 2GB limit")

    start_sec = _parse_optional_float(startSec) or 0.0
    duration_sec = _parse_optional_float(durationSec)

    job_id = _job_store.create()
    if not _job_store.try_acquire_gpu(job_id):
        _job_store.delete(job_id)
        active = _job_store.active_gpu_job()
        raise HTTPException(
            status_code=409,
            detail={
                "message": "another GPU matte job is already running",
                "activeJobId": active.id if active else None,
                "current": active.current if active else 0,
                "total": active.total if active else 0,
                "status": active.status.value if active else None,
            },
        )

    scheduled = False
    try:
        job = _job_store.get(job_id)
        if not job or not job.work_dir:
            raise HTTPException(status_code=500, detail="failed to create job")

        suffix = Path(file.filename or "upload.mp4").suffix or ".mp4"
        input_path = job.work_dir / f"input{suffix}"
        input_path.write_bytes(data)

        background_tasks.add_task(
            run_video_matte_job,
            _job_store,
            job_id,
            input_path,
            get_model(),
            start_sec=start_sec,
            duration_sec=duration_sec,
        )
        scheduled = True
        return {
            "jobId": job_id,
            "startSec": start_sec,
            "durationSec": duration_sec,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        if not scheduled:
            _job_store.release_gpu(job_id)
            _job_store.delete(job_id)


@app.get("/v1/gpu")
def gpu_status():
    active = _job_store.active_gpu_job()
    if active is None:
        return {"busy": False}
    return {
        "busy": True,
        "jobId": active.id,
        "status": active.status.value,
        "current": active.current,
        "total": active.total,
        "etaMs": active.eta_ms,
    }


@app.get("/v1/jobs/{job_id}")
def get_job(job_id: str):
    job = _job_store.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return public_job_view(job)


@app.get("/v1/jobs/{job_id}/result")
def get_job_result(job_id: str):
    job = _job_store.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    if job.status != JobStatus.completed or not job.result_path:
        raise HTTPException(status_code=404, detail="result not available")
    if not job.result_path.is_file():
        raise HTTPException(status_code=404, detail="result file missing")
    return FileResponse(
        job.result_path,
        media_type="video/mp4",
        filename="matte.mp4",
    )
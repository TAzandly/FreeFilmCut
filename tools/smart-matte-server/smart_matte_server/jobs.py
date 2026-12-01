from __future__ import annotations

import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from threading import Lock
import numpy as np
from PIL import Image

from .encode import encode_gray_mp4, iter_video_rgb_frames, probe_video
from .infer import MatteModel

MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024


class JobStatus(str, Enum):
    pending = "pending"
    running = "running"
    completed = "completed"
    failed = "failed"


@dataclass
class JobRecord:
    id: str
    status: JobStatus = JobStatus.pending
    current: int = 0
    total: int = 0
    error: str | None = None
    result_path: Path | None = None
    started_mono: float | None = None
    work_dir: Path | None = field(default=None, repr=False)

    @property
    def eta_ms(self) -> int | None:
        if (
            self.status != JobStatus.running
            or self.current <= 0
            or self.total <= 0
            or self.started_mono is None
        ):
            return None
        elapsed = time.monotonic() - self.started_mono
        if elapsed <= 0:
            return None
        remaining_frames = self.total - self.current
        if remaining_frames <= 0:
            return 0
        ms_per_frame = (elapsed / self.current) * 1000.0
        return int(ms_per_frame * remaining_frames)


class JobStore:
    def __init__(self, results_root: Path | None = None) -> None:
        self._lock = Lock()
        self._jobs: dict[str, JobRecord] = {}
        self._gpu_job_id: str | None = None
        self.results_root = results_root or Path(tempfile.gettempdir()) / "smart-matte-jobs"
        self.results_root.mkdir(parents=True, exist_ok=True)

    def create(self, total: int = 0) -> str:
        job_id = uuid.uuid4().hex
        work_dir = self.results_root / job_id
        work_dir.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self._jobs[job_id] = JobRecord(
                id=job_id, total=max(0, total), work_dir=work_dir
            )
        return job_id

    def get(self, job_id: str) -> JobRecord | None:
        with self._lock:
            return self._jobs.get(job_id)

    def _reclaim_stale_gpu_locked(self) -> None:
        """Drop GPU lease if the holder is missing or already finished."""
        if self._gpu_job_id is None:
            return
        held = self._jobs.get(self._gpu_job_id)
        if held is None or held.status in (JobStatus.completed, JobStatus.failed):
            self._gpu_job_id = None

    def try_acquire_gpu(self, job_id: str) -> bool:
        with self._lock:
            self._reclaim_stale_gpu_locked()
            if self._gpu_job_id is not None:
                return False
            if job_id not in self._jobs:
                return False
            self._gpu_job_id = job_id
            return True

    def release_gpu(self, job_id: str) -> None:
        with self._lock:
            if self._gpu_job_id == job_id:
                self._gpu_job_id = None

    def active_gpu_job(self) -> JobRecord | None:
        with self._lock:
            self._reclaim_stale_gpu_locked()
            if self._gpu_job_id is None:
                return None
            return self._jobs.get(self._gpu_job_id)

    def set_status(self, job_id: str, status: JobStatus) -> None:
        with self._lock:
            job = self._jobs[job_id]
            job.status = status
            if status == JobStatus.running and job.started_mono is None:
                job.started_mono = time.monotonic()

    def set_error(self, job_id: str, message: str) -> None:
        with self._lock:
            job = self._jobs[job_id]
            job.error = message
            job.status = JobStatus.failed

    def set_result_path(self, job_id: str, path: Path) -> None:
        with self._lock:
            self._jobs[job_id].result_path = path

    def update_progress(self, job_id: str, *, current: int) -> None:
        with self._lock:
            job = self._jobs[job_id]
            capped = min(max(0, current), job.total) if job.total > 0 else max(0, current)
            job.current = max(job.current, capped)

    def delete(self, job_id: str) -> None:
        job = self.get(job_id)
        if job and job.work_dir and job.work_dir.is_dir():
            shutil.rmtree(job.work_dir, ignore_errors=True)
        with self._lock:
            self._jobs.pop(job_id, None)

    def remove_work_dir(self, job_id: str) -> None:
        self.delete(job_id)


def run_video_matte_job(
    store: JobStore,
    job_id: str,
    input_path: Path,
    model: MatteModel,
    *,
    start_sec: float = 0.0,
    duration_sec: float | None = None,
) -> None:
    try:
        meta = probe_video(input_path)
        store.set_status(job_id, JobStatus.running)

        # Prefer clip-window length when the editor sent trim bounds.
        if duration_sec is not None and duration_sec > 0 and meta.fps > 0:
            total = max(1, int(round(duration_sec * meta.fps)))
        else:
            total = meta.frame_count if meta.frame_count > 0 else 0
        if total > 0:
            with store._lock:
                store._jobs[job_id].total = total

        job = store.get(job_id)
        assert job and job.work_dir
        out_path = job.work_dir / "matte.mp4"
        matte_iter = _matte_frame_stream(
            input_path,
            meta,
            model,
            store,
            job_id,
            start_sec=max(0.0, start_sec),
            duration_sec=duration_sec if duration_sec and duration_sec > 0 else None,
        )
        encode_gray_mp4(matte_iter, meta.width, meta.height, meta.fps, out_path)

        store.set_result_path(job_id, out_path)
        job = store.get(job_id)
        if job and job.total > 0:
            store.update_progress(job_id, current=job.total)
        store.set_status(job_id, JobStatus.completed)
    except Exception as exc:
        store.set_error(job_id, str(exc))
    finally:
        store.release_gpu(job_id)
        try:
            input_path.unlink(missing_ok=True)
        except OSError:
            pass


def _matte_frame_stream(
    input_path: Path,
    meta,
    model: MatteModel,
    store: JobStore,
    job_id: str,
    *,
    start_sec: float = 0.0,
    duration_sec: float | None = None,
):
    total = store.get(job_id).total if store.get(job_id) else 0
    count = 0
    for rgb in iter_video_rgb_frames(
        input_path,
        meta,
        start_sec=start_sec,
        duration_sec=duration_sec,
    ):
        img = Image.fromarray(rgb, mode="RGB")
        gray = np.asarray(model.matte(img), dtype=np.uint8)
        count += 1
        if total <= 0:
            with store._lock:
                store._jobs[job_id].total = count
        store.update_progress(job_id, current=count)
        yield gray
        if total > 0 and count >= total:
            break
    if count == 0:
        raise RuntimeError("video has no decodable frames")


def public_job_view(job: JobRecord, base_url: str = "") -> dict:
    payload: dict = {
        "status": job.status.value,
        "current": job.current,
        "total": job.total,
    }
    if job.eta_ms is not None:
        payload["etaMs"] = job.eta_ms
    if job.error:
        payload["error"] = job.error
    if job.status == JobStatus.completed and job.result_path:
        payload["downloadUrl"] = f"{base_url}/v1/jobs/{job.id}/result"
    return payload
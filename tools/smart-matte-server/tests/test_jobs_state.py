import time

import pytest

from smart_matte_server.jobs import JobStatus, JobStore


def test_create_get_job():
    store = JobStore()
    job_id = store.create(total=120)
    job = store.get(job_id)
    assert job is not None
    assert job.id == job_id
    assert job.status == JobStatus.pending
    assert job.current == 0
    assert job.total == 120


def test_update_status_and_error():
    store = JobStore()
    job_id = store.create(total=10)
    store.set_status(job_id, JobStatus.running)
    store.set_error(job_id, "boom")
    job = store.get(job_id)
    assert job.status == JobStatus.failed
    assert job.error == "boom"


def test_progress_is_monotonic():
    store = JobStore()
    job_id = store.create(total=100)
    store.set_status(job_id, JobStatus.running)
    store.update_progress(job_id, current=10)
    store.update_progress(job_id, current=50)
    store.update_progress(job_id, current=30)
    assert store.get(job_id).current == 50


def test_progress_never_exceeds_total():
    store = JobStore()
    job_id = store.create(total=5)
    store.update_progress(job_id, current=99)
    assert store.get(job_id).current == 5


def test_single_flight_gpu_lock():
    store = JobStore()
    a = store.create(total=1)
    b = store.create(total=1)
    assert store.try_acquire_gpu(a) is True
    assert store.try_acquire_gpu(b) is False
    store.release_gpu(a)
    assert store.try_acquire_gpu(b) is True


def test_eta_ms_when_running():
    store = JobStore()
    job_id = store.create(total=100)
    store.set_status(job_id, JobStatus.running)
    store._jobs[job_id].started_mono = time.monotonic() - 1.0
    store.update_progress(job_id, current=50)
    job = store.get(job_id)
    assert job.eta_ms is not None
    assert job.eta_ms > 0


def test_get_missing_returns_none():
    store = JobStore()
    assert store.get("no-such-job") is None


def test_encode_gray_mp4_smoke():
    import shutil
    import tempfile
    from pathlib import Path

    import numpy as np

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not on PATH")

    from smart_matte_server.encode import encode_gray_mp4

    w, h, n = 64, 48, 5
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "out.mp4"

        def frames():
            for i in range(n):
                yield np.full((h, w), i * 40, dtype=np.uint8)

        encode_gray_mp4(frames(), w, h, 24.0, out)
        assert out.is_file()
        assert out.stat().st_size > 0
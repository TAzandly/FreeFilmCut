from __future__ import annotations

import json
import shutil
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Iterator

import numpy as np


class FfmpegNotFoundError(RuntimeError):
    pass


def require_ffmpeg() -> str:
    path = shutil.which("ffmpeg")
    if not path:
        raise FfmpegNotFoundError("ffmpeg is not on PATH")
    return path


def require_ffprobe() -> str:
    path = shutil.which("ffprobe")
    if not path:
        raise FfmpegNotFoundError("ffprobe is not on PATH (install ffmpeg)")
    return path


@dataclass(frozen=True)
class VideoMeta:
    width: int
    height: int
    fps: float
    frame_count: int


def _parse_fps(rate: str) -> float:
    if not rate or rate == "0/0":
        return 24.0
    try:
        return float(Fraction(rate))
    except (ValueError, ZeroDivisionError):
        return 24.0


def probe_video(path: Path) -> VideoMeta:
    ffprobe = require_ffprobe()
    cmd = [
        ffprobe,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-count_frames",
        "-show_entries",
        "stream=width,height,r_frame_rate,nb_read_frames",
        "-of",
        "json",
        str(path),
    ]
    out = subprocess.check_output(cmd, text=True)
    data = json.loads(out)
    streams = data.get("streams") or []
    if not streams:
        raise RuntimeError("no video stream found")
    st = streams[0]
    width = int(st["width"])
    height = int(st["height"])
    fps = _parse_fps(st.get("r_frame_rate", "24/1"))
    frame_count = int(st.get("nb_read_frames") or 0)
    return VideoMeta(width=width, height=height, fps=fps, frame_count=frame_count)


def iter_video_rgb_frames(path: Path, meta: VideoMeta) -> Iterator[np.ndarray]:
    require_ffmpeg()
    cmd = [
        shutil.which("ffmpeg") or "ffmpeg",
        "-v",
        "error",
        "-i",
        str(path),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    frame_bytes = meta.width * meta.height * 3
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    try:
        while True:
            raw = proc.stdout.read(frame_bytes)
            if not raw or len(raw) < frame_bytes:
                break
            yield np.frombuffer(raw, dtype=np.uint8).reshape(meta.height, meta.width, 3)
    finally:
        proc.stdout.close()
        proc.wait()


def encode_gray_mp4(
    gray_frames: Iterator[np.ndarray],
    width: int,
    height: int,
    fps: float,
    output_path: Path,
) -> None:
    ffmpeg = require_ffmpeg()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-video_size",
        f"{width}x{height}",
        "-r",
        str(fps),
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        str(output_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for frame in gray_frames:
            if frame.shape != (height, width):
                raise ValueError(
                    f"expected gray frame ({height}, {width}), got {frame.shape}"
                )
            proc.stdin.write(np.ascontiguousarray(frame, dtype=np.uint8).tobytes())
        proc.stdin.close()
        stderr = proc.stderr.read() if proc.stderr else b""
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(
                f"ffmpeg encode failed: {stderr.decode(errors='replace')}"
            )
    except Exception:
        proc.kill()
        proc.wait()
        raise
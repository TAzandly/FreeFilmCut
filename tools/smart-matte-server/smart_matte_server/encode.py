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


def even_dim(n: int) -> int:
    """yuv420p requires even width/height."""
    n = max(2, int(n))
    return n if n % 2 == 0 else n + 1


def probe_video(path: Path) -> VideoMeta:
    """Probe dimensions/fps without decoding every frame (`-count_frames` is too slow)."""
    ffprobe = require_ffprobe()
    cmd = [
        ffprobe,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,r_frame_rate,avg_frame_rate,nb_frames",
        "-show_entries",
        "format=duration",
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
    fps = _parse_fps(st.get("avg_frame_rate") or st.get("r_frame_rate") or "24/1")
    if fps <= 0:
        fps = _parse_fps(st.get("r_frame_rate", "24/1"))

    frame_count = 0
    nb = st.get("nb_frames")
    if nb not in (None, "N/A", "0", 0):
        try:
            frame_count = int(nb)
        except (TypeError, ValueError):
            frame_count = 0
    if frame_count <= 0:
        duration = (data.get("format") or {}).get("duration")
        try:
            dur = float(duration) if duration not in (None, "N/A") else 0.0
        except (TypeError, ValueError):
            dur = 0.0
        if dur > 0 and fps > 0:
            frame_count = max(1, int(round(dur * fps)))

    return VideoMeta(width=width, height=height, fps=fps, frame_count=frame_count)


def iter_video_rgb_frames(
    path: Path,
    meta: VideoMeta,
    *,
    start_sec: float = 0.0,
    duration_sec: float | None = None,
) -> Iterator[np.ndarray]:
    """Decode RGB frames; optional source window for clip-trim baking."""
    require_ffmpeg()
    cmd: list[str] = [shutil.which("ffmpeg") or "ffmpeg", "-v", "error"]
    if start_sec > 0:
        cmd += ["-ss", f"{start_sec:.6f}"]
    if duration_sec is not None and duration_sec > 0:
        cmd += ["-t", f"{duration_sec:.6f}"]
    cmd += [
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


def _pad_gray_even(frame: np.ndarray, width: int, height: int) -> np.ndarray:
    """Pad to even encode size; content stays top-left so UV stays aligned for odd sources."""
    out_w, out_h = even_dim(width), even_dim(height)
    if frame.shape == (out_h, out_w):
        return np.ascontiguousarray(frame, dtype=np.uint8)
    if frame.shape != (height, width):
        raise ValueError(
            f"expected gray frame ({height}, {width}), got {frame.shape}"
        )
    if out_w == width and out_h == height:
        return np.ascontiguousarray(frame, dtype=np.uint8)
    padded = np.zeros((out_h, out_w), dtype=np.uint8)
    padded[:height, :width] = frame
    return padded


def encode_gray_mp4(
    gray_frames: Iterator[np.ndarray],
    width: int,
    height: int,
    fps: float,
    output_path: Path,
) -> None:
    """
    Encode grayscale coverage as H.264 yuv420p (matte in Y).

    Browser/WebCodecs-friendly: Constrained Baseline, no B-frames, faststart
    so moov precedes mdat (BlobSource demux is reliable).
    """
    ffmpeg = require_ffmpeg()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    enc_w, enc_h = even_dim(width), even_dim(height)
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-video_size",
        f"{enc_w}x{enc_h}",
        "-r",
        str(fps),
        "-i",
        "pipe:0",
        "-an",
        "-c:v",
        "libx264",
        "-profile:v",
        "baseline",
        "-level",
        "3.1",
        "-pix_fmt",
        "yuv420p",
        "-bf",
        "0",
        "-g",
        "30",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for frame in gray_frames:
            proc.stdin.write(_pad_gray_even(frame, width, height).tobytes())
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

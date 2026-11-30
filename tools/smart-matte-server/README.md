# smart-matte-server

Local GPU image matting for FreeFilmCut using BiRefNet_lite-512 (fp16 ONNX) via ONNX Runtime DirectML.

## Setup

```bash
cd tools/smart-matte-server
pip install -r requirements.txt
```

## Model path

Set `SMART_MATTE_MODEL` to the fp16 ONNX file, or rely on the default dev path:

`C:/Users/pc/.cursor/projects/d-GrokbotWork-FreeFilmCut/assets/birefnet-lite-512/onnx/model_fp16.onnx`

```powershell
$env:SMART_MATTE_MODEL = "C:\path\to\model_fp16.onnx"
```

## Run

From `tools/smart-matte-server` (package on `PYTHONPATH`):

```bash
uvicorn smart_matte_server.app:app --host 127.0.0.1 --port 39201
```

## API

- `GET /health` — service and execution provider info
- `POST /v1/matte/image` — multipart field `file`; returns PNG grayscale matte

### Video jobs (async)

Requires `ffmpeg` and `ffprobe` on `PATH`. Only one GPU matte job runs at a time; a second `POST` returns **409**.

- `POST /v1/matte/video` — multipart field `file` (max ~2GB); returns `{ "jobId": "..." }`
- `GET /v1/jobs/{id}` — `{ status, current, total, etaMs?, error?, downloadUrl? }`
- `GET /v1/jobs/{id}/result` — grayscale matte MP4 (H.264 yuv420p, alpha in Y) when `status` is `completed`

## Tests

```bash
pytest tests/ -v
```
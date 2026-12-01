# smart-matte-server

Local GPU image/video matting for FreeFilmCut using BiRefNet_lite-512 (fp16 ONNX) via ONNX Runtime DirectML.

## Prerequisites

- Python 3.12+
- Windows GPU with DirectML (typical RTX-class card)
- **[ffmpeg](https://ffmpeg.org/)** and **ffprobe** on `PATH` (required for video jobs only)

## Setup

```bash
cd tools/smart-matte-server
pip install -r requirements.txt
```

## Model path

`ensure-server.mjs` looks for the fp16 ONNX in this order:

1. `SMART_MATTE_MODEL` (if set and the file exists)
2. `%LOCALAPPDATA%\FreeFilmCut\models\birefnet-lite-512\onnx\model_fp16.onnx`
3. Dev fallback under Cursor project `assets/birefnet-lite-512/...`

If none exist, it **downloads** BiRefNet_lite-512 automatically (with progress):

1. `https://hf-mirror.com/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx`
2. Fallback: `https://huggingface.co/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx`

Override URL with `SMART_MATTE_MODEL_URL`. Weights are **not** committed to git (~94MB).

```powershell
$env:SMART_MATTE_MODEL = "C:\path\to\model_fp16.onnx"
```

## Run (automatic)

**Preferred:** `start-filmcut.bat` calls `ensure-server.mjs`, which starts the server on `127.0.0.1:39201` if it is not already healthy. Opening the Keying → Smart Matte panel also hits `POST /api/smart-matte/ensure` once when health is down.

Manual ensure:

```bash
bun tools/smart-matte-server/ensure-server.mjs
```

## Run (manual)

From `tools/smart-matte-server` (package on `PYTHONPATH`):

```bash
uvicorn smart_matte_server.app:app --host 127.0.0.1 --port 39201
```

The server binds **loopback only** (`127.0.0.1:39201`).

## FreeFilmCut web client

In `freefilmcut/apps/web`, set (optional — the app defaults to the same URL):

```env
NEXT_PUBLIC_SMART_MATTE_URL=http://127.0.0.1:39201
```

See `apps/web/.env.example`. The Keying panel calls this base URL for image matte and async video jobs.

## API

### Health

- `GET /health` — `{ ok, device, model, version }`

### Image (sync)

- `POST /v1/matte/image` — multipart field `file` (image); response body is a **PNG grayscale matte** (single channel)

```bash
curl -s http://127.0.0.1:39201/health
curl -s -F "file=@portrait.png" http://127.0.0.1:39201/v1/matte/image -o matte.png
```

### Video jobs (async)

Requires `ffmpeg` and `ffprobe` on `PATH`. Only **one** GPU matte job runs at a time; a second `POST` returns **409**.

- `POST /v1/matte/video` — multipart field `file` (max ~2GB); returns `{ "jobId": "..." }`
- `GET /v1/jobs/{id}` — `{ status, current, total, etaMs?, error?, downloadUrl? }`
- `GET /v1/jobs/{id}/result` — grayscale matte MP4 (H.264 yuv420p, alpha in **Y**) when `status` is `completed`

Poll `GET /v1/jobs/{id}` until `status` is `completed` or `failed`, then download via `downloadUrl` or `GET /v1/jobs/{id}/result`.

## Tests

```bash
pytest tests/ -v
```
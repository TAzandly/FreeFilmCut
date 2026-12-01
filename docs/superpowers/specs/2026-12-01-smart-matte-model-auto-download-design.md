# Smart Matte model auto-download

Date: 2026-12-01  
Status: **Approved — implementing**

## Problem

BiRefNet_lite-512 `model_fp16.onnx` (~94MB) is not in git. Fresh machines fail ensure with “model not found”.

## Goals

1. If local model missing, download automatically before starting `smart-matte-server`.
2. Show download progress in the Keying → Smart Matte toast (`正在下载抠像模型… N%`).
3. Persist under `%LOCALAPPDATA%\FreeFilmCut\models\birefnet-lite-512\onnx\model_fp16.onnx`.

## Non-goals

- Committing weights to GitHub.
- Changing BiRefNet inference / bake pipeline beyond ensure + UI progress.

## Upstream URLs (pinned)

1. `https://hf-mirror.com/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx` (primary; same URL used in prior bench download)
2. `https://huggingface.co/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx` (fallback)

Override: `SMART_MATTE_MODEL_URL` (single URL, tried first).

## Flow

```
ensureSmartMatteServer / POST /api/smart-matte/ensure
  → resolve local path (env / LOCALAPPDATA / legacy assets)
  → if missing: download to .partial → rename (emit progress NDJSON)
  → spawn uvicorn
  → wait /health
```

Progress events (NDJSON on ensure script stdout / streamed by API):

- `{ "phase": "download", "percent": 0..100, "bytesReceived", "bytesTotal?" }`
- `{ "phase": "starting" }`
- `{ "phase": "ready", "ok": true }`
- `{ "phase": "error", "ok": false, "error": "..." }`

## UI

Keying panel existing bake toast: while ensure streams `download`, update description with percent; then continue bake as today.

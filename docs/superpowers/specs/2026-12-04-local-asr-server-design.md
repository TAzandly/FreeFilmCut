# Local ASR server（本机语音转写服务）

## Goal

Replace browser Whisper as the primary ASR path for **自动字幕** and **智能剪口播** with a local sidecar (same pattern as `smart-matte-server`): faster-whisper on **prebuilt CTranslate2 int8** weights, CUDA when NVIDIA is present else CPU, always returning **word-level timestamps**.

## Approach

Add `tools/asr-server` (FastAPI + `ensure-server.mjs`). On ensure: create an isolated venv if needed, `pip install` faster-whisper deps, download the selected CT2 int8 model into `%LOCALAPPDATA%\FreeFilmCut\models\…`, spawn uvicorn on loopback, wait for `/health`. Web `transcriptionService` calls this HTTP API; **no browser Whisper fallback** when the service is down—UI only prompts to start/fix the local service.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| Deployment | Independent local sidecar (方案 1), not merged into smart-matte |
| Callers | Auto captions **and** smart-cut share one client |
| Engine | faster-whisper only |
| Weights | Prebuilt **CT2 int8** packages (not load-time-only quant from fp16 disk) |
| Model tiers | `small` / `medium` / `large-v3-turbo` |
| Default model | `large-v3-turbo` |
| Device | CUDA if NVIDIA available, else CPU |
| Timestamps | Always word-level (`words[]`) |
| Browser Whisper | Not used as fallback; fail with start/install guidance |
| Env bootstrap | ensure creates venv + installs requirements if missing |
| Bind | `127.0.0.1:39202` only |

## Scope

### In scope (v1)

- `tools/asr-server` Python package + `requirements.txt` + `ensure-server.mjs`
- Dedicated venv under `%LOCALAPPDATA%\FreeFilmCut\venvs\asr-server\`
- Auto `pip install -r requirements.txt` when deps missing (progress via stderr / NDJSON)
- Model cache under `%LOCALAPPDATA%\FreeFilmCut\models\faster-whisper\<tier>-int8\`
- First use of a tier downloads the corresponding HF int8 repo (prefer China mirror, then huggingface.co)
- `GET /health`, `POST /v1/transcribe` with word timestamps
- Wire `transcriptionService` to local HTTP; update Captions + smart-cut analyze paths
- Model picker UI limited to the three tiers; default turbo
- `NEXT_PUBLIC_ASR_URL` (default `http://127.0.0.1:39202`)
- Hook ensure into start / `dev:web` style flow (mirror smart-matte)
- Clear errors when Python missing, pip fails, download fails, or health never becomes ready

### Out of scope (v1)

- whisper.cpp / GGUF / ggml backends
- FunASR / Paraformer
- Cloud ASR APIs
- Merging into `smart-matte-server`
- Silently installing system-wide Python (only venv + pip inside existing Python)
- Diarization / speaker labels
- Streaming / realtime mic ASR
- Shipping multi-GB weights in git

## Architecture

```
[Captions UI] ──┐
                ├──► transcriptionService ──► POST http://127.0.0.1:39202/v1/transcribe
[Smart-cut]   ──┘         │
                          │ ensure (if unhealthy)
                          ▼
                 tools/asr-server/ensure-server.mjs
                          │
                          ├─ Python 3.12+ present?
                          ├─ venv + pip install requirements
                          ├─ model int8 present? else download
                          └─ uvicorn asr_server.app:app --host 127.0.0.1 --port 39202
```

Browser still **extracts** trimmed clip audio (16 kHz) and uploads it; the server does not read arbitrary user disk paths.

## API

### `GET /health`

```json
{ "ok": true, "device": "cuda"|"cpu", "model": "large-v3-turbo", "computeType": "int8", "version": "0.1.0" }
```

### `POST /v1/transcribe`

- Input (v1): multipart `file` as **WAV** (16 kHz mono preferred); form fields: `model` (`small`|`medium`|`large-v3-turbo`), `language` (`auto`|code)
- Always run with word timestamps enabled
- Output:

```json
{
  "text": "...",
  "language": "zh",
  "segments": [{ "text": "...", "start": 0.0, "end": 1.2 }],
  "words": [{ "text": "...", "start": 0.0, "end": 0.15 }]
}
```

v1 may keep the request **synchronous** with a generous timeout; if long clips prove painful, add async jobs in a follow-up without changing the shared result schema.

## Models (CT2 int8)

| Tier | Role | Approx int8 `model.bin` |
|------|------|-------------------------|
| `small` | Fast / low disk | ~254 MB |
| `medium` | Mid quality | ~785 MB |
| `large-v3-turbo` | Default quality | ~0.8 GB |

Concrete HF repo IDs are pinned in `tools/asr-server` config (examples discovered during design: `rhasspy/faster-whisper-small-int8`, `mukowaty/faster-whisper-int8` medium subtree, community turbo-int8 repos). Prefer mirror then official HF. Override via env if needed.

Load with `WhisperModel(<local_or_hub>, device=auto, compute_type="int8"|suitable CUDA int8 variant)`.

## Ensure / bootstrap

`ensure-server.mjs` (pattern from smart-matte):

1. Probe `/health`; if ok → ready
2. Resolve `python` / `py -3.12+`; if missing → error event: install Python 3.12+ manually
3. Ensure venv at `%LOCALAPPDATA%\FreeFilmCut\venvs\asr-server\`
4. If import of `faster_whisper` fails → `pip install -r tools/asr-server/requirements.txt` with progress
5. Ensure default (or last-selected) model weights on disk; download if absent
6. Spawn uvicorn detached on `127.0.0.1:39202`
7. Wait until healthy or timeout → surface install/start failure to UI

NDJSON mode optional for Next.js ensure API (same as smart-matte).

## Editor integration

### `transcriptionService`

- Primary path: ensure + HTTP transcribe
- Remove browser worker as production path for captions/smart-cut
- Keep result type compatible: `{ text, language, segments, words? }`
- `modelId` maps to the three local tiers only
- On failure: throw actionable message (service down / env install failed / model download failed)—**no** transformers.js fallback

### Captions

- Continue calling `transcriptionService.transcribe`
- Build caption chunks from `segments` (optionally derived from `words`)
- Show local service status; affordance to run ensure

### Smart-cut

- `analyzeSelectedClip` uses same service with required `words`
- Missing `words` is an error (server contract always provides them)
- Progress copy reflects local ASR (device/model from health when useful)

## Error handling

| Condition | User-facing behavior |
|-----------|----------------------|
| No Python | Explain install Python 3.12+; link/docs hint |
| pip / venv failure | Show log snippet; retry ensure |
| Model download failure | Show which URL failed; retry |
| Health timeout | Service started but not ready (CUDA/deps); retry / check console |
| Transcribe error | Surface server error string |

## Testing

- Unit: map CT2 word/segment output → shared `TranscriptionResult`
- ensure dry-run: skip spawn when health already ok
- Manual: captions + smart-cut on a short zh clip with turbo int8 CUDA and CPU paths
- Regression: with server stopped, UI shows start guidance and does not hang in browser Whisper

## Non-goals reminder

Browser ONNX Whisper remains in tree only until callers are migrated; v1 product behavior must not depend on it for captions or smart-cut.

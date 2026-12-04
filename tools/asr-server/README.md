# asr-server

Local Faster Whisper ASR API for FreeFilmCut.

- **Port / health:** `127.0.0.1:39202` → `http://127.0.0.1:39202/health`
- **Python:** 3.12+ (venv managed by ensure script)
- **Default model:** `%LOCALAPPDATA%\FreeFilmCut\models\faster-whisper\large-v3-turbo-int8` (or `$HOME/...` on non-Windows)

## Ensure (venv, deps, model, uvicorn)

From repo root:

```bash
cd freefilmcut && bun run asr:ensure
```

Or directly:

```bash
bun tools/asr-server/ensure-server.mjs
```

Set `ASR_ENSURE_NDJSON=1` for machine-readable progress on stdout (human logs go to stderr with `[asr]` prefix otherwise).

## Manual run (after venv + deps exist)

```bash
# Windows venv example
%LOCALAPPDATA%\FreeFilmCut\venvs\asr-server\Scripts\python.exe -m uvicorn asr_server.app:app --host 127.0.0.1 --port 39202
```

Run from `tools/asr-server` (or set `PYTHONPATH` to that directory).

## Tests

```bash
pip install -r requirements.txt
pytest
```
# Local ASR Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a local `tools/asr-server` (faster-whisper CT2 int8) and switch Captions + smart-cut to it with no browser Whisper fallback.

**Architecture:** FastAPI on `127.0.0.1:39202`, ensured via `ensure-server.mjs` (venv + pip + model download + uvicorn), mirrored after `smart-matte-server`. Web `transcriptionService` becomes an HTTP client; browser worker is no longer the production path.

**Tech Stack:** Python 3.12+, FastAPI, uvicorn, faster-whisper, CTranslate2 int8 weights, Bun `ensure-server.mjs`, Next.js ensure route, existing Captions / smart-cut UI.

**Spec:** `docs/superpowers/specs/2026-12-04-local-asr-server-design.md`

---

## File map

| Path | Responsibility |
|------|----------------|
| `tools/asr-server/requirements.txt` | Python deps |
| `tools/asr-server/asr_server/__init__.py` | Package marker |
| `tools/asr-server/asr_server/models.py` | Tier → HF repo / local dir mapping |
| `tools/asr-server/asr_server/device.py` | CUDA vs CPU + compute_type |
| `tools/asr-server/asr_server/transcribe.py` | Map Whisper segments/words → JSON shape |
| `tools/asr-server/asr_server/pipeline.py` | WAV bytes → faster-whisper → mapped result |
| `tools/asr-server/asr_server/engine.py` | Lazy WhisperModel cache + health payload |
| `tools/asr-server/asr_server/app.py` | FastAPI `/health`, `/v1/transcribe` |
| `tools/asr-server/tests/test_map_result.py` | Pure mapping tests |
| `tools/asr-server/tests/test_models.py` | Tier config tests |
| `tools/asr-server/ensure-server.mjs` | Health probe, venv, pip, model download, spawn |
| `tools/asr-server/tests/download-model.test.mjs` | Download helper tests (optional, mirror matte) |
| `tools/asr-server/README.md` | Runbook |
| `freefilmcut/apps/web/src/transcription/types.ts` | New model ids |
| `freefilmcut/apps/web/src/transcription/models.ts` | Three-tier catalog |
| `freefilmcut/apps/web/src/services/transcription/local-client.ts` | HTTP client |
| `freefilmcut/apps/web/src/services/transcription/service.ts` | Switch to local client; drop worker primary path |
| `freefilmcut/apps/web/src/services/transcription/encode-wav.ts` | Float32 → WAV for upload |
| `freefilmcut/apps/web/src/app/api/asr/ensure/route.ts` | Next ensure proxy (like smart-matte) |
| `freefilmcut/apps/web/src/services/transcription/ensure-server.ts` | Browser-side ensure helper |
| `start-filmcut.bat` | Background ensure ASR |
| `freefilmcut/package.json` | `asr:ensure` script |
| Captions + smart-cut call sites | Model ids / error copy only as needed |

---

### Task 1: Python package scaffold + result mapping (TDD)

**Files:**
- Create: `tools/asr-server/requirements.txt`
- Create: `tools/asr-server/asr_server/__init__.py`
- Create: `tools/asr-server/asr_server/transcribe.py` (mapping helpers first)
- Create: `tools/asr-server/tests/test_map_result.py`
- Create: `tools/asr-server/pytest.ini`

- [ ] **Step 1: Write failing mapping test**

```python
# tools/asr-server/tests/test_map_result.py
from asr_server.transcribe import map_whisper_result


def test_map_whisper_result_words_and_segments():
    class W:
        def __init__(self, word, start, end):
            self.word, self.start, self.end = word, start, end

    class Seg:
        def __init__(self, text, start, end, words):
            self.text, self.start, self.end, self.words = text, start, end, words

    segments = [
        Seg("你好", 0.0, 0.5, [W("你", 0.0, 0.2), W("好", 0.2, 0.5)]),
    ]
    out = map_whisper_result(text="你好", language="zh", segments=segments)
    assert out["language"] == "zh"
    assert out["text"] == "你好"
    assert out["words"] == [
        {"text": "你", "start": 0.0, "end": 0.2},
        {"text": "好", "start": 0.2, "end": 0.5},
    ]
    assert out["segments"][0]["start"] == 0.0
```

- [ ] **Step 2: Run test — expect fail**

```bash
cd tools/asr-server
pip install pytest
pytest tests/test_map_result.py -v
```

Expected: import/collection failure (`asr_server` missing or `map_whisper_result` missing).

- [ ] **Step 3: Implement mapper + minimal package**

```txt
# tools/asr-server/requirements.txt
fastapi>=0.115
uvicorn[standard]>=0.32
python-multipart>=0.0.9
faster-whisper>=1.1.0
numpy>=1.26
pytest>=8.0
```

```python
# tools/asr-server/asr_server/transcribe.py
from __future__ import annotations

from typing import Any, Iterable


def map_whisper_result(
    *,
    text: str,
    language: str,
    segments: Iterable[Any],
) -> dict[str, Any]:
    out_segments = []
    out_words = []
    for seg in segments:
        out_segments.append(
            {
                "text": getattr(seg, "text", "") or "",
                "start": float(getattr(seg, "start", 0.0) or 0.0),
                "end": float(getattr(seg, "end", 0.0) or 0.0),
            }
        )
        for w in getattr(seg, "words", None) or []:
            token = (getattr(w, "word", None) or getattr(w, "text", "") or "").strip()
            if not token:
                continue
            out_words.append(
                {
                    "text": token,
                    "start": float(getattr(w, "start", 0.0) or 0.0),
                    "end": float(getattr(w, "end", 0.0) or 0.0),
                }
            )
    return {
        "text": text or "",
        "language": language or "unknown",
        "segments": out_segments,
        "words": out_words,
    }
```

```ini
# tools/asr-server/pytest.ini
[pytest]
pythonpath = .
testpaths = tests
```

- [ ] **Step 4: Re-run test — expect pass**

```bash
cd tools/asr-server
pytest tests/test_map_result.py -v
```

- [ ] **Step 5: Commit**

```bash
git add tools/asr-server
git commit -m "feat(asr-server): scaffold package and whisper result mapper"
```

---

### Task 2: Model tier config + device helpers

**Files:**
- Create: `tools/asr-server/asr_server/models.py`
- Create: `tools/asr-server/asr_server/device.py`
- Create: `tools/asr-server/tests/test_models.py`

- [ ] **Step 1: Failing test for pinned tiers**

```python
# tools/asr-server/tests/test_models.py
from asr_server.models import DEFAULT_TIER, TIERS, resolve_model_source


def test_three_tiers_and_default_turbo():
    assert DEFAULT_TIER == "large-v3-turbo"
    assert set(TIERS) == {"small", "medium", "large-v3-turbo"}
    for tier in TIERS:
        src = resolve_model_source(tier)
        assert src.local_dirname.endswith("-int8")
        assert src.hf_repo  # non-empty hub id or subtree path
```

- [ ] **Step 2: Implement config**

Pin concrete repos (adjust if a repo 404s during implementation):

```python
# tools/asr-server/asr_server/models.py
from __future__ import annotations

from dataclasses import dataclass

TIERS = ("small", "medium", "large-v3-turbo")
DEFAULT_TIER = "large-v3-turbo"


@dataclass(frozen=True)
class ModelSource:
    tier: str
    hf_repo: str  # Hugging Face repo id for snapshot_download
    local_dirname: str


# Prebuilt CT2 int8 packages (community). Override via env ASR_MODEL_REPO_<TIER>.
_SOURCES = {
    "small": ModelSource(
        "small",
        "rhasspy/faster-whisper-small-int8",
        "small-int8",
    ),
    "medium": ModelSource(
        "medium",
        "mukowaty/faster-whisper-int8",  # may need subdirectory handling
        "medium-int8",
    ),
    "large-v3-turbo": ModelSource(
        "large-v3-turbo",
        "Rhizkit/faster-whisper-large-v3-turbo-int8",
        "large-v3-turbo-int8",
    ),
}


def resolve_model_source(tier: str) -> ModelSource:
    if tier not in _SOURCES:
        raise ValueError(f"unknown tier: {tier}")
    return _SOURCES[tier]
```

```python
# tools/asr-server/asr_server/device.py
from __future__ import annotations


def pick_device_and_compute() -> tuple[str, str]:
    """Return (device, compute_type). Prefer CUDA; else CPU int8."""
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() > 0:
            return "cuda", "int8_float16"
    except Exception:
        pass
    return "cpu", "int8"
```

For `mukowaty/faster-whisper-int8`, if the repo is a multi-folder hub, implementation must `snapshot_download` then point `WhisperModel` at the `faster-whisper-medium-int8` subdirectory (document in README). If that proves awkward, switch medium to a single-repo int8 mirror and update the test/assert accordingly in the same task.

- [ ] **Step 3: Run tests**

```bash
cd tools/asr-server
pytest tests/test_models.py tests/test_map_result.py -v
```

- [ ] **Step 4: Commit**

```bash
git add tools/asr-server
git commit -m "feat(asr-server): pin CT2 int8 tiers and device picker"
```

---

### Task 3: FastAPI `/health` + `/v1/transcribe`

**Files:**
- Create: `tools/asr-server/asr_server/app.py`
- Create: `tools/asr-server/asr_server/engine.py` (lazy WhisperModel cache)
- Modify: `tools/asr-server/asr_server/transcribe.py` (add `transcribe_wav_bytes`)

- [ ] **Step 1: Implement engine + routes**

```python
# tools/asr-server/asr_server/engine.py
from __future__ import annotations

from pathlib import Path

from faster_whisper import WhisperModel

from .device import pick_device_and_compute
from .models import DEFAULT_TIER, resolve_model_source

_models: dict[str, WhisperModel] = {}
_active_tier = DEFAULT_TIER
_device, _compute = pick_device_and_compute()


def models_root() -> Path:
    import os

    base = os.environ.get("LOCALAPPDATA") or os.environ.get("HOME") or "."
    return Path(base) / "FreeFilmCut" / "models" / "faster-whisper"


def model_dir(tier: str) -> Path:
    src = resolve_model_source(tier)
    return models_root() / src.local_dirname


def get_whisper(tier: str | None = None) -> WhisperModel:
    global _active_tier
    tier = tier or DEFAULT_TIER
    if tier not in _models:
        path = model_dir(tier)
        if not path.exists():
            raise FileNotFoundError(f"model not found: {path}")
        # If hub layout has nested folder, resolve to directory containing model.bin
        load_path = path
        nested = path / f"faster-whisper-{tier}-int8"
        if (nested / "model.bin").exists():
            load_path = nested
        _models[tier] = WhisperModel(
            str(load_path),
            device=_device,
            compute_type=_compute,
        )
    _active_tier = tier
    return _models[tier]


def health_payload() -> dict:
    return {
        "ok": True,
        "device": _device,
        "model": _active_tier,
        "computeType": _compute,
        "version": "0.1.0",
    }
```

```python
# tools/asr-server/asr_server/pipeline.py
from __future__ import annotations

import tempfile
from pathlib import Path

from .engine import get_whisper
from .transcribe import map_whisper_result


def transcribe_wav_bytes(
    wav_bytes: bytes,
    *,
    tier: str,
    language: str | None,
) -> dict:
    model = get_whisper(tier)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        f.write(wav_bytes)
        tmp = Path(f.name)
    try:
        lang = None if not language or language == "auto" else language
        segments_iter, info = model.transcribe(
            str(tmp),
            language=lang,
            word_timestamps=True,
            vad_filter=True,
        )
        segments = list(segments_iter)
        text = "".join(s.text for s in segments).strip()
        return map_whisper_result(
            text=text,
            language=getattr(info, "language", None) or language or "unknown",
            segments=segments,
        )
    finally:
        tmp.unlink(missing_ok=True)
```

```python
# tools/asr-server/asr_server/app.py
from __future__ import annotations

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .engine import get_whisper, health_payload
from .models import DEFAULT_TIER, TIERS
from .pipeline import transcribe_wav_bytes  # prefer this name to avoid cycles

app = FastAPI(title="asr-server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    # Do not force-load model on health if missing; still report device.
    return health_payload()


@app.post("/v1/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(DEFAULT_TIER),
    language: str = Form("auto"),
):
    if model not in TIERS:
        raise HTTPException(400, detail=f"unknown model: {model}")
    data = await file.read()
    if not data:
        raise HTTPException(400, detail="empty file")
    try:
        get_whisper(model)  # ensure loadable
        return transcribe_wav_bytes(data, tier=model, language=language)
    except FileNotFoundError as e:
        raise HTTPException(503, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(500, detail=str(e)) from e
```

- [ ] **Step 2: Smoke health without model (optional manual)**

```bash
cd tools/asr-server
# after venv + pip install -r requirements.txt
uvicorn asr_server.app:app --host 127.0.0.1 --port 39202
curl -s http://127.0.0.1:39202/health
```

Expected JSON with `ok: true`.

- [ ] **Step 3: Commit**

```bash
git add tools/asr-server
git commit -m "feat(asr-server): add health and transcribe HTTP API"
```

---

### Task 4: `ensure-server.mjs` (venv + pip + model + spawn)

**Files:**
- Create: `tools/asr-server/ensure-server.mjs`
- Create: `tools/asr-server/README.md`
- Modify: `start-filmcut.bat` (add ensure like smart-matte)
- Modify: `freefilmcut/package.json` (`asr:ensure`)

Mirror structure of `tools/smart-matte-server/ensure-server.mjs`:

- [ ] **Step 1: Implement ensure phases**

Phases / NDJSON events: `probe` → `python` → `venv` → `pip` → `model` → `spawn` → `ready` | `error`.

Key behaviors:
1. `GET http://127.0.0.1:39202/health` — if ok, emit ready and exit 0
2. Resolve Python (`py -3.12`, `py -3`, `python`) — fail with clear message if none
3. Venv at `%LOCALAPPDATA%/FreeFilmCut/venvs/asr-server`
4. If `venv/Scripts/python -c "import faster_whisper"` fails → `pip install -r requirements.txt`
5. Ensure default turbo int8 model dir exists; else `huggingface_hub.snapshot_download` via a small Python one-liner in the venv (prefer `HF_ENDPOINT=https://hf-mirror.com` then official)
6. Spawn: `venv/Scripts/python -m uvicorn asr_server.app:app --host 127.0.0.1 --port 39202` with `PYTHONPATH=tools/asr-server`, detached
7. Poll health up to ~120s (pip/model already done; load may be slow)

- [ ] **Step 2: Wire bat + npm script**

In `start-filmcut.bat`, after smart-matte ensure block, add:

```bat
if exist "%ROOT%\tools\asr-server\ensure-server.mjs" (
  start "FreeFilmCut-asr-ensure" /b bun "%ROOT%\tools\asr-server\ensure-server.mjs"
)
```

In `freefilmcut/package.json` scripts:

```json
"asr:ensure": "bun ../tools/asr-server/ensure-server.mjs"
```

- [ ] **Step 3: Manual ensure once**

```bash
bun tools/asr-server/ensure-server.mjs
curl -s http://127.0.0.1:39202/health
```

- [ ] **Step 4: Commit**

```bash
git add tools/asr-server start-filmcut.bat freefilmcut/package.json
git commit -m "feat(asr-server): ensure venv, deps, models, and uvicorn"
```

---

### Task 5: Web model catalog + WAV encoder

**Files:**
- Modify: `freefilmcut/apps/web/src/transcription/types.ts`
- Modify: `freefilmcut/apps/web/src/transcription/models.ts`
- Create: `freefilmcut/apps/web/src/services/transcription/encode-wav.ts`
- Create: `freefilmcut/apps/web/src/services/transcription/__tests__/encode-wav.test.ts`

- [ ] **Step 1: Replace model ids**

```ts
export type TranscriptionModelId =
  | "small"
  | "medium"
  | "large-v3-turbo";
```

```ts
export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
  { id: "small", name: "Small", huggingFaceId: "local-int8/small", description: "本机 int8 · 最快" },
  { id: "medium", name: "Medium", huggingFaceId: "local-int8/medium", description: "本机 int8 · 平衡" },
  { id: "large-v3-turbo", name: "Large v3 Turbo", huggingFaceId: "local-int8/large-v3-turbo", description: "本机 int8 · 默认" },
];

export const DEFAULT_TRANSCRIPTION_MODEL: TranscriptionModelId = "large-v3-turbo";
```

Update any Captions selectors still referencing `whisper-*` ids.

- [ ] **Step 2: WAV encoder test + impl**

Encode Float32Array PCM 16 kHz mono to WAV Blob/ArrayBuffer (standard 44-byte header + int16 samples). Test: buffer length > 44 for 16000 samples.

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/transcription freefilmcut/apps/web/src/services/transcription
git commit -m "feat(transcription): local int8 model tiers and WAV encoder"
```

---

### Task 6: `transcriptionService` → local HTTP (no browser fallback)

**Files:**
- Create: `freefilmcut/apps/web/src/services/transcription/local-client.ts`
- Create: `freefilmcut/apps/web/src/services/transcription/ensure-server.ts`
- Create: `freefilmcut/apps/web/src/app/api/asr/ensure/route.ts` (copy pattern from `api/smart-matte/ensure/route.ts`)
- Modify: `freefilmcut/apps/web/src/services/transcription/service.ts`
- Modify: `.env.example` if present — `NEXT_PUBLIC_ASR_URL=http://127.0.0.1:39202`

- [ ] **Step 1: local-client**

```ts
const base = () =>
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_ASR_URL?.trim()) ||
  "http://127.0.0.1:39202";

export async function localHealth(): Promise<boolean> { /* fetch /health */ }

export async function localTranscribe(args: {
  wav: Blob;
  modelId: string;
  language: string;
  signal?: AbortSignal;
}): Promise<TranscriptionResult> {
  const fd = new FormData();
  fd.append("file", args.wav, "audio.wav");
  fd.append("model", args.modelId);
  fd.append("language", args.language);
  const res = await fetch(`${base()}/v1/transcribe`, {
    method: "POST",
    body: fd,
    signal: args.signal,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `ASR server HTTP ${res.status}`);
  }
  return res.json();
}
```

- [ ] **Step 2: ensure helper** — `POST /api/asr/ensure` streaming/NDJSON like smart-matte; surface pip/model progress to `onProgress`.

- [ ] **Step 3: Rewrite `TranscriptionService.transcribe`**

Order:
1. `onProgress` loading-model / ensuring
2. Call ensure if health fails
3. If still unhealthy → throw `本机转写服务未就绪，请检查 Python 环境或重新启动 FreeFilmCut`
4. Encode samples → WAV
5. `localTranscribe` with `wordTimestamps` always implied on server
6. **Do not** create browser Worker / transformers pipeline on this path

Keep `cancel()` via `AbortController` for the fetch.

- [ ] **Step 4: Unit-test client error mapping if practical; otherwise manual**

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/services/transcription freefilmcut/apps/web/src/app/api/asr
git commit -m "feat(transcription): route ASR through local asr-server"
```

---

### Task 7: Captions + smart-cut call-site polish

**Files:**
- Modify: `freefilmcut/apps/web/src/subtitles/components/assets-view.tsx` (model list already from catalog; fix error strings)
- Modify: `freefilmcut/apps/web/src/smart-cut/analyze.ts` — require `result.words?.length`; clear error if empty
- Modify: smart-cut / captions progress labels if they still say “Downloading Whisper…”

- [ ] **Step 1: smart-cut guard**

```ts
const words = result.words ?? [];
if (words.length === 0) {
  throw new Error("本机转写未返回词级时间戳");
}
return buildTranscript({ words });
```

- [ ] **Step 2: Captions — ensure before transcribe already in service; show toast on ensure failure**

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/subtitles freefilmcut/apps/web/src/smart-cut
git commit -m "feat(transcription): require local word timestamps for smart-cut"
```

---

### Task 8: Integration verification

- [ ] **Step 1: Fresh ensure**

```bash
bun tools/asr-server/ensure-server.mjs
curl -s http://127.0.0.1:39202/health
```

Expected: `device` cuda|cpu, `model` large-v3-turbo.

- [ ] **Step 2: Manual WAV curl** (short file)

```bash
curl -s -F "file=@sample.wav" -F "model=small" -F "language=zh" http://127.0.0.1:39202/v1/transcribe
```

Expected: JSON with non-empty `words`.

- [ ] **Step 3: UI** — Captions generate + smart-cut analyze on same clip; with server killed, UI errors without browser Whisper hang.

- [ ] **Step 4: Final commit** if only docs/README tweaks remain

```bash
git add tools/asr-server/README.md
git commit -m "docs(asr-server): add runbook"
```

---

## Execution note

Prefer **subagent-driven-development** with review between tasks. Worktree optional but recommended (`feature/local-asr-server`). Do not leave `whisper-*` browser ids as the default picker after Task 5.

## Done when

- [ ] `asr-server` healthy on 39202 with int8 turbo (or selected tier)
- [ ] Captions and smart-cut both use local words/segments
- [ ] Missing env/model/service → actionable error, no browser ASR fallback
- [ ] ensure auto-installs venv deps when `faster_whisper` missing

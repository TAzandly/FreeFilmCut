# Smart Matte (智能抠像) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offline GPU smart matting via a local BiRefNet service, attach alpha video/PNG to clips, composite as layer alpha, and add solid/dashed outline in the Three shader.

**Architecture:** Python `smart-matte-server` (ORT DirectML + ffmpeg) on `127.0.0.1:39201`; web Keying panel bakes jobs and stores `smartMatte.*` params + a media asset; compositor samples matte like `alphaMap` and injects outline GLSL next to chroma-key material patches. Chroma and smart matte are mutually exclusive in v1.

**Tech Stack:** Python 3.12, FastAPI, onnxruntime-directml, ffmpeg, Pillow, NumPy; FreeFilmCut web (Bun, React, Three.js, existing chroma-key / media-manager patterns).

**Spec:** `docs/superpowers/specs/2026-11-30-smart-matte-design.md`

---

## File map

| Path | Responsibility |
|------|----------------|
| `tools/smart-matte-server/requirements.txt` | Python deps |
| `tools/smart-matte-server/smart_matte_server/infer.py` | Load BiRefNet ONNX, run one frame |
| `tools/smart-matte-server/smart_matte_server/encode.py` | ffmpeg gray MP4 (Y=matte) |
| `tools/smart-matte-server/smart_matte_server/jobs.py` | Single-flight async video jobs |
| `tools/smart-matte-server/smart_matte_server/app.py` | FastAPI routes |
| `tools/smart-matte-server/README.md` | How to run / model path |
| `apps/web/src/smart-matte/settings.ts` | Types, defaults, read/write params |
| `apps/web/src/smart-matte/client.ts` | HTTP client to local server |
| `apps/web/src/smart-matte/bake.ts` | Orchestrate bake → media asset → params |
| `apps/web/src/smart-matte/index.ts` | Public exports |
| `apps/web/src/smart-matte/components/keying-tab.tsx` | Mode UI (chroma \| smart) + outline |
| `apps/web/src/services/renderer/compositor/smart-matte-material.ts` | Uniforms + GLSL inject |
| Modify: `chroma-key/components/chroma-key-tab.tsx` usage → keying tab | Panel entry |
| Modify: `params/registry.ts` | Register smartMatte params / mutual exclusion |
| Modify: `media` / `storage/types.ts` | Optional `role?: "smartMatte"` |
| Modify: `scene-builder.ts`, `visual-node.ts`, `resolve.ts`, `three-compositor.ts` | Wire matte + outline |
| Tests under `smart-matte/__tests__` and compositor `__tests__` | |

Model weights (dev): reuse  
`C:/Users/pc/.cursor/projects/d-GrokbotWork-FreeFilmCut/assets/birefnet-lite-512/onnx/model_fp16.onnx`  
via env `SMART_MATTE_MODEL`.

---

### Task 1: Smart-matte settings module (web)

**Files:**
- Create: `apps/web/src/smart-matte/settings.ts`
- Create: `apps/web/src/smart-matte/index.ts`
- Test: `apps/web/src/smart-matte/__tests__/settings.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import {
	readSmartMatteFromParams,
	DEFAULT_SMART_MATTE_OUTLINE_COLOR,
} from "../settings";

describe("readSmartMatteFromParams", () => {
	test("defaults to disabled idle with solid outline off", () => {
		const s = readSmartMatteFromParams({ params: {} });
		expect(s.enabled).toBe(false);
		expect(s.status).toBe("idle");
		expect(s.matteAssetId).toBeNull();
		expect(s.outline.enabled).toBe(false);
		expect(s.outline.style).toBe("solid");
		expect(s.outline.color).toBe(DEFAULT_SMART_MATTE_OUTLINE_COLOR);
	});

	test("reads ready video matte + dashed outline", () => {
		const s = readSmartMatteFromParams({
			params: {
				"smartMatte.enabled": true,
				"smartMatte.matteAssetId": "asset-1",
				"smartMatte.status": "ready",
				"smartMatte.outline.enabled": true,
				"smartMatte.outline.style": "dashed",
				"smartMatte.outline.color": "#FF0000",
				"smartMatte.outline.size": 40,
				"smartMatte.outline.distance": 55,
			},
		});
		expect(s.enabled).toBe(true);
		expect(s.matteAssetId).toBe("asset-1");
		expect(s.status).toBe("ready");
		expect(s.outline.style).toBe("dashed");
		expect(s.outline.size).toBe(40);
		expect(s.outline.distance).toBe(55);
	});
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && bun test src/smart-matte/__tests__/settings.test.ts`  
Expected: FAIL (module not found)

- [ ] **Step 3: Implement settings**

```ts
// apps/web/src/smart-matte/settings.ts
import type { ParamValue, ParamValues } from "@/params";

export type SmartMatteStatus = "idle" | "running" | "ready" | "error";
export type SmartMatteOutlineStyle = "solid" | "dashed";

export type SmartMatteOutlineSettings = {
	enabled: boolean;
	style: SmartMatteOutlineStyle;
	color: string; // #RRGGBB
	size: number; // 0..100
	opacity: number; // 0..100 solid only
	distance: number; // 0..100 dashed only
};

export type SmartMatteSettings = {
	enabled: boolean;
	matteAssetId: string | null;
	status: SmartMatteStatus;
	progress: number;
	error: string | null;
	outline: SmartMatteOutlineSettings;
};

export const DEFAULT_SMART_MATTE_OUTLINE_COLOR = "#FFFFFF";
export const DEFAULT_SMART_MATTE_OUTLINE_SIZE = 25;
export const DEFAULT_SMART_MATTE_OUTLINE_OPACITY = 100;
export const DEFAULT_SMART_MATTE_OUTLINE_DISTANCE = 40;

export const SMART_MATTE_PARAM_KEYS = [
	"smartMatte.enabled",
	"smartMatte.matteAssetId",
	"smartMatte.status",
	"smartMatte.progress",
	"smartMatte.error",
	"smartMatte.outline.enabled",
	"smartMatte.outline.style",
	"smartMatte.outline.color",
	"smartMatte.outline.size",
	"smartMatte.outline.opacity",
	"smartMatte.outline.distance",
] as const;

const STATUSES = new Set<SmartMatteStatus>([
	"idle",
	"running",
	"ready",
	"error",
]);

export function readSmartMatteFromParams({
	params,
}: {
	params: ParamValues;
}): SmartMatteSettings {
	const statusRaw = readString({
		value: params["smartMatte.status"],
		fallback: "idle",
	});
	const status: SmartMatteStatus = STATUSES.has(statusRaw as SmartMatteStatus)
		? (statusRaw as SmartMatteStatus)
		: "idle";
	const styleRaw = readString({
		value: params["smartMatte.outline.style"],
		fallback: "solid",
	});
	const style: SmartMatteOutlineStyle =
		styleRaw === "dashed" ? "dashed" : "solid";
	return {
		enabled: readBoolean({
			value: params["smartMatte.enabled"],
			fallback: false,
		}),
		matteAssetId: readNullableString({
			value: params["smartMatte.matteAssetId"],
		}),
		status,
		progress: clampPercent({
			value: readNumber({
				value: params["smartMatte.progress"],
				fallback: 0,
			}),
		}),
		error: readNullableString({ value: params["smartMatte.error"] }),
		outline: {
			enabled: readBoolean({
				value: params["smartMatte.outline.enabled"],
				fallback: false,
			}),
			style,
			color: readString({
				value: params["smartMatte.outline.color"],
				fallback: DEFAULT_SMART_MATTE_OUTLINE_COLOR,
			}),
			size: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.size"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_SIZE,
				}),
			}),
			opacity: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.opacity"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_OPACITY,
				}),
			}),
			distance: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.distance"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_DISTANCE,
				}),
			}),
		},
	};
}

export function clampPercent({ value }: { value: number }): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(100, Math.max(0, value));
}

function readNumber({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: number;
}): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number.parseFloat(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function readBoolean({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: boolean;
}): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function readString({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: string;
}): string {
	return typeof value === "string" && value.length > 0 ? value : fallback;
}

function readNullableString({
	value,
}: {
	value: ParamValue | undefined;
}): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}
```

```ts
// apps/web/src/smart-matte/index.ts
export * from "./settings";
```

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd apps/web && bun test src/smart-matte/__tests__/settings.test.ts`

- [ ] **Step 5: Commit** (when user/agent is committing)

```bash
git add apps/web/src/smart-matte docs/superpowers/specs/2026-11-30-smart-matte-design.md docs/superpowers/plans/2026-11-30-smart-matte.md
git commit -m "$(cat <<'EOF'
feat(smart-matte): add settings types and param readers

EOF
)"
```

---

### Task 2: Local infer + health (Python server skeleton)

**Files:**
- Create: `tools/smart-matte-server/requirements.txt`
- Create: `tools/smart-matte-server/smart_matte_server/__init__.py`
- Create: `tools/smart-matte-server/smart_matte_server/infer.py`
- Create: `tools/smart-matte-server/smart_matte_server/app.py`
- Create: `tools/smart-matte-server/README.md`
- Test: `tools/smart-matte-server/tests/test_infer_preprocess.py`

- [ ] **Step 1: Write preprocess unit test (no GPU required)**

```python
# tools/smart-matte-server/tests/test_infer_preprocess.py
import numpy as np
from PIL import Image
from smart_matte_server.infer import preprocess_rgb


def test_preprocess_shape_and_dtype():
    img = Image.new("RGB", (720, 960), (12, 34, 56))
    arr = preprocess_rgb(img, size=(512, 512))
    assert arr.shape == (1, 3, 512, 512)
    assert arr.dtype == np.float32
```

- [ ] **Step 2: Run — expect FAIL (import)**

```bash
cd tools/smart-matte-server
pip install -r requirements.txt
pytest tests/test_infer_preprocess.py -v
```

- [ ] **Step 3: Implement infer + minimal FastAPI**

`requirements.txt`:
```
fastapi>=0.115
uvicorn[standard]>=0.32
onnxruntime-directml>=1.20
numpy>=1.26
pillow>=10
python-multipart>=0.0.9
```

`infer.py` (core):
```python
from __future__ import annotations
import os
from pathlib import Path
import numpy as np
import onnxruntime as ort
from PIL import Image

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

def preprocess_rgb(img: Image.Image, size=(512, 512)) -> np.ndarray:
    rgb = img.convert("RGB").resize(size, Image.BILINEAR)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return np.ascontiguousarray(np.transpose(arr, (2, 0, 1))[None, ...])

class MatteModel:
    def __init__(self, model_path: Path):
        so = ort.SessionOptions()
        providers = []
        if "DmlExecutionProvider" in ort.get_available_providers():
            providers.append("DmlExecutionProvider")
        providers.append("CPUExecutionProvider")
        self.session = ort.InferenceSession(
            str(model_path), sess_options=so, providers=providers
        )
        self.input_name = self.session.get_inputs()[0].name
        self.providers = self.session.get_providers()

    def matte(self, img: Image.Image) -> Image.Image:
        feed = {self.input_name: preprocess_rgb(img)}
        out = self.session.run(None, feed)[0]
        x = np.squeeze(out).astype(np.float32)
        x = 1.0 / (1.0 + np.exp(-np.clip(x, -40, 40)))
        matte = Image.fromarray((np.clip(x, 0, 1) * 255).astype(np.uint8), mode="L")
        return matte.resize(img.size, Image.BILINEAR)

def default_model_path() -> Path:
    env = os.environ.get("SMART_MATTE_MODEL")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[3] / ".." / ".." / (
        # override in README — absolute path preferred in dev
    )
```

Fix `default_model_path` in implementation to the known assets path or require `SMART_MATTE_MODEL`.

`app.py`:
```python
from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image
import io
from .infer import MatteModel, default_model_path

app = FastAPI(title="smart-matte-server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)
_model: MatteModel | None = None

def get_model() -> MatteModel:
    global _model
    if _model is None:
        _model = MatteModel(default_model_path())
    return _model

@app.get("/health")
def health():
    m = get_model()
    return {
        "ok": True,
        "device": m.providers[0] if m.providers else "unknown",
        "model": "BiRefNet_lite-512-fp16",
        "version": "0.1.0",
    }

@app.post("/v1/matte/image")
async def matte_image(file: UploadFile = File(...)):
    data = await file.read()
    img = Image.open(io.BytesIO(data)).convert("RGB")
    matte = get_model().matte(img)
    buf = io.BytesIO()
    matte.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")
```

README: set `SMART_MATTE_MODEL`, run  
`uvicorn smart_matte_server.app:app --host 127.0.0.1 --port 39201`

- [ ] **Step 4: Run preprocess test PASS; manually curl health + one image**

```bash
pytest tests/test_infer_preprocess.py -v
# with server up:
curl -s http://127.0.0.1:39201/health
curl -s -F "file=@portrait.png" http://127.0.0.1:39201/v1/matte/image -o matte.png
```

- [ ] **Step 5: Commit**

```bash
git add tools/smart-matte-server
git commit -m "feat(smart-matte): add local GPU image matting server"
```

---

### Task 3: Video jobs + alpha MP4 encode

**Files:**
- Create: `tools/smart-matte-server/smart_matte_server/encode.py`
- Create: `tools/smart-matte-server/smart_matte_server/jobs.py`
- Modify: `tools/smart-matte-server/smart_matte_server/app.py`
- Test: `tools/smart-matte-server/tests/test_jobs_state.py`

- [ ] **Step 1: Failing test for job state machine**

```python
def test_job_progress_monotonic():
    from smart_matte_server.jobs import JobStore
    store = JobStore()
    jid = store.create(total=10)
    store.update(jid, current=3, status="running")
    snap = store.get(jid)
    assert snap["current"] == 3
    assert snap["total"] == 10
    assert snap["status"] == "running"
```

- [ ] **Step 2: Implement JobStore + encode + routes**

`encode.py`: write grayscale frames as rawvideo pipe to ffmpeg:

```python
# encode_gray_mp4(frames_iter, width, height, fps, out_path)
# ffmpeg -y -f rawvideo -pix_fmt gray -s WxH -r FPS -i - \
#   -c:v libx264 -pix_fmt yuv420p -an out.mp4
# (gray → yuv420p puts matte in Y)
```

`jobs.py`: one asyncio lock; reject second video with HTTP 409; background task decodes with Pillow/imageio or ffmpeg frame extract, runs `MatteModel.matte`, updates progress, encodes.

Routes:
- `POST /v1/matte/video` → `{ jobId }`
- `GET /v1/jobs/{id}` → `{ status, current, total, etaMs, error?, downloadUrl? }`
- `GET /v1/jobs/{id}/result` → file response `video/mp4`

- [ ] **Step 3: Manual smoke on a short clip** (~2s), confirm progress increases and MP4 plays as gray matte

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(smart-matte): async video matte jobs and gray MP4 encode"
```

---

### Task 4: Web HTTP client + bake orchestration

**Files:**
- Create: `apps/web/src/smart-matte/client.ts`
- Create: `apps/web/src/smart-matte/bake.ts`
- Modify: `apps/web/src/smart-matte/index.ts`
- Modify: `apps/web/src/services/storage/types.ts` — add `role?: "smartMatte"`
- Modify: `apps/web/src/env/web.ts` — `NEXT_PUBLIC_SMART_MATTE_URL` default `http://127.0.0.1:39201`
- Test: `apps/web/src/smart-matte/__tests__/client.test.ts`

- [ ] **Step 1: Client unit test with mocked fetch**

```ts
test("getHealth parses ok payload", async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true, device: "DmlExecutionProvider", model: "x", version: "0.1.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const { getSmartMatteHealth } = await import("../client");
  const h = await getSmartMatteHealth({ baseUrl: "http://127.0.0.1:39201" });
  expect(h.ok).toBe(true);
  expect(h.device).toBe("DmlExecutionProvider");
});
```

- [ ] **Step 2: Implement client**

```ts
export type SmartMatteHealth = {
  ok: boolean;
  device: string;
  model: string;
  version: string;
};

export async function getSmartMatteHealth({ baseUrl }: { baseUrl: string }) {
  const res = await fetch(`${baseUrl}/health`);
  if (!res.ok) throw new Error(`health ${res.status}`);
  return (await res.json()) as SmartMatteHealth;
}

export async function matteImage({
  baseUrl,
  file,
}: {
  baseUrl: string;
  file: Blob;
}): Promise<Blob> {
  const body = new FormData();
  body.append("file", file, "source.png");
  const res = await fetch(`${baseUrl}/v1/matte/image`, { method: "POST", body });
  if (!res.ok) throw new Error(`matte image ${res.status}`);
  return await res.blob();
}

// startVideoMatteJob, getJob, downloadJobResult similarly
```

- [ ] **Step 3: Implement `bakeSmartMatteForElement`**

Pseudo-flow in `bake.ts`:
1. Set params `status=running`, `progress=0`, clear error; force `chromaKey.enabled=false`.
2. Resolve source `File` from media manager for the clip’s media id.
3. Image → `matteImage` → `File` PNG → `editor.media.addMediaAsset({ ephemeral: true, role: "smartMatte", name: "smart-matte:…" })` → set `matteAssetId`, `status=ready`, `progress=100`.
4. Video → `startVideoMatteJob` → poll `getJob` every 400ms → update `progress` → download MP4 → add asset → `ready`.
5. On failure → `status=error`, `error` message.

- [ ] **Step 4: Tests PASS**

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(smart-matte): web client and bake orchestration"
```

---

### Task 5: Keying panel UI (mode + progress + outline)

**Files:**
- Create: `apps/web/src/smart-matte/components/keying-tab.tsx`
- Modify: `apps/web/src/components/editor/panels/properties/media-properties-view.tsx` — use `KeyingTab` instead of only `ChromaKeyTab`
- Modify: `apps/web/src/params/registry.ts` — register outline sliders; writers that auto-enable smart / disable chroma
- Keep: `chroma-key/components/chroma-key-tab.tsx` as chroma subsection or inline its fields

- [ ] **Step 1: UI structure**

```tsx
// KeyingTab
// - Segmented control / two switches: mode = chroma | smart (derived from which enabled)
// - If chroma: existing ChromaKey fields
// - If smart:
//    - Service pill (poll health every 5s)
//    - Button "Start matting" / "Re-bake"
//    - Progress when status===running
//    - Error text
//    - When enabled: Outline section (Switch + style select + fields)
```

Outline fields visibility:
- solid → color, size, opacity  
- dashed → color, size, distance  

- [ ] **Step 2: Mutual exclusion helper**

```ts
export function paramsForSmartMatteEnable(params: ParamValues): ParamValues {
  return {
    ...params,
    "smartMatte.enabled": true,
    "chromaKey.enabled": false,
  };
}
export function paramsForChromaEnable(params: ParamValues): ParamValues {
  return {
    ...params,
    "chromaKey.enabled": true,
    "smartMatte.enabled": false,
  };
}
```

- [ ] **Step 3: Wire Start button to `bakeSmartMatteForElement`**

- [ ] **Step 4: Manual UI check in editor (server running)**

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(smart-matte): keying panel mode, bake progress, outline controls"
```

---

### Task 6: Compositor — sample matte as alpha

**Files:**
- Modify: `apps/web/src/services/renderer/nodes/visual-node.ts` — add `smartMatte?: SmartMatteSettings` (+ matte source binding later)
- Modify: `apps/web/src/services/renderer/scene-builder.ts` — `buildSmartMatteParam` like chroma
- Modify: `apps/web/src/services/renderer/resolve.ts` — pass through when enabled+ready
- Modify: `apps/web/src/services/renderer/compositor/three-compositor.ts` — bind matte texture; multiply into alpha (reuse alphaMap slot **or** dedicated `uSmartMatteMap` if alphaMap already used by geometric masks — **prefer dedicated sampler** so masks still multiply)
- Create: `apps/web/src/services/renderer/compositor/smart-matte-material.ts` — begin with matte×alpha only
- Test: `apps/web/src/services/renderer/__tests__/smart-matte-shader.test.ts`

- [ ] **Step 1: Failing shader string test**

```ts
test("injectSmartMatteShader multiplies texture alpha when enabled", () => {
  const src = injectSmartMatteShader({ fragmentShader: FAKE_MESH_BASIC_FRAG });
  expect(src).toContain("uSmartMatteEnabled");
  expect(src).toContain("uSmartMatteMap");
  expect(src).toContain("diffuseColor.a *= smartMatteA");
});
```

- [ ] **Step 2: Implement inject + apply helpers**

GLSL sketch (after map/opacity, compose with mask):
```glsl
uniform float uSmartMatteEnabled;
uniform sampler2D uSmartMatteMap;
// ...
float smartMatteA = 1.0;
if (uSmartMatteEnabled > 0.5) {
  smartMatteA = texture2D(uSmartMatteMap, vMapUv).r; // Y/R = matte
}
diffuseColor.a *= smartMatteA;
```

Video matte: compositor maintains a hidden `<video>` (or reuse `videoCache`) keyed by `matteAssetId`, seek to clip local time each frame (same pattern as source `VideoNode`).

- [ ] **Step 3: Scene-builder only attaches smartMatte when `enabled && status==="ready" && matteAssetId`**

- [ ] **Step 4: Manual — still image with baked matte composites over checker / backdrop**

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(smart-matte): composite baked matte as layer alpha"
```

---

### Task 7: Outline shader (solid + dashed)

**Files:**
- Modify: `apps/web/src/services/renderer/compositor/smart-matte-material.ts`
- Modify: `apps/web/src/smart-matte/settings.ts` if needed for resolve helpers
- Extend: `apps/web/src/services/renderer/__tests__/smart-matte-shader.test.ts`

- [ ] **Step 1: Uniform mapping tests**

```ts
test("resolveSmartMatteOutlineUniforms maps size 0..100 to pixel width", () => {
  const u = resolveSmartMatteOutlineUniforms({
    outline: { enabled: true, style: "solid", color: "#FFFFFF", size: 50, opacity: 100, distance: 40 },
  });
  expect(u.widthPx).toBeGreaterThan(0);
  expect(u.opacity).toBe(1);
  expect(u.dashed).toBe(0);
});
```

Ranges (lock in code):
- `widthPx`: 0..12 px from size 0..100  
- `dashPeriodPx`: 4..48 from distance 0..100  
- `opacity`: 0..1 from opacity 0..100 (solid); dashed forces 1.0 in resolve  

- [ ] **Step 2: GLSL outline**

```glsl
// edge from screen-space derivatives of matte
float m = smartMatteA;
float edge = smoothstep(0.0, 1.0, fwidth(m) * 8.0); // tune
// ring outside subject: prefer pixels with low m near edge
float stroke = edge * (1.0 - m); // outside-ish
stroke = smoothstep(0.0, 1.0, stroke * uOutlineWidth);
if (uOutlineDashed > 0.5) {
  float dash = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / uDashPeriod));
  stroke *= dash;
}
diffuseColor.rgb = mix(diffuseColor.rgb, uOutlineColor, stroke * uOutlineOpacity);
```

- [ ] **Step 3: Skip outline ALU when `uOutlineEnabled < 0.5`**

- [ ] **Step 4: Visual check solid vs dashed on keyed portrait**

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(smart-matte): solid and dashed outline shader"
```

---

### Task 8: Integration polish + docs

**Files:**
- Modify: `tools/smart-matte-server/README.md`
- Modify: `apps/web/.env.example` (or env schema) with `NEXT_PUBLIC_SMART_MATTE_URL`
- Optional: hide `role==="smartMatte"` assets in media bin list filter
- Update: `docs/superpowers/specs/2026-11-30-smart-matte-design.md` status → Implemented (when done)

- [ ] **Step 1: Media bin filter** — skip assets with `role === "smartMatte"` in assets panel listing

- [ ] **Step 2: README runbook** — model path, `pip install`, uvicorn command, web env, ffmpeg on PATH

- [ ] **Step 3: End-to-end checklist**

1. Start server, open editor  
2. Image clip → Smart → Start → matte composites  
3. Outline solid / dashed  
4. Short video → progress → scrub stays aligned  
5. Switch to chroma disables smart (and reverse)

- [ ] **Step 4: Commit**

```bash
git commit -am "docs(smart-matte): runbook and media-bin hide for matte assets"
```

---

## Spec coverage check

| Spec item | Task |
|-----------|------|
| Local BiRefNet GPU service | 2 |
| `/health`, image matte | 2 |
| Video job + gray MP4 + progress | 3 |
| Web client + bake + asset attach | 4 |
| Params + mutual exclusion + Keying UI + outline controls | 1, 5 |
| Matte × alpha in compositor | 6 |
| Solid/dashed outline shader | 7 |
| Packaging / README / hide matte assets | 8 |
| No realtime scrub matting / no brush / no chroma+smart stack | Explicit non-goals — no tasks |

## Type consistency

- Param keys: `smartMatte.*` as in spec  
- Status union: `idle | running | ready | error`  
- Outline style: `solid | dashed`  
- Server port: `39201`  
- Matte sample channel: `.r` / luma  
- Asset `role: "smartMatte"`

---

## Execution

Plan saved. Choose how to implement:

1. **Subagent-Driven (recommended)** — fresh subagent per task, review between tasks  
2. **Inline Execution** — this session with executing-plans checkpoints  

Which approach?

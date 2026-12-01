# Smart Matte (智能抠像) Design

**Date:** 2026-11-30  
**Status:** Approved for spec review  
**Model:** BiRefNet_lite-512 fp16 (ONNX), GPU via ONNX Runtime DirectML  
**Out of scope (v1):** realtime per-frame scrub matting, brush refine / custom matte paint, stacking chroma-key + smart matte

---

## 1. Goal

Add **智能抠像** for image and video clips:

1. Offline bake a subject matte with a local GPU service.
2. Attach the matte to the clip (image PNG matte, or **grayscale alpha video** for video clips).
3. Composite by multiplying matte into layer alpha in the existing Three compositor path.
4. Optional **outline / 抠像描边** (solid or dashed), implemented in shader, shown only when smart matte is enabled and ready.

Chroma key remains a separate mode. v1: **chroma OR smart**, not both on the same clip.

---

## 2. Architecture (Approach B)

```
┌─────────────────────┐         HTTP          ┌──────────────────────────────┐
│  FreeFilmCut Web    │ ───────────────────► │  smart-matte-server           │
│  Keying panel       │  job + progress poll   │  ORT DirectML + BiRefNet     │
│  Compositor shader  │ ◄─────────────────── │  ffmpeg → alpha video / PNG │
└─────────────────────┘   matte asset blob    └──────────────────────────────┘
         │
         ▼
   MediaAsset (matte) hung on clip via params
         │
         ▼
   Three compositor: sample matte → alpha × outline
```

**Why local service (not in-browser ONNX):** BiRefNet_lite-512 fp16 is ~94MB; 1024 BiRefNet OOMs in `onnxruntime-web`. Desktop GPU (RTX-class DirectML) already measures ~50ms/frame — suitable for offline bake, not as a browser WASM path.

**Why alpha video (not PNG sequence):** one decode stream at playback; lower RAM and disk than thousands of frames.

---

## 3. Local service: `smart-matte-server`

### 3.1 Runtime

- Language: Python 3.12+ (matches existing bench scripts) or Node + `onnxruntime-node` + DirectML — **prefer Python** for ORT-DirectML + ffmpeg CLI glue already validated in `assets/gpu-matting-bench.py`.
- Bind: `127.0.0.1:39201` only (no LAN by default).
- Model file: `BiRefNet_lite-512` `onnx/model_fp16.onnx` (shipped under app data or configured path).
- EP: `DmlExecutionProvider` with CPU fallback; `/health` reports active provider.

### 3.2 HTTP API

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/health` | `{ ok, device, model, version }` |
| `POST` | `/v1/matte/image` | multipart image → PNG grayscale matte (8-bit) |
| `POST` | `/v1/matte/video` | multipart video → **job id** (async) |
| `GET` | `/v1/jobs/{id}` | `{ status, current, total, etaMs, error?, downloadUrl? }` |
| `GET` | `/v1/jobs/{id}/result` | download alpha video / PNG |

**Video job semantics**

- Decode source at native fps (or capped, see §3.3).
- Per frame: resize to 512×512 → BiRefNet → sigmoid → resize to source size → grayscale plane.
- Encode **grayscale alpha video** with ffmpeg for v1 as **MP4 H.264 yuv420**, matte in **Y** (U=V=128). Compositor samples **luma/R** as alpha. (WebM VP9 can replace later if packing benefits outweigh decode quirks.)
- Progress: `current/total` frames; UI polls every ~250–500ms or uses SSE later (v1 = poll).

**Image path:** sync response body = `image/png` matte, same resolution as input.

### 3.3 Limits (v1)

- Max upload size configurable (default 2GB).
- Optional max long edge for inference input stays 512 (model fixed); output matte always source resolution.
- Concurrent jobs: **1** GPU job at a time; queue or reject with 409.

### 3.4 CORS

Allow `http://localhost:*` / configured web origin only.

---

## 4. Web: clip params & assets

### 4.1 Param keys

Stored on `element.params` (same pattern as `chromaKey.*`):

| Key | Type | Meaning |
|-----|------|---------|
| `smartMatte.enabled` | boolean | Mode on (implies not using chroma for this clip) |
| `smartMatte.matteAssetId` | string \| absent | Media library id for matte image or alpha video |
| `smartMatte.status` | `idle` \| `running` \| `ready` \| `error` | Bake state |
| `smartMatte.progress` | 0..100 | UI only; not required in project file long-term |
| `smartMatte.error` | string \| absent | Last error message |
| `smartMatte.outline.enabled` | boolean | Outline master |
| `smartMatte.outline.style` | `solid` \| `dashed` | Style |
| `smartMatte.outline.color` | `#RRGGBB` | Stroke color |
| `smartMatte.outline.size` | 0..100 | Stroke width (author units → shader px) |
| `smartMatte.outline.opacity` | 0..100 | Stroke opacity (**solid only** in UI; dashed treats opacity as 100) |
| `smartMatte.outline.distance` | 0..100 | Dash gap (**dashed only**) |

**Mutual exclusion:** enabling smart matte sets `chromaKey.enabled = false` (and vice versa) in the same update.

### 4.2 Media asset

- Matte is a normal `MediaAsset` (`image` or `video`) tagged in metadata / naming so UI can hide it from the generic media bin if desired (`role: "smartMatte"` or equivalent).
- Video matte duration must match source clip media duration (trim window follows the same `trimStart`/`trimEnd` / retime as the parent clip).
- Image clip → single PNG matte asset.

### 4.3 Bake UX

1. User selects **智能抠像**, toggles enable (or clicks **开始抠像**).
2. Web checks `/health`; if down → banner: start local service.
3. **Image:** POST `/v1/matte/image` → create asset → `status=ready`.
4. **Video:** POST `/v1/matte/video` → poll job → download result → create asset → `status=ready`; show determinate progress.
5. On ready, preview uses matte immediately. Re-bake replaces asset (old blob revoked / deleted from OPFS when applicable).

Cancel: best-effort `DELETE /v1/jobs/{id}` (optional v1); at minimum UI can abandon poll and set `status=idle` without deleting server job.

---

## 5. Compositor / shader

### 5.1 Matte as alpha

Extend the visual layer path (alongside existing geometric `alphaMap`):

- When `smartMatte.enabled && status===ready` and matte texture available:
  - Sample matte (R or luminance) at the same UV as the media.
  - `alphaOut *= matte`.
- Sync: video matte seeks with clip local time (same clock as source video node).
- Geometric masks (if any) still multiply after smart matte.

Chroma-key shader path is skipped when smart matte is active.

### 5.2 Outline (抠像描边)

Visible in UI only when smart matte enabled (and preferably `ready`; disabled controls while `running`).

**Solid**

- From matte, estimate edge (screen-space derivative / Sobel magnitude, or thin band where matte crosses 0.5).
- Expand by `size` (mapped to pixels).
- Composite outline color with `opacity` **outside** the subject (or straddling edge — pick **outside/on edge**, keep interior RGB from media).
- Formula sketch: `edge = fwidth/sobel(matte)`; `stroke = smoothstep` ring; `rgb = mix(rgb, outlineRgb, stroke * opacity)`.

**Dashed**

- Same stroke ring, modulated by a 1D dash pattern:
  - `dash = step(0.5, fract(edgeCoord / period))` where `period` comes from `distance`.
  - `edgeCoord`: prefer **screen-space** along a stable axis mix (e.g. `dot(uv, vec2(12.9898,78.233))` is unstable); better: use **atan** of gradient direction × arc length approximation, or screen `gl_FragCoord` projected along edge tangent from sobel. v1 acceptable: dash in **screen space** along `gl_FragCoord.x + gl_FragCoord.y` scaled by `distance` (document as “屏幕空间虚线”; upgrade to arc-length later if needed).

Uniforms live next to other keying uniforms; author 0..100 → shader units in one resolve helper (mirror `resolveChromaKeyUniformValues`).

### 5.3 Performance

- Outline off → no edge samples (uniform branch).
- Matte video: one extra video element / decoder; reuse pool patterns from existing video nodes where possible.

---

## 6. UI (Keying panel)

Replace single “Chroma Key only” section with a mode control:

1. **Mode:** 色度抠图 | 智能抠像  
2. Chroma: existing controls (unchanged).  
3. Smart:
   - Service status indicator
   - Start / Re-bake button
   - Progress bar when `running`
   - When `ready`: **抠像描边** subsection  
     - enable  
     - style solid | dashed  
     - solid: color, size, opacity  
     - dashed: color, size, distance  

Copy can stay bilingual later; v1 English or match panel locale conventions already used in chroma tab.

---

## 7. Error handling

| Case | Behavior |
|------|----------|
| Service unreachable | `status` stays idle/error; toast + panel hint |
| Job fails mid-video | `status=error`, message from server; keep previous ready matte if re-bake failed |
| Matte asset missing after load | treat as not ready; prompt re-bake |
| GPU OOM / DML fail | server falls back CPU or returns error; `/health` reflects device |

---

## 8. Testing

- **Server unit:** preprocess dims, sigmoid, job progress monotonic, ffmpeg output readable.
- **Web unit:** param read/write, chroma↔smart mutual exclusion, outline uniform mapping.
- **Shader:** solid/dashed branches compile; matte×alpha; outline off has zero edge cost (string/uniform tests like chroma-key suite).
- **Manual:** same portrait still; short video bake with progress; scrub alignment of alpha video vs source.

---

## 9. Rollout / packaging

- Dev: `python -m smart_matte_server` (or `bun` script) documented in README snippet under `docs/`.
- Model path env: `SMART_MATTE_MODEL` defaulting to vendored/weights path.
- Web env: `NEXT_PUBLIC_SMART_MATTE_URL=http://127.0.0.1:39201`.
- Commercial note: BiRefNet weights follow upstream license; do not bundle incompatible weights without review.

---

## 10. Implementation order (for plan)

1. `smart-matte-server` image + video job + alpha encode + health.  
2. Web client (health, bake, asset attach, progress).  
3. Compositor matte alpha sampling + clock sync.  
4. Outline shader + params + Keying panel mode UI.  
5. Tests + docs.

---

## 11. Decisions locked

| Topic | Choice |
|-------|--------|
| Model | BiRefNet_lite-512 fp16 |
| Inference host | Local GPU service (DirectML) |
| Video matte storage | Alpha / grayscale video (not PNG sequence) |
| Bake model | Full offline bake with progress (not realtime playhead) |
| Outline | Shader; solid + dashed; shown when smart matte on |
| Chroma + smart | Mutually exclusive in v1 |

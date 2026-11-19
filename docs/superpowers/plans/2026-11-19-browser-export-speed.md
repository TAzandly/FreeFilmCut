# Browser Export Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut browser NLE video export wall time to ≤½ of baseline (stretch ≤¼) on long projects with flower text, via instrumentation, depth-1 render/encode overlap, HW-prefer encoder config, and cutting redundant per-frame work — without Web Worker or desktop ffmpeg.

**Architecture:** Keep `SceneExporter` as owner. Add a small `ExportProfiler` + depth-1 encode pipeline around the existing `CanvasRenderer` / mediabunny `CanvasSource` loop. Prefer hardware encode via mediabunny 1.41 `VideoEncodingConfig`. Only apply Phase-3 micro-opts that Phase-0 timings show matter (≥10% of frame time).

**Tech Stack:** TypeScript, mediabunny 1.41 (`CanvasSource`, `Output`, `BufferTarget`), existing `@/diagnostics/render-perf`, bun:test, Three compositor / video-cache.

**Spec:** `docs/superpowers/specs/2026-11-19-browser-export-speed-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| `freefilmcut/apps/web/src/diagnostics/export-perf.ts` | Export-only profiler: per-frame phases, summary dump, `window.__exportPerf` |
| `freefilmcut/apps/web/src/diagnostics/__tests__/export-perf.test.ts` | Unit tests for stats / throttle helpers |
| `freefilmcut/apps/web/src/services/renderer/export-progress.ts` | Pure progress throttle (100ms or 1%) |
| `freefilmcut/apps/web/src/services/renderer/__tests__/export-progress.test.ts` | Throttle unit tests |
| `freefilmcut/apps/web/src/services/renderer/export-encode-config.ts` | Build mediabunny video encode config + SW fallback config |
| `freefilmcut/apps/web/src/services/renderer/__tests__/export-encode-config.test.ts` | Config shape tests |
| `freefilmcut/apps/web/src/services/renderer/scene-exporter.ts` | Wire profiler, pipeline, encode config, throttled progress; remove per-frame `ensureInitialized` |
| `freefilmcut/apps/web/src/services/video-cache/service.ts` | Optional export prefetch depth (3–4) behind `setExportPrefetchDepth` |
| `freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts` | Only if Phase 0 shows flower wait dominates — short-circuit redundant awaits |

---

### Task 1: Export profiler + progress throttle (TDD)

**Files:**
- Create: `freefilmcut/apps/web/src/diagnostics/export-perf.ts`
- Create: `freefilmcut/apps/web/src/diagnostics/__tests__/export-perf.test.ts`
- Create: `freefilmcut/apps/web/src/services/renderer/export-progress.ts`
- Create: `freefilmcut/apps/web/src/services/renderer/__tests__/export-progress.test.ts`

- [ ] **Step 1: Write failing tests for progress throttle**

```typescript
// freefilmcut/apps/web/src/services/renderer/__tests__/export-progress.test.ts
import { describe, expect, test } from "bun:test";
import { shouldEmitExportProgress } from "../export-progress";

describe("shouldEmitExportProgress", () => {
	test("always emits first and last", () => {
		expect(
			shouldEmitExportProgress({
				frameIndex: 0,
				frameCount: 100,
				lastEmitMs: 0,
				lastEmitRatio: -1,
				nowMs: 1000,
			}),
		).toBe(true);
		expect(
			shouldEmitExportProgress({
				frameIndex: 99,
				frameCount: 100,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1001,
			}),
		).toBe(true);
	});

	test("emits when 100ms elapsed or ratio advanced by >= 1%", () => {
		expect(
			shouldEmitExportProgress({
				frameIndex: 5,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1099,
			}),
		).toBe(false);
		expect(
			shouldEmitExportProgress({
				frameIndex: 5,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1100,
			}),
		).toBe(true);
		expect(
			shouldEmitExportProgress({
				frameIndex: 20,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1010,
			}),
		).toBe(true);
	});
});
```

- [ ] **Step 2: Run test — expect FAIL (module missing)**

Run: `cd freefilmcut/apps/web && bun test src/services/renderer/__tests__/export-progress.test.ts`

Expected: fail resolving `../export-progress`

- [ ] **Step 3: Implement throttle helper**

```typescript
// freefilmcut/apps/web/src/services/renderer/export-progress.ts
export function shouldEmitExportProgress({
	frameIndex,
	frameCount,
	lastEmitMs,
	lastEmitRatio,
	nowMs,
	minIntervalMs = 100,
	minRatioStep = 0.01,
}: {
	frameIndex: number;
	frameCount: number;
	lastEmitMs: number;
	lastEmitRatio: number;
	nowMs: number;
	minIntervalMs?: number;
	minRatioStep?: number;
}): boolean {
	if (frameCount <= 0) return true;
	if (frameIndex <= 0) return true;
	if (frameIndex >= frameCount - 1) return true;
	const ratio = frameIndex / frameCount;
	if (nowMs - lastEmitMs >= minIntervalMs) return true;
	if (ratio - lastEmitRatio >= minRatioStep) return true;
	return false;
}
```

- [ ] **Step 4: Re-run throttle tests — expect PASS**

Run: `cd freefilmcut/apps/web && bun test src/services/renderer/__tests__/export-progress.test.ts`

- [ ] **Step 5: Write failing tests for ExportProfiler**

```typescript
// freefilmcut/apps/web/src/diagnostics/__tests__/export-perf.test.ts
import { describe, expect, test } from "bun:test";
import {
	ExportProfiler,
	formatExportPerfSummary,
} from "../export-perf";

describe("ExportProfiler", () => {
	test("records phases and builds summary with means", () => {
		const p = new ExportProfiler({ hardwareEncode: true });
		p.beginExport();
		p.beginFrame(0);
		p.markPhase("resolve", 10);
		p.markPhase("composite", 20);
		p.markPhase("encodeWait", 5);
		p.endFrame();
		p.beginFrame(1);
		p.markPhase("resolve", 12);
		p.markPhase("composite", 18);
		p.markPhase("encodeWait", 7);
		p.endFrame();
		const summary = p.endExport({ frameCount: 2, cancelled: false });
		expect(summary.frameCount).toBe(2);
		expect(summary.hardwareEncode).toBe(true);
		expect(summary.phases.resolve.count).toBe(2);
		expect(summary.phases.resolve.meanMs).toBeCloseTo(11, 5);
		const text = formatExportPerfSummary(summary);
		expect(text).toContain("export perf");
		expect(text).toContain("resolve");
	});
});
```

- [ ] **Step 6: Implement `export-perf.ts`**

Requirements:
- `ExportProfiler` with `beginExport`, `beginFrame(i)`, `markPhase(name, durationMs)`, `endFrame`, `endExport({ frameCount, cancelled })`.
- Track phases: `resolve`, `composite`, `capture`, `encodeWait` (others optional).
- Summary includes: `totalMs`, `frameCount`, `hardwareEncode`, per-phase `{ count, meanMs, p95Ms, maxMs }`, `slowestFrames` top 10 by total phase sum.
- `formatExportPerfSummary` returns a multi-line string.
- `dumpExportPerfSummary(summary)` → `console.info` when `typeof window !== "undefined"` and (`window.__exportPerf === true` OR `window.__renderPerf === true`). Always return the string so callers can log in Node tests.
- Declare `window.__exportPerf?: boolean`.

- [ ] **Step 7: Run profiler tests — expect PASS**

Run: `cd freefilmcut/apps/web && bun test src/diagnostics/__tests__/export-perf.test.ts`

- [ ] **Step 8: Commit**

```bash
git add freefilmcut/apps/web/src/diagnostics/export-perf.ts \
  freefilmcut/apps/web/src/diagnostics/__tests__/export-perf.test.ts \
  freefilmcut/apps/web/src/services/renderer/export-progress.ts \
  freefilmcut/apps/web/src/services/renderer/__tests__/export-progress.test.ts
git commit -m "feat(export): add export profiler and progress throttle helpers"
```

---

### Task 2: Encode config helper + SceneExporter instrumentation (no pipeline yet)

**Files:**
- Create: `freefilmcut/apps/web/src/services/renderer/export-encode-config.ts`
- Create: `freefilmcut/apps/web/src/services/renderer/__tests__/export-encode-config.test.ts`
- Modify: `freefilmcut/apps/web/src/services/renderer/scene-exporter.ts`

- [ ] **Step 1: Write encode-config tests**

```typescript
import { describe, expect, test } from "bun:test";
import { QUALITY_HIGH } from "mediabunny";
import {
	buildPreferredExportVideoConfig,
	buildSoftwareExportVideoConfig,
} from "../export-encode-config";

describe("export-encode-config", () => {
	test("preferred asks for hardware + quality latency + ~2s keyframes", () => {
		const cfg = buildPreferredExportVideoConfig({
			codec: "avc",
			bitrate: QUALITY_HIGH,
			fpsFloat: 30,
		});
		expect(cfg.codec).toBe("avc");
		expect(cfg.hardwareAcceleration).toBe("prefer-hardware");
		expect(cfg.latencyMode).toBe("quality");
		expect(cfg.keyFrameInterval).toBe(2);
	});

	test("software fallback omits prefer-hardware", () => {
		const cfg = buildSoftwareExportVideoConfig({
			codec: "avc",
			bitrate: QUALITY_HIGH,
			fpsFloat: 30,
		});
		expect(cfg.hardwareAcceleration).toBe("no-preference");
		expect(cfg.keyFrameInterval).toBeUndefined();
	});
});
```

Note: mediabunny types use `keyFrameInterval` in **seconds** on `VideoEncodingConfig` (see `mediabunny.d.ts`). Use `2` seconds, not `2 * fps`.

- [ ] **Step 2: Implement encode-config module**

```typescript
// freefilmcut/apps/web/src/services/renderer/export-encode-config.ts
import type { VideoEncodingConfig } from "mediabunny";

type Codec = "avc" | "vp9";

export function buildPreferredExportVideoConfig({
	codec,
	bitrate,
	fpsFloat: _fpsFloat,
}: {
	codec: Codec;
	bitrate: number;
	fpsFloat: number;
}): VideoEncodingConfig {
	return {
		codec,
		bitrate,
		hardwareAcceleration: "prefer-hardware",
		latencyMode: "quality",
		keyFrameInterval: 2,
	};
}

export function buildSoftwareExportVideoConfig({
	codec,
	bitrate,
}: {
	codec: Codec;
	bitrate: number;
	fpsFloat?: number;
}): VideoEncodingConfig {
	return {
		codec,
		bitrate,
		hardwareAcceleration: "no-preference",
	};
}
```

- [ ] **Step 3: Run encode-config tests — expect PASS**

Run: `cd freefilmcut/apps/web && bun test src/services/renderer/__tests__/export-encode-config.test.ts`

- [ ] **Step 4: Instrument `scene-exporter.ts` (still sequential await add)**

In `exportLocked`:
1. Import `ExportProfiler`, `dumpExportPerfSummary`, `shouldEmitExportProgress`, encode-config helpers.
2. Create profiler with `hardwareEncode: true` initially.
3. Build `CanvasSource` with `buildPreferredExportVideoConfig`. On first `videoSource.add` failure that looks config-related, cancel output, rebuild `Output` + `CanvasSource` with `buildSoftwareExportVideoConfig`, set `hardwareEncode: false`, restart from frame 0 (document this in a code comment). Simpler v1 acceptable for this task: **try preferred config only**; Task 3 adds fallback if needed. Prefer implementing SW fallback in Task 3 with pipeline.
4. Wrap resolve+composite timing: either split `renderer.render` by temporarily using existing `measureSpanAsync` names, or time the whole `render` as `composite` and leave `resolve` to nested `__renderPerf` spans. Minimum for this task: mark `composite` = full `renderer.render` duration; mark `encodeWait` = await `add` duration.
5. Throttle `progress` via `shouldEmitExportProgress`; always emit `1` at end.
6. On finish/cancel, `dumpExportPerfSummary(profiler.endExport(...))`.
7. **Remove** the per-frame `threeCompositor.ensureInitialized` call in the loop (size lock already set in `export()`). Keep `getOutputCanvas()` which calls ensure once at track setup.

- [ ] **Step 5: Manual baseline (Phase 0 gate)**

In Chrome on `http://localhost:3000/editor/<project>`:
1. Console: `window.__exportPerf = true`
2. Export the ~5 min project with same settings as usual (1080p / high / audio on or off — note which).
3. Copy the `export perf` console summary into the PR description or a comment under this plan checklist:
   - totalMs, frameCount, mean composite, mean encodeWait
4. Do **not** merge optimization tasks without this baseline number.

- [ ] **Step 6: Commit**

```bash
git add freefilmcut/apps/web/src/services/renderer/export-encode-config.ts \
  freefilmcut/apps/web/src/services/renderer/__tests__/export-encode-config.test.ts \
  freefilmcut/apps/web/src/services/renderer/scene-exporter.ts
git commit -m "feat(export): instrument SceneExporter and prefer HW encode config"
```

---

### Task 3: Depth-1 render/encode pipeline + HW fallback

**Files:**
- Modify: `freefilmcut/apps/web/src/services/renderer/scene-exporter.ts`
- Optional note file only if capture is async: adjust pipeline to copy canvas first

- [ ] **Step 1: Verify canvas capture is sync inside `add()`**

In Chrome console during a short export, or by reading mediabunny `CanvasSource` / `VideoSample` path: confirm `add()` creates a `VideoFrame`/`VideoSample` from the canvas **before** awaiting encoder backpressure.

Quick runtime check (temporary, remove after):

```javascript
// After render, flip a known pixel, call add without await, immediately clear canvas to black.
// If encoded frame still shows pre-clear content, capture is sync enough for depth-1 overlap.
```

If capture is **not** sync: before starting `add`, copy via `new VideoFrame(canvas, { timestamp })` or draw to an `OffscreenCanvas` double-buffer, and only then call encode. Prefer staying on `CanvasSource` if sync; otherwise document the copy approach in a short comment at the pipeline site.

- [ ] **Step 2: Implement depth-1 pipeline in `exportLocked`**

Replace the sequential loop with:

```typescript
let inflight: Promise<void> | null = null;
let lastEmitMs = 0;
let lastEmitRatio = -1;

for (let i = 0; i < frameCount; i++) {
	if (this.isCancelled) {
		if (inflight) await inflight.catch(() => {});
		await output.cancel();
		this.emit("cancelled");
		dumpExportPerfSummary(profiler.endExport({ frameCount: i, cancelled: true }));
		return null;
	}

	const timeTicks = i * ticksPerFrame;
	const timeSeconds = mediaTimeToSeconds({ time: timeTicks });

	profiler.beginFrame(i);
	const t0 = performance.now();
	await this.renderer.render({
		node: rootNode,
		time: timeTicks,
		waitForFlowerText: true,
	});
	profiler.markPhase("composite", performance.now() - t0);

	if (inflight) {
		const w0 = performance.now();
		await inflight;
		profiler.markPhase("encodeWait", performance.now() - w0);
	}

	const encodePromise = videoSource.add(timeSeconds, 1 / fpsFloat);
	inflight = encodePromise;
	profiler.endFrame();

	const nowMs = performance.now();
	if (
		shouldEmitExportProgress({
			frameIndex: i,
			frameCount,
			lastEmitMs,
			lastEmitRatio,
			nowMs,
		})
	) {
		this.emit("progress", i / frameCount);
		lastEmitMs = nowMs;
		lastEmitRatio = i / frameCount;
	}
}

if (inflight) {
	const w0 = performance.now();
	await inflight;
	profiler.markPhase("encodeWait", performance.now() - w0);
}
```

Order note (critical): **await previous `inflight` after rendering current frame, before starting current `add`**, so the canvas is not mutated while the previous encode still needs to capture — wait, if capture is sync at the start of `add`, the safe order is:

1. render i  
2. start add(i) without await (sync capture happens here)  
3. render i+1 (overlaps encode of i)  
4. await add(i) before start add(i+1)

So the loop should be:

```typescript
let inflight: Promise<void> | null = null;

for (let i = 0; i < frameCount; i++) {
  // cancel check...
  // render i (composite timed)
  if (inflight) {
    // wait previous encode backpressure BEFORE next capture? 
    // NO: wait AFTER starting current add would be wrong.
    // Correct: await previous BEFORE render? That serializes again.
    // Correct overlap: await previous AFTER render and AFTER sync-starting current add:
  }
}
```

**Canonical depth-1 sequence:**

```
render(0)
inflight = add(0)          // sync capture of frame 0
render(1)                  // overlaps encode(0)
await inflight
inflight = add(1)
render(2)
await inflight
...
await last inflight
```

Code shape:

```typescript
let inflight: Promise<void> | null = null;

for (let i = 0; i < frameCount; i++) {
	if (this.isCancelled) { /* await inflight; cancel; return */ }

	profiler.beginFrame(i);
	const c0 = performance.now();
	await this.renderer.render({ node: rootNode, time: i * ticksPerFrame, waitForFlowerText: true });
	profiler.markPhase("composite", performance.now() - c0);

	const timeSeconds = mediaTimeToSeconds({ time: i * ticksPerFrame });
	const addPromise = videoSource.add(timeSeconds, 1 / fpsFloat);
	// capture assumed sync at start of add
	if (inflight) {
		const w0 = performance.now();
		await inflight;
		profiler.markPhase("encodeWait", performance.now() - w0);
	}
	inflight = addPromise;
	profiler.endFrame();
	// throttled progress...
}
if (inflight) await inflight;
```

- [ ] **Step 3: HW encode fallback**

Wrap first `add` (or `output.start`) in try/catch. On failure:
1. Await/cancel any inflight.
2. Recreate `Output` + `CanvasSource` with `buildSoftwareExportVideoConfig`.
3. Reset loop index to 0 (re-render from start) OR fail fast with error if restart is too heavy — **prefer restart from 0** for correctness on short failure at frame 0; if failure mid-export after many frames, emit error (do not silently restart mid-way). Practical rule: fallback only if `i === 0` and no successful add yet.

- [ ] **Step 4: Smoke-test short project**

Export a ≤10s project twice; confirm file plays and duration matches. Compare console `encodeWait` mean vs Task 2 baseline — expect lower idle serial wait when composite is slow.

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/services/renderer/scene-exporter.ts
git commit -m "perf(export): overlap render with encode backpressure (depth-1)"
```

---

### Task 4: Video-cache export prefetch depth (only if Phase 0 says decode/seek hurts)

**Gate:** Skip this task if baseline `vcache:seek` / resolve time is &lt;10% of mean frame time under `__renderPerf` + `__exportPerf`.

**Files:**
- Modify: `freefilmcut/apps/web/src/services/video-cache/service.ts`
- Modify: `freefilmcut/apps/web/src/services/renderer/scene-exporter.ts` (set/clear depth around export)
- Create: `freefilmcut/apps/web/src/services/video-cache/__tests__/prefetch-depth.test.ts` (unit-test the queue helper if extracted)

- [ ] **Step 1: Add `setExportPrefetchDepth(depth: number)` on `VideoCache`**

- Default depth `1` (current `nextFrame` behavior).
- Export sets `3` at start of `exportLocked`, resets to `1` in `finally`.
- Implementation: change `nextFrame` to `prefetchQueue: WrappedCanvas[]` with max length = depth; `startPrefetch` fills until queue length === depth or iterator ends; `resolveFrame` pops from queue when valid.

Keep reverse-play / chase logic unchanged.

- [ ] **Step 2: Test queue pop/push helper in isolation if you extract `PrefetchQueue`**

Run: `cd freefilmcut/apps/web && bun test src/services/video-cache/__tests__/prefetch-depth.test.ts`

- [ ] **Step 3: Wire set/clear in SceneExporter try/finally**

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/web/src/services/video-cache/service.ts \
  freefilmcut/apps/web/src/services/renderer/scene-exporter.ts \
  freefilmcut/apps/web/src/services/video-cache/__tests__/prefetch-depth.test.ts
git commit -m "perf(export): deepen video-cache prefetch during export"
```

---

### Task 5: Flower / pack await short-circuit (only if composite wait dominates)

**Gate:** Skip unless Phase 0 shows `composite` (with flower) is the majority of frame time even after Tasks 2–3.

**Files:**
- Modify: `freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts`

- [ ] **Step 1: In `ensureFrameFlowerTexts` / export branch of `renderOneFlowerText`**

Already skip rebuild when `hash` matches. Focus on:
- Avoid re-calling `loadFlowerPackCatalog` when registry already has the pack.
- For `settlePackVideosForCapture` / `driveTextTemplateMediaForExport`: if no HTMLVideo under root (gif/seq only), skip `awaitPackVideoSeeks`.
- Do **not** disable `waitForFlowerText` for export.

- [ ] **Step 2: Manual check** — export a flower-text-only still project; text must remain non-blank in output.

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts
git commit -m "perf(export): skip redundant flower/pack video waits when idle"
```

---

### Task 6: Static-frame reuse (optional, conservative)

**Gate:** Only after a unit test; only if Phase 0 shows many frames with identical composite cost on still+static-text timelines. Default **off** behind `window.__exportReuseStaticFrames === true` or an exporter option defaulting false for this cycle if risky.

**Files:**
- Create: `freefilmcut/apps/web/src/services/renderer/export-static-frame.ts`
- Create: `freefilmcut/apps/web/src/services/renderer/__tests__/export-static-frame.test.ts`
- Modify: `scene-exporter.ts` only if tests pass and flag enabled in manual test

- [ ] **Step 1: Pure function `frameDescriptorIsStatic({ items })`**

Returns true only when every item is non-video still imagery / flowerText with no `clipLocalTime` animation drivers / no transitions / no sceneEffect packs with timelines. **Any doubt → false.**

- [ ] **Step 2: Tests covering video layer → false; still image + static text → true; transition → false**

- [ ] **Step 3: If enabled, skip `renderer.render` and call `add` with same canvas contents** (canvas unchanged). Timestamps must still advance.

- [ ] **Step 4: Commit only if implemented**

```bash
git commit -m "perf(export): optional static-frame reuse behind flag"
```

---

### Task 7: Acceptance

- [ ] **Step 1: Re-export the same ~5 min project** with `__exportPerf = true`. Record new totalMs vs Task 2 baseline. Target ≤½.

- [ ] **Step 2: Cancel mid-export** — UI recovers; no continued encode errors flooding console.

- [ ] **Step 3: Force SW path** (temporary `buildPreferredExportVideoConfig` → software only) — export succeeds.

- [ ] **Step 4: Short fixture with audio** — play exported file; spot-check A/V sync.

- [ ] **Step 5: Update spec status line** to `Implemented (browser export speed A)` in `docs/superpowers/specs/2026-11-19-browser-export-speed-design.md` and commit.

```bash
git add docs/superpowers/specs/2026-11-19-browser-export-speed-design.md
git commit -m "docs: mark browser export speed design implemented"
```

---

## Spec coverage checklist

| Spec item | Task |
|-----------|------|
| Phase 0 profiler spans + summary | Task 1–2 |
| Baseline gate before opts | Task 2 Step 5 |
| Depth-1 pipeline | Task 3 |
| Capture sync verification | Task 3 Step 1 |
| HW prefer + SW fallback | Task 2 config + Task 3 fallback |
| Progress throttle | Task 1 + Task 2 wire |
| Drop per-frame ensureInitialized | Task 2 Step 4 |
| Flower short-circuit | Task 5 (gated) |
| Prefetch depth | Task 4 (gated) |
| Static-frame reuse | Task 6 (gated/optional) |
| Acceptance ≤½ / cancel / SW / A/V | Task 7 |
| No Worker / no ffmpeg | Honored throughout |

## Notes for executors

- Run unit tests from `freefilmcut/apps/web` with `bun test <path>`.
- Do not change default export resolution/quality.
- Do not enable Task 4–6 without reading the Phase 0 numbers from Task 2.
- Prefer small commits per task as listed.

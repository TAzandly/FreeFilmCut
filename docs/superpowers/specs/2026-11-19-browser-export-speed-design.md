# Browser Export Speed — Design

**Date:** 2026-11-19  
**Status:** Implemented on main (Tasks 1–3 + Phase 3 Tasks 4–6: prefetch depth 3, flower/pack seek short-circuit, static-frame reuse default on). Acceptance: re-measure with `window.__exportPerf=true` on the ~90s / long flower-text project.  
**Scope:** Browser NLE only (no Electron/ffmpeg native encode in this cycle)  
**Approach:** A — in-place pipeline + hardware encode preference + avoid redundant work

## Goal

Make FreeFilmCut **browser** video export substantially faster for real projects (minutes-long timelines with flower text), without changing visual/audio output correctness, and without rewriting the compositor into a Web Worker.

Success bar for the reference project (~5 min, 1080p, flower text, beauty off):

- Export wall time **≤ ½** of the pre-change baseline on the same machine / same settings.
- Stretch goal: **≤ ¼** of baseline, if measurements show encode + idle wait dominate.
- Cancel still works; HW-encode unavailable falls back silently to today’s path.

Out of scope this cycle: Web Worker compositor, desktop ffmpeg, parallel multi-segment encode, changing default resolution/quality presets.

## Problem (current path)

Export is frame-sequential in `SceneExporter.exportLocked`:

1. `CanvasRenderer.render({ waitForFlowerText: true })` — resolve tree (incl. `videoCache.getFrameAt`), Three composite, await flower/pack video settle.
2. `threeCompositor.ensureInitialized(...)` every frame.
3. `await videoSource.add(time, 1/fps)` — mediabunny `CanvasSource` (WebCodecs `VideoEncoder`).
4. Emit `progress` every frame → UI re-render.

For a ~5 min / 30 fps project that is ~9k frames. Preview can be 60 fps because it does **not** hard-await flower text or drive the same encode path. Beauty-off does not remove the export flower-wait / full-res text RT path.

mediabunny **1.41.0** already exposes on `VideoEncodingConfig`:

- `hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software'`
- `latencyMode?: 'quality' | 'realtime'`
- `keyFrameInterval?: number`

`CanvasSource.add()` resolves when the output is ready for more samples (backpressure), not necessarily when the frame has finished encoding — enabling render/encode overlap without a library fork, once capture timing is verified.

## Architecture

Keep `SceneExporter` as the owner. Add an **export pipeline** helper that owns timing + in-flight encode, still calling the same `CanvasRenderer` / `threeCompositor`.

```
┌─────────────────────────────────────────────────────────────┐
│ SceneExporter.exportLocked                                  │
│  ├─ setup Output + CanvasSource (HW prefer + KF interval)   │
│  ├─ ExportProfiler (per-phase spans, summary dump)          │
│  └─ for each frame:                                         │
│       render N ──capture──► encode N (async)                │
│       while encode N in flight ──► render N+1               │
│       await encode N before starting encode N+1             │
│       throttled progress                                    │
└─────────────────────────────────────────────────────────────┘
```

Pipeline depth is **1** (at most one encode promise in flight). No unbounded queue.

## Phase plan

### Phase 0 — Baseline instrumentation (ship first)

Instrument export with the existing `@/diagnostics/render-perf` style spans (or a small sibling `export-perf`):

| Span | Measures |
|------|----------|
| `export:resolve` | `resolveRenderTree` / video decode via existing resolve spans |
| `export:composite` | compositor `render` including flower wait |
| `export:capture` | time from before `videoSource.add` until canvas pixels are owned by the encoder (see Phase 1 verify) |
| `export:encodeWait` | awaiting previous / current `add()` backpressure |
| `export:progressUi` | time spent emitting progress (optional) |

On complete/cancel/error, log a one-shot summary: total ms, frame count, mean/p95 per phase, top-10 slow frames, HW-encode used? yes/no.

Gate: run the user’s project once; record numbers in the PR / plan checklist. No optimization merges without a before number.

### Phase 1 — Render / encode overlap

1. **Verify capture semantics:** confirm mediabunny/WebCodecs snapshot of the canvas happens synchronously inside `add()` (or immediately). If not, introduce an explicit `VideoFrame` / canvas copy before kicking encode, and feed that into the encoder path (prefer staying on `CanvasSource` if docs/tests prove sync capture).
2. Implement depth-1 pipeline:
   - After rendering frame `i`, start `add(i)` without awaiting immediately.
   - Render frame `i+1`.
   - Await `add(i)` before starting `add(i+1)`.
3. On cancel: await/cancel in-flight `add`, then `output.cancel()` as today.
4. Correctness: same frame timestamps/durations; golden-ish spot checks (first/mid/last frame screenshots vs baseline) on a short fixture project.

### Phase 2 — Encoder config

When constructing `CanvasSource` encoding config:

- `hardwareAcceleration: "prefer-hardware"`
- `latencyMode: "quality"` (export is offline; do not use `realtime` unless Phase 0 shows backpressure starvation)
- `keyFrameInterval: ~2` seconds (derived from fps: `2 * fpsFloat`)

If constructing `Output` / first `add` fails due to HW config, recreate with previous defaults (`no-preference`, no forced KF) and continue. Surface HW vs SW in the Phase 0 summary only (no user-facing error).

Do not change bitrate / quality enum mapping in this cycle.

### Phase 3 — Cut redundant per-frame work

Ordered by expected risk/reward after Phase 0:

1. **Progress throttle:** emit at most every 100 ms or every 1% (whichever comes first); always emit 0 and 1.
2. **Drop redundant `ensureInitialized`:** call only when export size lock / canvas size changes, not every frame inside the hot loop (keep the lock set/clear around the whole export).
3. **Flower wait short-circuit:** if all `flowerText` items for the frame already have a built scene matching `contentHash` and Troika is synced, skip re-awaiting build; still render the text RT. Do **not** drop `waitForFlowerText` correctness for first appearance / hash change / template media seek when needed.
4. **Decode prefetch depth:** raise `video-cache` prefetch from 1 frame to 3–4 for forward export iteration only (export can set a flag or call `videoCache.setPrefetchDepth`). Do not change reverse-play semantics.
5. **Static-frame reuse (conservative):** if the frame descriptor proves no time-varying sources for that tick (no video layers, no animated params, no pack timelines, no text-anim local time change, no transitions), reuse previous encoded canvas / skip composite and feed the previous sample again **only when** timestamp still advances correctly for the container. If uncertain, composite normally. Prefer enabling this only after a unit test on a still+static-text project.

### Phase 4 — Acceptance

| Check | Criterion |
|-------|-----------|
| Speed | ≤ ½ baseline on the ~5 min flower-text project, same export options |
| A/V sync | No drift vs baseline on a 10–30 s fixture with audio |
| Visual | Spot frames match within normal encoder noise (or lossless compare of pre-encode canvas hashes if we add a debug dump) |
| Cancel | Mid-export cancel leaves no runaway encode; UI returns |
| Fallback | Force SW encode still succeeds |
| Background tab | Export completes or fails cleanly (Chrome may throttle timers; document if background is unsupported) |

## Non-goals / deferred

- **Web Worker compositor:** improves UI responsiveness more than raw throughput; revisit after A if export still blocks interaction badly.
- **Native desktop ffmpeg:** separate design when packaging gains a local encoder binary.
- **Changing default export preset** (1080p / high): product choice, not a speed fix.

## Risks

| Risk | Mitigation |
|------|------------|
| `add()` does not sync-capture → overlapped render corrupts frames | Phase 1 verification; explicit frame copy if needed |
| HW encode quality differs | Prefer-hardware is a hint; bitrate unchanged; spot-check frames |
| Static-frame reuse wrong → frozen segments | Conservative eligibility; tests; feature flag / easy revert |
| Prefetch depth raises memory | Cap at 4 pooled canvases; existing `CanvasSink` poolSize |

## Files likely touched

- `freefilmcut/apps/web/src/services/renderer/scene-exporter.ts` — pipeline + encoder config + progress throttle
- `freefilmcut/apps/web/src/core/managers/renderer-manager.ts` — progress wiring if needed
- `freefilmcut/apps/web/src/services/video-cache/service.ts` — optional prefetch depth
- `freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts` — flower short-circuit / ensureInitialized call sites
- `freefilmcut/apps/web/src/diagnostics/` — export perf summary helper
- Tests under `services/renderer` / `video-cache` as practical (node or browser)

## Implementation order

0 → 1 → 2 → 3 (1–5 as justified by Phase 0 numbers) → 4.

Do not start Phase 3 items that Phase 0 shows are already &lt;10% of frame time.

## Implementation notes

Landed on `main` (Tasks 1–6):

- **ExportProfiler + progress throttle** — `export-perf` diagnostics spans and summary dump; progress emits capped at ~100 ms / 1% (always 0 and 1).
- **SceneExporter instrumentation + prefer-hardware config** — Phase 0 per-frame phase spans; `CanvasSource` uses `hardwareAcceleration: "prefer-hardware"`, `latencyMode: "quality"`, `keyFrameInterval` ~2 s, with silent SW fallback.
- **Depth-1 render/encode overlap + software fallback** — at most one in-flight `add()`; render `i+1` while encode `i` runs; HW recreate on failure.
- **Phase 3 Task 4** — `videoCache.setExportPrefetchDepth(3)` around export; `PrefetchQueue` replaces single `nextFrame`.
- **Phase 3 Task 5** — `rootHasHtmlVideo` skips `awaitPackVideoSeeks` for gif/seq-only packs; skip `loadFlowerPackCatalog` await when catalog already cached.
- **Phase 3 Task 6** — `frameDescriptorIsStatic` / static-frame reuse default **on** for export (`waitForFlowerText`); disable with `window.__exportReuseStaticFrames = false`.

### Re-measure (acceptance)

1. Refresh the editor after pulling these changes.
2. Console: `window.__exportPerf = true`
3. Export the same ~90s / long project (same resolution/quality).
4. Copy the `export perf` summary (`totalMs`, `frameCount`, mean `composite` / `encodeWait`, `hardwareEncode`).
5. Expect lower wall time especially on still+static-text segments; video+animated flower still pays per-frame composite.

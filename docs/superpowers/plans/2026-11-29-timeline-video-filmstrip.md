# Timeline video filmstrip Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Lazy viewport filmstrip tiles for timeline video clips (trim/retime/reverse-aware), with single-frame thumbnail as placeholder.

**Architecture:** Pure tile math helpers; mediabunny `VideoSampleSink` + in-memory LRU cache; `VideoFilmstrip` React overlay mirroring `AudioWaveform` viewport logic; wire from `TiledMediaContent`.

**Tech Stack:** TypeScript, React, mediabunny, bun test

---

### Task 1: Tile math helpers

**Files:**
- Create: `freefilmcut/apps/web/src/media/filmstrip-tiles.ts`
- Test: `freefilmcut/apps/web/src/media/__tests__/filmstrip-tiles.test.ts`

- [ ] Helpers: `quantizeFilmstripSourceSec`, `filmstripTileSourceSec`, `visibleFilmstripTileRange`
- [ ] Unit tests for mapping + visible range
- [ ] Run: `bun test apps/web/src/media/__tests__/filmstrip-tiles.test.ts`

### Task 2: Filmstrip frame cache

**Files:**
- Create: `freefilmcut/apps/web/src/media/filmstrip-cache.ts`

- [ ] LRU + inflight coalesce + mediabunny getSample
- [ ] `requestFilmstripFrame` / `subscribeFilmstripCache` API

### Task 3: VideoFilmstrip UI + wire

**Files:**
- Create: `freefilmcut/apps/web/src/timeline/components/video-filmstrip.tsx`
- Modify: `freefilmcut/apps/web/src/timeline/components/timeline-element.tsx`

- [ ] Viewport tiles over thumbnail placeholder
- [ ] Video branch uses filmstrip; image unchanged

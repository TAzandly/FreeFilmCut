# Editor timeline multi anim-clip copy/paste Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Same-track animation clip copy/paste with non-overlap placement in the effect editor Timeline, plus export/NLE normalize so multi-clip tracks stay valid end-to-end.

**Architecture:** Pure placement helpers live in FreeFilmCut (`timeline-clip-layout.ts`) with Bun tests; a JS mirror in the editor (`FccTimelineClipLayout.js`) powers FccTimelineEditor (context menu, shortcuts, drag clamp, add/paste). Save/export and pack load call `normalizeAnimationTracksInAsset` before write / after parse.

**Tech Stack:** TypeScript, Bun test, three.js editor plain JS modules

**Spec:** `docs/superpowers/specs/2026-11-30-editor-timeline-anim-clip-copy-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| `freefilmcut/apps/web/src/vfxpack/timeline-clip-layout.ts` | Pure overlap / place / clamp / normalize |
| `freefilmcut/apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts` | Unit tests |
| `freefilmcut/apps/web/src/vfxpack/timeline.ts` | Re-export helpers; keep sampling as-is |
| `freefilmcut/apps/web/src/vfxpack/index.ts` | Export new symbols if other modules need them |
| `freefilmcut/apps/web/src/vfxpack/scene-builder.ts` | Normalize animation tracks when loading pack timelines |
| `three.js/editor/js/timeline/FccTimelineClipLayout.js` | JS mirror of the same helpers |
| `three.js/editor/js/timeline/FccTimelineCore.js` | Re-export layout helpers + `computeContentDuration` already exists |
| `three.js/editor/js/timeline/FccTimelineEditor.js` | UI: select, copy/paste, context menu, shortcuts, drag clamp, add-clip |
| `three.js/editor/js/timeline/FccTimelineIO.js` | Normalize before save / after load |
| `three.js/editor/js/VfxPackExporter.js` | Normalize before packing timeline JSON |

---

### Task 1: Pure layout helpers + tests (FreeFilmCut)

**Files:**
- Create: `freefilmcut/apps/web/src/vfxpack/timeline-clip-layout.ts`
- Create: `freefilmcut/apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/timeline.ts` (re-export)
- Modify: `freefilmcut/apps/web/src/vfxpack/index.ts` (re-export)

- [ ] **Step 1: Write the failing test file**

```ts
import { describe, expect, test } from "bun:test";
import {
	clipsOverlap,
	findNonOverlappingStart,
	clampClipAgainstNeighbors,
	normalizeTrackClipsNoOverlap,
	normalizeAnimationTracksInAsset,
} from "../timeline-clip-layout";

describe("clipsOverlap", () => {
	test("half-open intervals: abutting does not overlap", () => {
		expect(
			clipsOverlap(
				{ start: 0, duration: 1 },
				{ start: 1, duration: 1 },
			),
		).toBe(false);
	});
	test("detects intersection", () => {
		expect(
			clipsOverlap(
				{ start: 0, duration: 1.5 },
				{ start: 1, duration: 1 },
			),
		).toBe(true);
	});
});

describe("findNonOverlappingStart", () => {
	const clips = [
		{ id: "a", start: 0, duration: 1 },
		{ id: "b", start: 2, duration: 1 },
	];
	test("keeps preferStart when free", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 1.0,
				duration: 0.5,
				fps: 30,
			}),
		).toBe(1);
	});
	test("skips into next gap when preferStart overlaps", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0.5,
				duration: 0.5,
				fps: 30,
			}),
		).toBe(1);
	});
	test("appends after last when no gap fits", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0,
				duration: 1.5,
				fps: 30,
			}),
		).toBe(3);
	});
	test("excludeId ignores self when re-placing", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0,
				duration: 1,
				fps: 30,
				excludeId: "a",
			}),
		).toBe(0);
	});
});

describe("clampClipAgainstNeighbors", () => {
	const others = [
		{ id: "a", start: 0, duration: 1 },
		{ id: "c", start: 3, duration: 1 },
	];
	test("move cannot enter left or right neighbor", () => {
		const r = clampClipAgainstNeighbors({
			clip: { id: "b", start: 1.5, duration: 1 },
			mode: "move",
			proposedStart: 0.5,
			proposedDuration: 1,
			others,
			fps: 30,
			minDuration: 0.1,
		});
		expect(r.start).toBe(1);
		expect(r.duration).toBe(1);
	});
	test("right edge stops at next start", () => {
		const r = clampClipAgainstNeighbors({
			clip: { id: "b", start: 1, duration: 1 },
			mode: "right",
			proposedStart: 1,
			proposedDuration: 3,
			others,
			fps: 30,
			minDuration: 0.1,
		});
		expect(r.start).toBe(1);
		expect(r.duration).toBe(2);
	});
});

describe("normalizeTrackClipsNoOverlap", () => {
	test("sorts and de-overlaps without dropping", () => {
		const out = normalizeTrackClipsNoOverlap(
			[
				{ id: "b", start: 0.5, duration: 1 },
				{ id: "a", start: 0, duration: 1 },
			],
			30,
		);
		expect(out.map((c) => c.id)).toEqual(["a", "b"]);
		expect(out[0].start).toBe(0);
		expect(out[1].start).toBe(1);
		expect(out[0].duration).toBe(1);
		expect(out[1].duration).toBe(1);
	});
});

describe("normalizeAnimationTracksInAsset", () => {
	test("only touches animation tracks and extends duration", () => {
		const asset = {
			format: "freecapcut-timeline/1",
			name: "T",
			fps: 30,
			duration: 1,
			tracks: [
				{
					type: "animation",
					clips: [
						{ id: "a", start: 0, duration: 1 },
						{ id: "b", start: 0.5, duration: 1 },
					],
				},
				{
					type: "video",
					clips: [{ id: "v", start: 0, duration: 0.5 }],
				},
			],
		};
		const { changed, asset: next } = normalizeAnimationTracksInAsset(asset);
		expect(changed).toBe(true);
		expect(next.tracks[0].clips?.[1].start).toBe(1);
		expect(next.tracks[1].clips?.[0].start).toBe(0);
		expect(next.duration).toBeGreaterThanOrEqual(2);
	});
});
```

- [ ] **Step 2: Run tests — expect FAIL (module missing)**

Run: `bun test apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts`  
(cwd: `freefilmcut`)  
Expected: fail to resolve `../timeline-clip-layout`

- [ ] **Step 3: Implement helpers**

Create `freefilmcut/apps/web/src/vfxpack/timeline-clip-layout.ts`:

```ts
export type LayoutClip = {
	id?: string;
	start: number;
	duration: number;
};

function snap(t: number, fps: number): number {
	const f = Math.max(1, Number(fps) || 30);
	return Math.round((Number(t) || 0) * f) / f;
}

export function clipsOverlap(
	a: { start: number; duration: number },
	b: { start: number; duration: number },
): boolean {
	const a0 = Number(a.start) || 0;
	const a1 = a0 + (Number(a.duration) || 0);
	const b0 = Number(b.start) || 0;
	const b1 = b0 + (Number(b.duration) || 0);
	return a0 < b1 && b0 < a1;
}

export function findNonOverlappingStart({
	clips,
	preferStart,
	duration,
	fps,
	excludeId,
}: {
	clips: LayoutClip[];
	preferStart: number;
	duration: number;
	fps: number;
	excludeId?: string;
}): number {
	const dur = Math.max(0, Number(duration) || 0);
	const sorted = (clips || [])
		.filter((c) => !excludeId || c.id !== excludeId)
		.map((c) => ({
			start: Number(c.start) || 0,
			duration: Math.max(0, Number(c.duration) || 0),
		}))
		.sort((x, y) => x.start - y.start);

	let start = snap(Math.max(0, preferStart), fps);
	const fits = (s: number) =>
		!sorted.some((c) => clipsOverlap({ start: s, duration: dur }, c));

	if (fits(start)) return start;

	for (const c of sorted) {
		const after = snap(c.start + c.duration, fps);
		if (after < start) continue;
		if (fits(after)) return after;
	}
	if (sorted.length === 0) return start;
	const last = sorted[sorted.length - 1];
	return snap(last.start + last.duration, fps);
}

export function clampClipAgainstNeighbors({
	clip,
	mode,
	proposedStart,
	proposedDuration,
	others,
	fps,
	minDuration,
}: {
	clip: LayoutClip;
	mode: "move" | "left" | "right";
	proposedStart: number;
	proposedDuration: number;
	others: LayoutClip[];
	fps: number;
	minDuration: number;
}): { start: number; duration: number } {
	const minD = Math.max(1e-3, Number(minDuration) || 0.1);
	const neighbors = (others || []).filter((c) => c.id !== clip.id);
	let leftEnd = 0;
	let rightStart = Infinity;
	const mid = (Number(clip.start) || 0) + (Number(clip.duration) || 0) / 2;
	for (const n of neighbors) {
		const n0 = Number(n.start) || 0;
		const n1 = n0 + (Number(n.duration) || 0);
		if (n1 <= mid + 1e-9 && n1 > leftEnd) leftEnd = n1;
		if (n0 >= mid - 1e-9 && n0 < rightStart) rightStart = n0;
	}

	let start = snap(Math.max(0, proposedStart), fps);
	let duration = Math.max(minD, Number(proposedDuration) || minD);

	if (mode === "move") {
		start = Math.max(leftEnd, start);
		if (Number.isFinite(rightStart)) {
			start = Math.min(start, snap(rightStart - duration, fps));
		}
		start = Math.max(0, start);
		return { start, duration };
	}
	if (mode === "right") {
		start = Number(clip.start) || 0;
		let end = snap(start + duration, fps);
		if (Number.isFinite(rightStart)) end = Math.min(end, rightStart);
		duration = Math.max(minD, snap(end - start, fps));
		return { start, duration };
	}
	// left
	const endFixed =
		(Number(clip.start) || 0) + (Number(clip.duration) || minD);
	start = Math.max(leftEnd, start);
	start = Math.min(start, snap(endFixed - minD, fps));
	duration = Math.max(minD, snap(endFixed - start, fps));
	return { start, duration };
}

export function normalizeTrackClipsNoOverlap<T extends LayoutClip>(
	clips: T[],
	fps: number,
): T[] {
	const sorted = [...(clips || [])].sort(
		(a, b) => (Number(a.start) || 0) - (Number(b.start) || 0),
	);
	const out: T[] = [];
	for (const c of sorted) {
		const duration = Math.max(0, Number(c.duration) || 0);
		let start = snap(Math.max(0, Number(c.start) || 0), fps);
		if (out.length > 0) {
			const prev = out[out.length - 1];
			const prevEnd =
				(Number(prev.start) || 0) + (Number(prev.duration) || 0);
			if (start < prevEnd) start = snap(prevEnd, fps);
		}
		out.push({ ...c, start, duration });
	}
	return out;
}

export function normalizeAnimationTracksInAsset<
	T extends {
		fps?: number;
		duration?: number;
		tracks?: Array<{ type?: string; clips?: LayoutClip[] }>;
	},
>(asset: T): { asset: T; changed: boolean } {
	if (!asset || !Array.isArray(asset.tracks)) {
		return { asset, changed: false };
	}
	const fps = Number(asset.fps) || 30;
	let changed = false;
	const tracks = asset.tracks.map((tr) => {
		if (tr.type !== "animation" || !Array.isArray(tr.clips)) return tr;
		const nextClips = normalizeTrackClipsNoOverlap(tr.clips, fps);
		for (let i = 0; i < nextClips.length; i++) {
			if (
				(Number(tr.clips[i]?.start) || 0) !==
					(Number(nextClips[i]?.start) || 0) ||
				(Number(tr.clips[i]?.duration) || 0) !==
					(Number(nextClips[i]?.duration) || 0)
			) {
				changed = true;
			}
		}
		if (tr.clips.length !== nextClips.length) changed = true;
		return { ...tr, clips: nextClips };
	});
	let contentEnd = 0;
	for (const tr of tracks) {
		for (const c of tr.clips || []) {
			contentEnd = Math.max(
				contentEnd,
				(Number(c.start) || 0) + (Number(c.duration) || 0),
			);
		}
	}
	const duration = Math.max(
		0.01,
		Number(asset.duration) || 0.01,
		contentEnd || 0.01,
	);
	if (duration !== Number(asset.duration)) changed = true;
	return {
		asset: { ...asset, tracks, duration },
		changed,
	};
}
```

Re-export from `timeline.ts` and `index.ts` alongside existing timeline exports.

- [ ] **Step 4: Run tests — expect PASS**

Run: `bun test apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts`  
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/vfxpack/timeline-clip-layout.ts \
  freefilmcut/apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts \
  freefilmcut/apps/web/src/vfxpack/timeline.ts \
  freefilmcut/apps/web/src/vfxpack/index.ts
git commit -m "feat(vfxpack): non-overlap helpers for timeline anim clips"
```

---

### Task 2: Editor JS mirror of layout helpers

**Files:**
- Create: `three.js/editor/js/timeline/FccTimelineClipLayout.js`
- Modify: `three.js/editor/js/timeline/FccTimelineCore.js` (re-export)

- [ ] **Step 1: Port the same functions to JS**

`FccTimelineClipLayout.js` — same algorithm as Task 1 (no TypeScript). Export:

`clipsOverlap`, `findNonOverlappingStart`, `clampClipAgainstNeighbors`, `normalizeTrackClipsNoOverlap`, `normalizeAnimationTracksInAsset`

Bump query string on Core import sites when re-exporting (follow existing `?v=fcc-ui-*` pattern; use a new stamp e.g. `fcc-ui-250`).

- [ ] **Step 2: Re-export from `FccTimelineCore.js`**

```js
export {
	clipsOverlap,
	findNonOverlappingStart,
	clampClipAgainstNeighbors,
	normalizeTrackClipsNoOverlap,
	normalizeAnimationTracksInAsset,
} from './FccTimelineClipLayout.js?v=fcc-ui-250';
```

- [ ] **Step 3: Commit**

```bash
git add three.js/editor/js/timeline/FccTimelineClipLayout.js \
  three.js/editor/js/timeline/FccTimelineCore.js
git commit -m "feat(editor): mirror timeline anim-clip layout helpers"
```

---

### Task 3: Editor UI — select, copy/paste, context menu, drag clamp

**Files:**
- Modify: `three.js/editor/js/timeline/FccTimelineEditor.js`

- [ ] **Step 1: Import helpers; add clipboard + selectedClipId state**

Near top imports, add:

```js
import {
	findNonOverlappingStart,
	clampClipAgainstNeighbors,
	computeContentDuration, // already in Core — keep existing import path
} from './FccTimelineCore.js?v=fcc-ui-250';
```

(If `computeContentDuration` already imported from Core, only extend that import.)

State next to `selectedTrackId`:

```js
let selectedClipId = null;
/** @type {null | { animId: string, animPath?: string, duration: number, loop?: boolean, clipLocalOffset?: number }} */
let clipClipboard = null;
```

- [ ] **Step 2: Wire selection + outline in `rebuildTracksUI` clip blocks**

On clip block left-click (before drag): set `selectedClipId = clip.id`, `selectedTrackId = tr.id`, refresh outline (`outline: 2px solid #6af` when selected).

- [ ] **Step 3: Context menu + keyboard**

- Right-click on animation clip block: `preventDefault`, select clip, show menu at cursor: 复制 / 粘贴 (disabled if `!clipClipboard`) / 删除.
- Right-click on animation lane empty area: paste-only if clipboard set.
- Dismiss menu on outside mousedown / Escape.
- Document-level keydown when panel visible: Ctrl/Cmd+C copy selected anim clip; Ctrl/Cmd+V paste onto selected anim track; Delete/Backspace delete selected anim clip (don’t steal when typing in inputs).

Copy:

```js
function copySelectedAnimClip() {
	const track = getSelectedAnimTrack();
	const clip = track && (track.clips || []).find((c) => c.id === selectedClipId);
	if (!clip || !clip.animId) return false;
	clipClipboard = {
		animId: clip.animId,
		animPath: clip.animPath || '',
		duration: Math.max(0.1, Number(clip.duration) || 1),
		loop: !!clip.loop,
		clipLocalOffset: Number(clip.clipLocalOffset) || 0,
	};
	return true;
}
```

Paste:

```js
function pasteAnimClipAtPlayhead() {
	const track = getSelectedAnimTrack();
	if (!track || !clipClipboard || !asset) return false;
	if (!track.clips) track.clips = [];
	const duration = Math.max(0.1, Number(clipClipboard.duration) || 1);
	const start = findNonOverlappingStart({
		clips: track.clips,
		preferStart: playTime,
		duration,
		fps: asset.fps || 30,
	});
	const clip = {
		id: newId('clip_'),
		start,
		duration,
		animId: clipClipboard.animId,
		animPath: clipClipboard.animPath || '',
		clipLocalOffset: clipClipboard.clipLocalOffset || 0,
		loop: !!clipClipboard.loop,
	};
	track.clips.push(clip);
	selectedClipId = clip.id;
	selectedTrackId = track.id;
	asset.duration = Math.max(
		Number(asset.duration) || 0,
		start + duration,
		computeContentDuration(asset),
	);
	rebuildTracksUI();
	commitAssetEdit(true);
	return true;
}
```

Delete selected clip: splice from track, clear `selectedClipId`, rebuild + commit.

- [ ] **Step 4: `confirmClipPicker` / add paths use `findNonOverlappingStart`**

Replace `start: snapTimeToFrame(playTime, asset.fps)` in `confirmClipPicker` with `findNonOverlappingStart({ clips: track.clips, preferStart: playTime, duration, fps })`. Same pattern if any other anim add path exists.

- [ ] **Step 5: Clamp in `applyClipDragMove` for animation tracks**

After computing proposed start/duration from drag, if parent track is animation:

```js
const clamped = clampClipAgainstNeighbors({
	clip: clipDrag.clip,
	mode: clipDrag.mode,
	proposedStart: clipDrag.clip.start,
	proposedDuration: clipDrag.clip.duration,
	others: (animTrack.clips || []),
	fps: asset.fps || 30,
	minDuration: minClipDur(),
});
clipDrag.clip.start = clamped.start;
clipDrag.clip.duration = clamped.duration;
```

Store `track` (or track type + clips ref) on `clipDrag` at mousedown so clamp can see neighbors. Video/activation: leave unclamped.

- [ ] **Step 6: Manual smoke (editor)**

1. Open Timeline with an animation track + one clip.
2. Right-click clip → 复制; move playhead; 粘贴 → second non-overlapping clip.
3. Ctrl+V again → appends or fills gap; never overlaps.
4. Drag clip into neighbor → stops at edge.
5. Delete via menu / Backspace.

- [ ] **Step 7: Commit**

```bash
git add three.js/editor/js/timeline/FccTimelineEditor.js
git commit -m "feat(editor): copy/paste anim clips with non-overlap UI"
```

---

### Task 4: Normalize on save + pack export

**Files:**
- Modify: `three.js/editor/js/timeline/FccTimelineIO.js`
- Modify: `three.js/editor/js/VfxPackExporter.js`

- [ ] **Step 1: `saveTimelineAsset` / `loadTimelineAsset` / `flushTimelinesToProject`**

Import `normalizeAnimationTracksInAsset` from Core/ClipLayout.

Before `JSON.stringify` in `saveTimelineAsset`:

```js
const { asset: normalized, changed } = normalizeAnimationTracksInAsset(asset);
if (changed) {
	console.warn('[FreeFilmCut] normalized overlapping animation clips before timeline save');
	Object.assign(asset, normalized);
}
```

After successful parse in `loadTimelineAsset`, normalize into the returned asset (mutate or replace). In `flushTimelinesToProject`, rely on `saveTimelineAsset` so flush is covered.

- [ ] **Step 2: VfxPackExporter timeline write**

Where the exporter does `JSON.stringify(asset)` for `timelines/*.timeline.json` (~line 2437), normalize first:

```js
const { asset: normalized, changed } = normalizeAnimationTracksInAsset(asset);
if (changed) {
	console.warn('[FreeFilmCut] normalized overlapping animation clips before pack export', object.name);
	asset = normalized;
	object.__fccTimelineAsset = asset;
}
timelinesFolder.file(fileName, JSON.stringify(asset, null, 2));
```

Import from `./timeline/FccTimelineClipLayout.js?v=fcc-ui-250` (or Core re-export). Keep cache-bust query consistent with other editor imports.

- [ ] **Step 3: Commit**

```bash
git add three.js/editor/js/timeline/FccTimelineIO.js \
  three.js/editor/js/VfxPackExporter.js
git commit -m "feat(editor): normalize anim-clip overlap on timeline save/export"
```

---

### Task 5: NLE pack load normalize

**Files:**
- Modify: `freefilmcut/apps/web/src/vfxpack/scene-builder.ts` (~2427–2447)

- [ ] **Step 1: After parsing each timeline JSON**

```ts
import { normalizeAnimationTracksInAsset } from "@/vfxpack/timeline-clip-layout";
// ...
const parsed = JSON.parse(decodeText(bytes)) as TimelineAsset;
if (parsed) {
	const { asset, changed } = normalizeAnimationTracksInAsset(parsed);
	if (changed) {
		console.warn("[FreeFilmCut] normalized overlapping animation clips in pack timeline", rel);
	}
	timelines.push(asset);
}
```

- [ ] **Step 2: Quick check**

Run: `bun test apps/web/src/vfxpack/__tests__/timeline-clip-layout.test.ts`  
Expected: still pass

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/vfxpack/scene-builder.ts
git commit -m "feat(vfxpack): normalize anim-clip overlap when loading pack timelines"
```

---

### Task 6: Spec coverage check + push (optional)

- [ ] Confirm vs spec: copy/paste, context menu, shortcuts, drag clamp, add-clip placement, export normalize, NLE load normalize, tests. Video/activation and `mediaAnims` untouched.
- [ ] If user asked to publish: `git push origin HEAD`

---

## Spec coverage (self-review)

| Spec item | Task |
|-----------|------|
| `findNonOverlappingStart` / clamp / normalize helpers | 1, 2 |
| Clipboard payload without id/start | 3 |
| Context menu copy/paste/delete | 3 |
| Ctrl/Cmd+C/V, Delete | 3 |
| Add clip uses non-overlap | 3 |
| Drag/resize clamp on animation tracks | 3 |
| Export normalize + duration bump | 4 |
| NLE load normalize | 5 |
| Unit tests | 1 |
| No mediaAnims / video-track changes | (explicit non-goals) |

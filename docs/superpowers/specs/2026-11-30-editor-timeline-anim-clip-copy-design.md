# Editor timeline: multi animation clips per track (copy / paste, no overlap)

## Goal

On the **effect editor** Timeline (`FccTimelineEditor`), a single **animation** track must support multiple animation clips (same `.anim` reused as separate instances). Users can **copy** a clip and **paste** more instances. Clips on the same animation track **must not overlap**. Behavior must survive **vfxpack export** and **NLE pack playback**.

## Decisions (approved)

| Topic | Choice |
|-------|--------|
| Placement | Same-track instance copy; gap / append (no ripple) |
| Overlap conflict on paste | Prefer playhead; else first gap after playhead; else after last clip |
| Context menu | Right-click clip → Copy / Paste / Delete; empty lane → Paste |
| Shortcuts | Ctrl/Cmd+C, Ctrl/Cmd+V (keep alongside menu) |
| Drag / resize | Clamp against neighbors (no overlap) |
| Video / activation tracks | Out of scope this round |
| NLE `mediaAnims` (in/out/combo) | Unchanged |
| Export / NLE load | Normalize overlapping animation clips before write / after read |

## Current behavior

- Data model already allows `track.clips[]` (`freecapcut-timeline/1`). Sampling (`FccTimelineCore.sampleTimeline`, `vfxpack/timeline.samplePackTimeline`) already walks every clip.
- Pack export writes the full timeline JSON (`timelines/*.timeline.json`).
- Gaps: no copy/paste; add-clip / drag / edge-resize can overlap; no shared non-overlap helpers.

## Data + placement (shared rules)

Clipboard payload (no `id` / `start`):

```ts
{
  animId: string;
  animPath?: string;
  duration: number;
  loop?: boolean;
  clipLocalOffset?: number;
}
```

Pure helpers (editor `FccTimelineCore` + mirrored in `freefilmcut/.../vfxpack/timeline.ts`, same semantics):

| Helper | Role |
|--------|------|
| `clipsOverlap(a, b)` | Half-open `[start, start+duration)` |
| `findNonOverlappingStart({ clips, preferStart, duration, fps, excludeId? })` | Paste / add-clip start |
| `clampClipAgainstNeighbors(...)` | Drag move / left / right |
| `normalizeTrackClipsNoOverlap(clips, fps)` | Sort by start; if overlap, set `start = prev.end` (frame-snapped) |

Paste / add: `start = findNonOverlappingStart(...)`; extend `asset.duration` if content end grows.

## Editor UI

- **Select:** click clip block → selected clip; track header still selects track. Selected clip gets a stronger outline; start/duration fields bind to it.
- **Right-click on clip:** select that clip; menu **复制** / **粘贴** (disabled if clipboard empty) / **删除**.
- **Right-click on animation lane empty space:** **粘贴** only (if clipboard set); start = playhead + non-overlap placement.
- Menu: lightweight `div` popover; dismiss on outside click / Esc.
- **Ctrl/Cmd+C / V** same as menu actions.
- **Add clip** uses `findNonOverlappingStart` (no stacking on playhead).
- **Drag / edge resize:** live `clampClipAgainstNeighbors`; commit on mouseup (`commitAssetEdit`).
- **Delete / Backspace:** delete selected animation clip when one is selected.

## Export + NLE

**Export (flush timeline / VfxPackExporter):**

1. For each `type === "animation"` track, run `normalizeTrackClipsNoOverlap`.
2. Warn in console if any clip start was moved.
3. Recompute `asset.duration = max(existing, contentEnd)`.
4. Then write `.timeline.json` / pack entry.

**NLE load:**

1. When loading a pack timeline asset, normalize animation tracks the same way (legacy overlapping packs).
2. Sampling / encode paths keep current multi-clip loop; after normalize, same-track “later clip wins” overlap should not occur.

Out of scope: NLE `mediaAnims` assignment UX.

## Testing

Unit tests for the pure helpers (prefer Bun tests next to `vfxpack/timeline` and/or a small mirrored suite for editor helpers):

- Prefer start fits → unchanged.
- Prefer start overlaps → lands in next gap of sufficient length.
- No gap → append after last clip.
- Clamp move / left / right against neighbors.
- Normalize sorts and de-overlaps without dropping clips.

## Non-goals

- Ripple insert (push later clips).
- Copy creating a new track.
- Non-overlap enforcement on video / activation tracks.
- Changing `mediaAnims` in/out/combo model.

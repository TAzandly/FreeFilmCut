# Smart talking-head cut（智能剪口播）

## Goal

Add a CapCut-style「智能剪口播」workflow: open a side panel on a selected video/audio clip, transcribe with the existing browser Whisper stack, mark pauses / filler words / repeated takes, multi-select in the transcript, highlight the matching timeline range, and delete with ripple so the cut closes up. Preview and timeline stay visible while editing.

## Approach

Extend existing `transcriptionService` (transformers.js Open Whisper) with **word-level timestamps**, add a `smart-cut/` module for detection + delete orchestration, and a docked **side panel** (not a full-screen modal) launched from `TimelineToolbar`. Deletion uses split → remove middle → **forced ripple** via the existing command/ripple stack.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| Feature depth | Pauses + fillers + repeats/false starts (full CapCut-like set) |
| UI shell | Side panel; preview + timeline remain visible |
| Target media | Exactly one selected `video` or `audio` clip |
| ASR | Existing Open Whisper models (`transcriptionService`) |
| Auto-mark | Local rules only in v1 (no cloud LLM) |
| Delete confirm | Manual multi-select + delete menu (not one-click blind cut) |

## Scope

### In scope (v1)

- Toolbar icon → open/close smart-cut side panel
- Extract audio from the **selected clip’s trimmed range** only
- Word-level Whisper transcription (reuse model picker / cache patterns from Captions where practical)
- Build transcript tokens: words, pauses, filler marks, repeat marks; group into paragraphs
- Search box with match count + next/prev; seek to hit
- Click / drag select pauses and text; multi-select
- Timeline range highlight for current selection; playhead moves to selection **end**
- Floating delete control on selection; delete updates timeline **and** transcript UI
- Forced ripple for this operation (independent of toolbar ripple toggle)
- Session cache of transcript for same clip id + trim fingerprint
- Undo via normal command history

### Out of scope (v1)

- Cloud LLM “AI 去水词”
- Operating on whole-timeline mixdown or multi-clip selection
- Complex `retime` curve support (clips with non-default retime cannot use smart-cut in v1)
- Cutting linked/separated source-audio siblings automatically (v1 only mutates the selected element)
- Exporting the transcript as captions from this panel (Captions panel remains separate)
- Intra-word filler detectors that need pitch/RMS beyond gap+lexicon (optional later)

## Architecture

```text
Toolbar icon (single video|audio selected)
        │
        ▼
 Side panel (smart-cut)
        │
        ├─ extract clip audio (trim window)
        ├─ transcriptionService.transcribe (word timestamps)
        ├─ detect: pause / filler / repeat
        ├─ transcript document (tokens + paragraphs)
        │
        ├─ select tokens → merged local ranges
        │     ├─ timeline highlight
        │     └─ seek playhead to range end
        │
        └─ delete
              ├─ split at range edges (back-to-front)
              ├─ delete middle pieces
              ├─ forced ripple close gaps
              └─ remap / drop tokens in panel
```

### Modules

| Area | Location (proposed) |
|------|---------------------|
| UI panel | `apps/web/src/smart-cut/components/` |
| Detection + transcript model | `apps/web/src/smart-cut/` (`detect-*.ts`, `transcript.ts`, `selection.ts`) |
| Timeline apply | `apps/web/src/smart-cut/apply-deletes.ts` |
| Toolbar entry | `timeline/components/timeline-toolbar.tsx` + action definition |
| Whisper words | Extend `services/transcription/worker.ts` + `transcription/types.ts` |

## Transcript model

All token times are **clip-local seconds** relative to the playable trimmed media (`0` = first audible/visual frame of the clip after `trimStart`).

Timeline mapping (linear, v1):

```text
timelineTime = element.startTime + localTime
```

### Token kinds

| Kind | Meaning | UI |
|------|---------|----|
| `word` | ASR word/char unit with `[start, end)` | Selectable text |
| `pause` | Gap between words | `[... 0.6s]` chip |
| `filler` | Word matching filler lexicon (flag on word) | Distinct style; suggested delete |
| `repeat` | Region marked as restart/duplicate | Distinct style; suggested delete |

Paragraphs: split on longer pauses and/or punctuation for readability.

### Detection rules (local)

1. **Pause** — For consecutive words, `gap = next.start - prev.end`. If `gap ≥ pauseMinSec` (default **0.35**), insert a `pause` token. Pauses with `gap ≥ suggestPauseSec` (default **0.5**) get a **suggested** visual style.
2. **Filler** — Normalize (lowercase, strip punct). Match ZH/EN lexicon (`呃/嗯/啊/那个/就是/um/uh/…`). Mark as filler with suggested style.
3. **Repeat / false start** — Sliding windows of 2–N words; high normalized similarity / prefix restart where a later span continues more completely → mark earlier span as `repeat` with suggested style. Prefer precision over recall.

Suggested style is visual only in v1: tokens are **not** auto-selected. The user multi-selects explicitly, then deletes. A later “delete all suggested” action is optional and out of v1.

### Selection

- Selection = set of tokens → merged list of disjoint `[localStart, localEnd)` ranges (overlap/adjacent merge).
- Apply small padding (~**±40ms**) when cutting to protect phoneme onsets/offsets.
- Search: substring over word text; highlight hits; next/prev; seek to word start.

## Timeline delete

Process ranges **from latest to earliest** to avoid shifting later cut points.

For each range on the selected element:

1. Split at range start and end (reuse `splitElements` / equivalent trim math).
2. Delete the middle element(s).
3. Apply **forced ripple** on that track so later elements shift left by the removed duration (same spirit as freeze’s always-ripple).

Batch into one undoable unit when multiple ranges are deleted in one action.

### Playhead

Before delete: seek to selection end (timeline time). After delete: leave playhead at the join for audition.

### Transcript sync after delete

- Drop tokens fully inside deleted ranges.
- Remap surviving token times by subtracting cumulative removed duration to the left of each token.
- If the selected element id graph changes (splits), re-bind the panel to the **leftmost surviving piece** that still owns the remaining media, or re-run analysis if binding becomes ambiguous — prefer tracking via a stable “analysis source” fingerprint (`mediaId` + trim + original element id) and updating the active element id after splits.

### Edge cases

| Case | Behavior |
|------|----------|
| Range at clip head/tail | Trim only; avoid zero-length stubs |
| Delete entire clip content | Delete the element |
| Element removed/moved under panel | Clear selection; prompt re-analyze |
| Non-default retime | Disable smart-cut open/delete for that clip (v1 linear mapping only); tooltip explains why |
| No speech / empty ASR | Empty state in panel |

## UI

- **Placement:** Docked side panel (left assets/properties style region or dedicated dock). Does **not** cover preview or timeline.
- **Toolbar:** Icon in `ToolbarLeftSection`; enabled iff exactly one selected `video` \| `audio`.
- **Panel chrome:** Title「智能剪口播」/ Smart cut; search field; transcript paragraphs; loading/error/empty states; close control.
- **Selection chrome:** Timeline highlight overlay for merged ranges; floating delete control (trash) near selection in panel.
- **Language:** Follow existing editor copy conventions (EN tooltips OK if that’s current toolbar style; panel title may be bilingual later).

## Transcription changes

- Today: `return_timestamps: true` → segment chunks only (`TranscriptionSegment` = text/start/end).
- Needed: word-level output (`return_timestamps: "word"` or equivalent transformers.js API), extend types:

```ts
interface TranscriptionWord {
  text: string;
  start: number;
  end: number;
}

interface TranscriptionSegment {
  text: string;
  start: number;
  end: number;
  words?: TranscriptionWord[];
}
```

- Captions path keeps working with segments; smart-cut consumes `words` (fall back to segment-as-single-word only if words missing — degraded mode).

## Error handling

| Situation | Behavior |
|-----------|----------|
| Bad selection | Button disabled + tooltip |
| Audio extract failure | Panel error + retry |
| Model load / ASR failure | Error + retry; timeline untouched |
| Cancel while loading | Abort worker; discard partial |
| Stale clip | Prompt re-analyze |

## Testing

### Unit

- Pause / filler / repeat detectors on fixture word lists
- Selection range merge + padding
- Post-delete local-time remapping
- Word timestamp extraction from ASR-shaped payloads

### Manual

1. Select one talking-head clip → open panel → wait for transcript  
2. Search a word → playhead/highlight OK  
3. Multi-select pause + words → timeline highlight + playhead at end  
4. Delete → gap closed (ripple), transcript updates, preview continuous  
5. Undo restores clip and (on re-open or in-panel restore) consistent state  

## Success criteria

- User can remove pauses, fillers, and marked repeats from one selected clip via transcript multi-select without losing sight of preview/timeline.
- Deletes are undoable and leave a continuous timeline (no holes).
- Works offline with existing Whisper models after first model cache.

# Smart Talking-Head Cut（智能剪口播）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add CapCut-style smart talking-head cut: toolbar entry opens a left side panel over the assets column; Whisper word timestamps drive pause/filler/repeat marks; multi-select deletes ripple-close gaps on the selected video/audio clip while preview + timeline stay visible.

**Architecture:** Pure detection/selection helpers in `src/smart-cut/`; extend `transcriptionService` with optional word timestamps; extract audio from one clip’s trim window; dock UI by swapping `AssetsPanel` content when `useSmartCutStore.isOpen`; apply deletes via split → delete middle → forced ripple (`BatchCommand` + temporary `isRippleEnabled`).

**Tech Stack:** Next.js/React editor (`freefilmcut/apps/web`), `@huggingface/transformers` Whisper worker, bun:test, existing Command / BatchCommand / ripple stack, Zustand.

**Spec:** `docs/superpowers/specs/2026-12-03-smart-cut-talking-head-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| `src/transcription/types.ts` | Add `TranscriptionWord`; optional `words` on segment/result |
| `src/services/transcription/worker.ts` | `return_timestamps: "word"` when requested; extract words |
| `src/services/transcription/service.ts` | Pass `wordTimestamps` flag through to worker |
| `src/smart-cut/types.ts` | Tokens, paragraphs, ranges, analysis fingerprint |
| `src/smart-cut/fillers.ts` | ZH/EN filler lexicon + normalize |
| `src/smart-cut/detect-pauses.ts` | Insert pause tokens from word gaps |
| `src/smart-cut/detect-fillers.ts` | Flag filler words |
| `src/smart-cut/detect-repeats.ts` | Mark restart/duplicate spans |
| `src/smart-cut/build-transcript.ts` | Words → tokens + paragraphs |
| `src/smart-cut/selection.ts` | Merge token selection → padded ranges |
| `src/smart-cut/remap-tokens.ts` | Drop/remap tokens after deletes |
| `src/smart-cut/extract-clip-audio.ts` | Clip trim → Float32Array @ 16 kHz |
| `src/smart-cut/time.ts` | Local seconds ↔ timeline MediaTime helpers |
| `src/smart-cut/apply-deletes.ts` | Split/delete/ripple orchestration |
| `src/smart-cut/store.ts` | Open state, target clip, transcript cache |
| `src/smart-cut/components/smart-cut-panel.tsx` | Side panel UI |
| `src/smart-cut/components/transcript-view.tsx` | Paragraphs, multi-select, search, delete menu |
| `src/smart-cut/components/timeline-selection-highlight.tsx` | Timeline range overlay |
| `src/components/editor/panels/assets/index.tsx` | Swap to SmartCutPanel when open |
| `src/timeline/components/timeline-toolbar.tsx` | Toolbar icon |
| `src/actions/definitions.ts` + `use-editor-actions.ts` | `toggle-smart-cut` action |

---

### Task 1: Word-level transcription types + worker extraction

**Files:**
- Modify: `freefilmcut/apps/web/src/transcription/types.ts`
- Modify: `freefilmcut/apps/web/src/services/transcription/worker.ts`
- Modify: `freefilmcut/apps/web/src/services/transcription/service.ts`
- Create: `freefilmcut/apps/web/src/services/transcription/__tests__/extract-words.test.ts`

- [ ] **Step 1: Write the failing test for word extraction**

```typescript
import { describe, expect, test } from "bun:test";
import { extractWordsFromAsrChunks } from "@/services/transcription/extract-words";

describe("extractWordsFromAsrChunks", () => {
	test("maps word chunks to TranscriptionWord", () => {
		const words = extractWordsFromAsrChunks({
			chunks: [
				{ text: " 你好 ", timestamp: [0.1, 0.4] },
				{ text: "世界", timestamp: [0.45, 0.8] },
			],
			audioDurationSec: 1,
		});
		expect(words).toEqual([
			{ text: "你好", start: 0.1, end: 0.4 },
			{ text: "世界", start: 0.45, end: 0.8 },
		]);
	});

	test("fills null end with audio duration", () => {
		const words = extractWordsFromAsrChunks({
			chunks: [{ text: "尾", timestamp: [0.9, null] }],
			audioDurationSec: 1.2,
		});
		expect(words[0]?.end).toBe(1.2);
	});
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd freefilmcut && bun test apps/web/src/services/transcription/__tests__/extract-words.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement extract helper + wire types/worker/service**

Create `freefilmcut/apps/web/src/services/transcription/extract-words.ts`:

```typescript
export type AsrChunk = {
	text?: string;
	timestamp?: [number | null, number | null] | number[];
};

export function extractWordsFromAsrChunks({
	chunks,
	audioDurationSec,
}: {
	chunks: AsrChunk[];
	audioDurationSec: number;
}): Array<{ text: string; start: number; end: number }> {
	const words: Array<{ text: string; start: number; end: number }> = [];
	for (const chunk of chunks) {
		const text = chunk.text?.trim() ?? "";
		if (!text) continue;
		const ts = chunk.timestamp;
		if (!Array.isArray(ts)) continue;
		const start = ts[0] ?? 0;
		const endRaw = ts[1];
		const end =
			endRaw == null
				? Math.max(start, audioDurationSec)
				: endRaw > start
					? endRaw
					: Math.max(start, audioDurationSec);
		words.push({ text, start, end });
	}
	return words;
}
```

In `types.ts` add:

```typescript
export interface TranscriptionWord {
	text: string;
	start: number;
	end: number;
}

export interface TranscriptionSegment {
	text: string;
	start: number;
	end: number;
	words?: TranscriptionWord[];
}

export interface TranscriptionResult {
	text: string;
	segments: TranscriptionSegment[];
	words?: TranscriptionWord[];
	language: string;
}
```

In worker: accept `wordTimestamps?: boolean` on transcribe message; when true use `return_timestamps: "word"`, call `extractWordsFromAsrChunks`, include `words` on complete payload. Keep `extractSegments` for captions compatibility (when word mode, also build a single segment spanning all words with `words` attached, or group by 0.6s+ gaps).

In `service.transcribe`, add optional `wordTimestamps?: boolean` and forward to worker.

- [ ] **Step 4: Run tests**

Run: `cd freefilmcut && bun test apps/web/src/services/transcription/__tests__/extract-words.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/transcription/types.ts freefilmcut/apps/web/src/services/transcription/
git commit -m "feat(transcription): support Whisper word-level timestamps"
```

---

### Task 2: Filler lexicon + pause/filler detectors (TDD)

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/types.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/fillers.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/detect-pauses.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/detect-fillers.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/__tests__/detect.test.ts`

- [ ] **Step 1: Write failing detector tests**

```typescript
import { describe, expect, test } from "bun:test";
import { detectPauses } from "@/smart-cut/detect-pauses";
import { detectFillers } from "@/smart-cut/detect-fillers";
import type { SmartCutWord } from "@/smart-cut/types";

const words: SmartCutWord[] = [
	{ id: "w0", text: "今天", start: 0, end: 0.3 },
	{ id: "w1", text: "呃", start: 0.9, end: 1.0 },
	{ id: "w2", text: "我们", start: 1.05, end: 1.3 },
];

describe("detectPauses", () => {
	test("inserts pause when gap >= 0.35s", () => {
		const tokens = detectPauses({ words, pauseMinSec: 0.35, suggestPauseSec: 0.5 });
		const pause = tokens.find((t) => t.kind === "pause");
		expect(pause).toMatchObject({
			kind: "pause",
			start: 0.3,
			end: 0.9,
			suggested: true,
		});
	});
});

describe("detectFillers", () => {
	test("marks 呃 as filler suggested", () => {
		const marked = detectFillers({ words });
		expect(marked.find((w) => w.id === "w1")).toMatchObject({
			isFiller: true,
			suggested: true,
		});
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `cd freefilmcut && bun test apps/web/src/smart-cut/__tests__/detect.test.ts`

- [ ] **Step 3: Implement types + detectors**

`types.ts`:

```typescript
export type SmartCutWord = {
	id: string;
	text: string;
	start: number;
	end: number;
	isFiller?: boolean;
	suggested?: boolean;
};

export type SmartCutToken =
	| ({ kind: "word" } & SmartCutWord)
	| {
			kind: "pause";
			id: string;
			start: number;
			end: number;
			suggested?: boolean;
	  }
	| {
			kind: "repeat";
			id: string;
			start: number;
			end: number;
			wordIds: string[];
			suggested?: boolean;
	  };

export type SmartCutParagraph = {
	id: string;
	tokenIds: string[];
};

export type SmartCutRange = { start: number; end: number };
```

`fillers.ts`: normalize (NFKC, lower, strip punct) + set including `呃/嗯/啊/那个/就是/然后/um/uh/uhh/erm`.

`detect-pauses.ts`: walk consecutive words; if gap ≥ pauseMinSec push pause token between; `suggested = gap ≥ suggestPauseSec`.

`detect-fillers.ts`: return words with `isFiller/suggested` flags (does not insert tokens).

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): add pause and filler detectors"
```

---

### Task 3: Repeat detection + build transcript (TDD)

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/detect-repeats.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/build-transcript.ts`
- Modify: `freefilmcut/apps/web/src/smart-cut/__tests__/detect.test.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/__tests__/build-transcript.test.ts`

- [ ] **Step 1: Write failing tests**

```typescript
import { describe, expect, test } from "bun:test";
import { detectRepeats } from "@/smart-cut/detect-repeats";
import { buildTranscript } from "@/smart-cut/build-transcript";

describe("detectRepeats", () => {
	test("marks earlier duplicate phrase as repeat", () => {
		const words = [
			{ id: "a", text: "今天", start: 0, end: 0.2 },
			{ id: "b", text: "去", start: 0.2, end: 0.35 },
			{ id: "c", text: "今天", start: 0.8, end: 1.0 },
			{ id: "d", text: "去", start: 1.0, end: 1.15 },
			{ id: "e", text: "公园", start: 1.15, end: 1.4 },
		];
		const repeats = detectRepeats({ words, minWords: 2 });
		expect(repeats.length).toBeGreaterThan(0);
		expect(repeats[0]?.start).toBe(0);
		expect(repeats[0]?.end).toBe(0.35);
	});
});

describe("buildTranscript", () => {
	test("interleaves pauses and words into paragraphs", () => {
		const doc = buildTranscript({
			words: [
				{ text: "你好", start: 0, end: 0.2 },
				{ text: "呃", start: 0.9, end: 1.0 },
				{ text: "世界", start: 1.05, end: 1.3 },
			],
		});
		expect(doc.tokens.some((t) => t.kind === "pause")).toBe(true);
		expect(doc.tokens.some((t) => t.kind === "word" && t.isFiller)).toBe(true);
		expect(doc.paragraphs.length).toBeGreaterThan(0);
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement**

`detect-repeats.ts`: for window sizes 2..4, compare earlier window text join vs later; if equal (normalized) and later continues with more content OR identical restart after a pause, emit repeat covering earlier window. Prefer precision — require exact normalized match for v1.

`build-transcript.ts`:
1. Assign stable ids `w0..wn`
2. `detectFillers`
3. `detectPauses` → merge into ordered token list (word + pause)
4. `detectRepeats` → append/overlay repeat tokens (also set `suggested` on covered words)
5. Split paragraphs on pauses ≥ 0.6s or sentence punct on previous word

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): repeat detection and transcript builder"
```

---

### Task 4: Selection merge, padding, token remap (TDD)

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/selection.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/remap-tokens.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/__tests__/selection-remap.test.ts`

- [ ] **Step 1: Write failing tests**

```typescript
import { describe, expect, test } from "bun:test";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import { remapTokensAfterDeletes } from "@/smart-cut/remap-tokens";

describe("selectionToPaddedRanges", () => {
	test("merges overlapping token ranges and pads", () => {
		const ranges = selectionToPaddedRanges({
			tokens: [
				{ kind: "word", id: "w0", text: "a", start: 1.0, end: 1.2 },
				{ kind: "pause", id: "p0", start: 1.2, end: 1.8 },
			],
			selectedIds: new Set(["w0", "p0"]),
			paddingSec: 0.04,
			clipDurationSec: 10,
		});
		expect(ranges).toEqual([{ start: 0.96, end: 1.84 }]);
	});
});

describe("remapTokensAfterDeletes", () => {
	test("drops deleted tokens and shifts later times left", () => {
		const next = remapTokensAfterDeletes({
			tokens: [
				{ kind: "word", id: "w0", text: "a", start: 0, end: 0.5 },
				{ kind: "word", id: "w1", text: "b", start: 1.0, end: 1.5 },
				{ kind: "word", id: "w2", text: "c", start: 2.0, end: 2.5 },
			],
			deletedRanges: [{ start: 0.9, end: 1.6 }],
		});
		expect(next.map((t) => t.id)).toEqual(["w0", "w2"]);
		expect(next.find((t) => t.id === "w2")).toMatchObject({
			start: 1.3,
			end: 1.8,
		});
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement selection.ts + remap-tokens.ts**

Clamp padded ranges to `[0, clipDurationSec]`. Merge intervals that touch/overlap. Remap: for each surviving token, `shift = sum of deleted lengths fully to the left of token.start`.

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): selection ranges and post-delete token remap"
```

---

### Task 5: Clip audio extract + time helpers

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/time.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/extract-clip-audio.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/__tests__/time.test.ts`

- [ ] **Step 1: Write time helper tests**

```typescript
import { describe, expect, test } from "bun:test";
import { localSecToTimelineTicks, timelineTicksToLocalSec } from "@/smart-cut/time";
import { TICKS_PER_SECOND } from "@/wasm";

describe("smart-cut time", () => {
	test("round-trips local seconds through timeline ticks", () => {
		const startTime = 2 * TICKS_PER_SECOND;
		const ticks = localSecToTimelineTicks({ localSec: 1.5, elementStartTime: startTime });
		expect(ticks).toBe(startTime + 1.5 * TICKS_PER_SECOND);
		expect(
			timelineTicksToLocalSec({ timelineTicks: ticks, elementStartTime: startTime }),
		).toBeCloseTo(1.5);
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement time.ts + extract-clip-audio.ts**

`extractClipAudioForTranscription`:
1. Resolve `MediaAsset` for selected `video`/`audio` element
2. Decode full asset buffer (reuse patterns from `resolveAudioBufferForAsset` / `decodeAudioToFloat32`)
3. Slice samples for `[trimStart, trimStart+duration]` in seconds (convert MediaTime ticks → sec via `/ TICKS_PER_SECOND`)
4. Resample/downmix to mono `DEFAULT_TRANSCRIPTION_SAMPLE_RATE` (16000)
5. Return `{ samples: Float32Array, durationSec: number }`

Refuse / throw clearly if no audio track.

Also export `hasNonDefaultRetime({ element })` → true when retime rate ≠ 1 or curve present (match existing retime shape in timeline types).

- [ ] **Step 4: Run time tests PASS** (extract can be manually verified later)

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): clip audio extract and time mapping helpers"
```

---

### Task 6: Apply deletes with forced ripple

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/apply-deletes.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/__tests__/apply-deletes.test.ts`
- Read for patterns: `src/commands/timeline/element/split-elements.ts`, `delete-elements.ts`, `src/core/managers/commands.ts`

- [ ] **Step 1: Write a pure planner test (range → cut plan)**

```typescript
import { describe, expect, test } from "bun:test";
import { planClipDeletes } from "@/smart-cut/apply-deletes";

describe("planClipDeletes", () => {
	test("plans back-to-front cut points in local seconds", () => {
		const plan = planClipDeletes({
			clipDurationSec: 10,
			ranges: [
				{ start: 1, end: 2 },
				{ start: 5, end: 5.5 },
			],
		});
		expect(plan.map((p) => p.localStart)).toEqual([5, 1]);
	});

	test("clamps and drops empty ranges", () => {
		const plan = planClipDeletes({
			clipDurationSec: 3,
			ranges: [{ start: 2.9, end: 2.9 }],
		});
		expect(plan).toEqual([]);
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement planner + applySmartCutDeletes**

```typescript
export function planClipDeletes({
	clipDurationSec,
	ranges,
}: {
	clipDurationSec: number;
	ranges: Array<{ start: number; end: number }>;
}) {
	return ranges
		.map((r) => ({
			localStart: Math.max(0, r.start),
			localEnd: Math.min(clipDurationSec, r.end),
		}))
		.filter((r) => r.localEnd - r.localStart > 1e-3)
		.sort((a, b) => b.localStart - a.localStart);
}

export function applySmartCutDeletes({
	editor,
	trackId,
	elementId,
	rangesLocalSec,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	rangesLocalSec: Array<{ start: number; end: number }>;
}): { survivingElementId: string | null } {
	// 1. Resolve element; convert localSec → timeline MediaTime with element.startTime
	// 2. const prev = editor.command.isRippleEnabled
	// 3. editor.command.isRippleEnabled = true
	// 4. For each planned range (back-to-front):
	//      - splitElements at end, then at start (or equivalent retain middle then delete)
	//      - delete middle element id
	//    Prefer one BatchCommand wrapping all Split/Delete commands if feasible;
	//    if SplitElementsCommand must execute immediately for ids, execute sequentially
	//    under forced ripple so CommandManager closes gaps.
	// 5. Restore isRippleEnabled = prev
	// 6. Return leftmost surviving piece id still on track for this media fingerprint
}
```

Implementation note: study `SplitElementsCommand` id mapping (`getRightSideElements`). Typical sequence per range at timeline times `T0`/`T1`:
1. Split at `T1` → keep both; right piece starts at T1
2. Split left piece at `T0` → middle is between T0 and T1
3. Delete middle element
With forced ripple, pieces after the hole shift left.

Head/tail ranges: if `localStart≈0`, only split at end and delete left; if `localEnd≈duration`, split at start and delete right.

- [ ] **Step 4: Run planner tests PASS**; manually smoke one delete in editor after UI lands

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): plan and apply ripple deletes on clip"
```

---

### Task 7: Smart-cut store + panel shell in assets column

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/store.ts`
- Create: `freefilmcut/apps/web/src/smart-cut/components/smart-cut-panel.tsx`
- Modify: `freefilmcut/apps/web/src/components/editor/panels/assets/index.tsx`

- [ ] **Step 1: Add Zustand store**

```typescript
import { create } from "zustand";
import type { SmartCutToken, SmartCutParagraph } from "./types";

type Target = { trackId: string; elementId: string; mediaId: string; trimKey: string };

type SmartCutState = {
	isOpen: boolean;
	target: Target | null;
	status: "idle" | "loading" | "ready" | "error";
	error: string | null;
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
	selectedIds: Set<string>;
	searchQuery: string;
	openFor: (target: Target) => void;
	close: () => void;
	setAnalysis: (args: {
		tokens: SmartCutToken[];
		paragraphs: SmartCutParagraph[];
	}) => void;
	setStatus: (status: SmartCutState["status"], error?: string | null) => void;
	setSelectedIds: (ids: Set<string>) => void;
	setSearchQuery: (q: string) => void;
};

export const useSmartCutStore = create<SmartCutState>((set) => ({
	isOpen: false,
	target: null,
	status: "idle",
	error: null,
	tokens: [],
	paragraphs: [],
	selectedIds: new Set(),
	searchQuery: "",
	openFor: (target) =>
		set({
			isOpen: true,
			target,
			status: "loading",
			error: null,
			tokens: [],
			paragraphs: [],
			selectedIds: new Set(),
		}),
	close: () =>
		set({
			isOpen: false,
			target: null,
			status: "idle",
			error: null,
			tokens: [],
			paragraphs: [],
			selectedIds: new Set(),
			searchQuery: "",
		}),
	setAnalysis: ({ tokens, paragraphs }) =>
		set({ tokens, paragraphs, status: "ready", error: null }),
	setStatus: (status, error = null) => set({ status, error }),
	setSelectedIds: (selectedIds) => set({ selectedIds }),
	setSearchQuery: (searchQuery) => set({ searchQuery }),
}));
```

- [ ] **Step 2: Implement SmartCutPanel shell**

`PanelView`-like layout: title「智能剪口播」, close button → `close()`, search input (wired to store), body area for loading/error/empty/transcript placeholder.

- [ ] **Step 3: Swap AssetsPanel when open**

In `assets/index.tsx`:

```tsx
const smartCutOpen = useSmartCutStore((s) => s.isOpen);
if (smartCutOpen) {
	return (
		<div className="panel bg-background flex h-full rounded-sm border overflow-hidden">
			<SmartCutPanel />
		</div>
	);
}
// existing tab UI...
```

- [ ] **Step 4: Manual check** — temporarily call `openFor` from console/toolbar stub; left column shows panel; preview/timeline still visible

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut freefilmcut/apps/web/src/components/editor/panels/assets/index.tsx
git commit -m "feat(smart-cut): side panel shell replacing assets column"
```

---

### Task 8: Analyze pipeline inside panel

**Files:**
- Modify: `freefilmcut/apps/web/src/smart-cut/components/smart-cut-panel.tsx`
- Create: `freefilmcut/apps/web/src/smart-cut/analyze.ts`

- [ ] **Step 1: Implement `analyzeSelectedClip`**

```typescript
export async function analyzeSelectedClip({
	editor,
	trackId,
	elementId,
	onProgress,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	onProgress?: (p: TranscriptionProgress) => void;
}) {
	const el = /* resolve video|audio */;
	if (!el || (el.type !== "video" && el.type !== "audio")) {
		throw new Error("Select a video or audio clip");
	}
	if (hasNonDefaultRetime({ element: el })) {
		throw new Error("Smart cut does not support retimed clips yet");
	}
	const { samples } = await extractClipAudioForTranscription({ editor, element: el });
	const result = await transcriptionService.transcribe({
		audioData: samples,
		language: "auto",
		wordTimestamps: true,
		onProgress,
	});
	const words = result.words ?? [];
	return buildTranscript({ words });
}
```

- [ ] **Step 2: On panel mount / target set, run analyze; session-cache by `mediaId+trimKey` in store module Map**

- [ ] **Step 3: Show progress strings (loading model / transcribing) and errors with Retry**

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut
git commit -m "feat(smart-cut): analyze clip with Whisper words into transcript"
```

---

### Task 9: Transcript view — search, multi-select, delete menu, playhead

**Files:**
- Create: `freefilmcut/apps/web/src/smart-cut/components/transcript-view.tsx`
- Create: `freefilmcut/apps/web/src/smart-cut/components/timeline-selection-highlight.tsx`
- Modify: timeline overlay host (preview/timeline layer — find where bookmarks/overlays render; prefer a thin absolute highlight in `timeline/components`)

- [ ] **Step 1: Render paragraphs**

- Words as selectable spans; pauses as `[... Xs]` chips; filler/repeat suggested styling (muted/strike or tint — match editor tokens, avoid purple glow)
- Pointer drag / click toggles selection; Shift adds range; Ctrl/Cmd toggles
- On selection change: `setSelectedIds`; compute padded ranges; `editor.playback.seek` to selection end timeline time

- [ ] **Step 2: Search**

Filter/highlight word tokens containing query; show `i/n`; buttons for next/prev; seek to hit start

- [ ] **Step 3: Floating delete control** when `selectedIds.size > 0`

On click:
1. `ranges = selectionToPaddedRanges(...)`
2. `applySmartCutDeletes(...)`
3. `remapTokensAfterDeletes` → `setAnalysis`
4. Clear selection; keep playhead at join

- [ ] **Step 4: Timeline highlight**

Component subscribed to store selection + target element startTime; draw one or more highlight rects in timeline coordinates (reuse zoom/scroll helpers from timeline store). Mount beside existing timeline tracks UI.

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/smart-cut freefilmcut/apps/web/src/timeline/components
git commit -m "feat(smart-cut): transcript multi-select, search, highlight, delete"
```

---

### Task 10: Toolbar icon + action gating

**Files:**
- Modify: `freefilmcut/apps/web/src/actions/definitions.ts`
- Modify: `freefilmcut/apps/web/src/actions/use-editor-actions.ts`
- Modify: `freefilmcut/apps/web/src/timeline/components/timeline-toolbar.tsx`

- [ ] **Step 1: Register action `toggle-smart-cut`**

Description: "Smart talking-head cut". Handler:
- If panel open → `close()`
- Else require exactly one selected `video`|`audio` without non-default retime
- Build `trimKey` from `trimStart/trimEnd/duration`
- `openFor({ trackId, elementId, mediaId, trimKey })`

- [ ] **Step 2: Toolbar button** in `ToolbarLeftSection` (after graph editor divider or near split cluster)

Use a Hugeicons sparkles/scissors-adjacent icon; `disabled` when selection invalid; tooltip: "Smart cut" / 「智能剪口播」; `isActive` when store `isOpen`

- [ ] **Step 3: Manual QA checklist from spec**

1. Select talking-head clip → open → transcript  
2. Search word → seek OK  
3. Multi-select pause+words → timeline highlight + playhead at end  
4. Delete → continuous timeline, transcript updates  
5. Undo restores  
6. Preview + timeline visible throughout  

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/web/src/actions freefilmcut/apps/web/src/timeline/components/timeline-toolbar.tsx
git commit -m "feat(smart-cut): toolbar entry to open talking-head cut panel"
```

---

## Spec coverage checklist

| Spec requirement | Task |
|------------------|------|
| Word-level Whisper | 1, 8 |
| Pause / filler / repeat marks | 2, 3 |
| Side panel (not modal); preview+timeline visible | 7, 10 |
| Single selected video/audio | 8, 10 |
| Search | 9 |
| Multi-select + timeline highlight + playhead at end | 9 |
| Delete + forced ripple + transcript sync | 4, 6, 9 |
| Session cache | 8 |
| Retime disabled | 5, 8, 10 |
| Errors / empty / retry | 8 |
| Unit tests for detectors/selection/remap | 2–4, 6 |

## Notes for implementers

- Times on timeline elements are **MediaTime ticks**; ASR and smart-cut tokens use **seconds**. Always convert with `TICKS_PER_SECOND`.
- Do not auto-select suggested tokens in v1 (style only).
- Captions flow must keep working with segment timestamps when `wordTimestamps` is false/omitted.
- Prefer small pure functions; keep React panel thin.

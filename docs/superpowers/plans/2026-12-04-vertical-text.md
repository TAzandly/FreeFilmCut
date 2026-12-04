# Vertical Text + Multi-Slot Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CapCut-like six-way text align with true CJK vertical layout, multi-slot text templates, asset-editor round-trip, and existing textanim working on vertical glyph centers.

**Architecture:** Shared pure layout (`layoutVerticalText` / align helpers) feeds NLE measure + Troika compositor and the asset-editor UIText path. `TextAlign` gains `vertical-*` values. Templates persist `textSlots[]` (legacy `content` upgrades to one slot). Six-icon Align UI in NLE and editor; template browser does not expose vertical. Textanim keeps pack format; glyph sync reads vertical layout midpoints.

**Tech Stack:** TypeScript, Bun tests (`bun test`), Troika text (NLE + editor), Zustand/params for NLE text elements, Three.js editor UI (`Sidebar.Object.UI.js`, `UIText.js`), vfxpack text-template apply/export.

**Spec:** `docs/superpowers/specs/2026-12-04-vertical-text-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| Create `freefilmcut/apps/web/src/text/align.ts` | `TextAlign` extended type, `isVerticalTextAlign`, `parseTextAlign`, horizontal placement helpers |
| Create `freefilmcut/apps/web/src/text/vertical-layout.ts` | Pure CJK vertical column layout + glyph centers |
| Create `freefilmcut/apps/web/src/text/__tests__/align.test.ts` | Align parse/serialize tests |
| Create `freefilmcut/apps/web/src/text/__tests__/vertical-layout.test.ts` | Column split / spacing / placement tests |
| Create `freefilmcut/apps/web/src/text/text-slots.ts` | `TextSlot` type, legacy `content` ↔ `textSlots` upgrade |
| Create `freefilmcut/apps/web/src/text/__tests__/text-slots.test.ts` | Slot upgrade / patch isolation tests |
| Modify `freefilmcut/apps/web/src/text/primitives.ts` | Re-export `TextAlign` from `align.ts` (keep other types) |
| Modify `freefilmcut/apps/web/src/text/measure-element.ts` | `readTextAlign` accepts vertical values |
| Modify `freefilmcut/apps/web/src/params/registry.ts` | `textAlign` select options include vertical-* |
| Modify `freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx` | Six AlignButtons; multi-slot content editors for templates |
| Modify `freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts` | Feed vertical layout into Troika/UI text path |
| Modify `freefilmcut/apps/web/src/vfxpack/apply-text-template.ts` | Emit/consume `textSlots`; map multi UIText |
| Modify `freefilmcut/apps/web/src/vfxpack/textanim/clip-char-sync.ts` (and/or TextAnim caret source) | Use vertical glyph centers when align is vertical |
| Modify `three.js/editor/js/Sidebar.Object.UI.js` | Six-way align control |
| Modify `three.js/editor/js/ui/UIText.js` | Vertical layout when `ui.align` is vertical-* |
| Modify `three.js/editor/js/TextTemplatePackExporter.js` (and/or synthesize path) | Export multiple UITexts as slots + vertical align |

---

### Task 1: Align helpers + TextAlign type

**Files:**
- Create: `freefilmcut/apps/web/src/text/align.ts`
- Create: `freefilmcut/apps/web/src/text/__tests__/align.test.ts`
- Modify: `freefilmcut/apps/web/src/text/primitives.ts` (re-export `TextAlign`)
- Modify: `freefilmcut/apps/web/src/text/measure-element.ts` (`readTextAlign`)

- [ ] **Step 1: Write failing tests**

```ts
// freefilmcut/apps/web/src/text/__tests__/align.test.ts
import { describe, expect, test } from "bun:test";
import {
	isVerticalTextAlign,
	parseTextAlign,
	HORIZONTAL_TEXT_ALIGNS,
	VERTICAL_TEXT_ALIGNS,
} from "@/text/align";

describe("parseTextAlign", () => {
	test("keeps horizontal values", () => {
		expect(parseTextAlign({ value: "left", fallback: "center" })).toBe("left");
		expect(parseTextAlign({ value: "center", fallback: "left" })).toBe("center");
		expect(parseTextAlign({ value: "right", fallback: "center" })).toBe("right");
	});

	test("accepts vertical values", () => {
		expect(parseTextAlign({ value: "vertical-left", fallback: "center" })).toBe(
			"vertical-left",
		);
		expect(parseTextAlign({ value: "vertical-center", fallback: "center" })).toBe(
			"vertical-center",
		);
		expect(parseTextAlign({ value: "vertical-right", fallback: "center" })).toBe(
			"vertical-right",
		);
	});

	test("unknown falls back", () => {
		expect(parseTextAlign({ value: "nope", fallback: "center" })).toBe("center");
		expect(parseTextAlign({ value: 1, fallback: "left" })).toBe("left");
	});
});

describe("isVerticalTextAlign", () => {
	test("detects vertical-* only", () => {
		for (const a of VERTICAL_TEXT_ALIGNS) {
			expect(isVerticalTextAlign(a)).toBe(true);
		}
		for (const a of HORIZONTAL_TEXT_ALIGNS) {
			expect(isVerticalTextAlign(a)).toBe(false);
		}
	});
});
```

- [ ] **Step 2: Run tests — expect FAIL**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/align.test.ts
```

Expected: module `@/text/align` not found (or export missing).

- [ ] **Step 3: Implement `align.ts` and wire types**

```ts
// freefilmcut/apps/web/src/text/align.ts
export const HORIZONTAL_TEXT_ALIGNS = ["left", "center", "right"] as const;
export const VERTICAL_TEXT_ALIGNS = [
	"vertical-left",
	"vertical-center",
	"vertical-right",
] as const;

export type HorizontalTextAlign = (typeof HORIZONTAL_TEXT_ALIGNS)[number];
export type VerticalTextAlign = (typeof VERTICAL_TEXT_ALIGNS)[number];
export type TextAlign = HorizontalTextAlign | VerticalTextAlign;

export function isVerticalTextAlign(value: string): value is VerticalTextAlign {
	return (VERTICAL_TEXT_ALIGNS as readonly string[]).includes(value);
}

export function parseTextAlign({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextAlign;
}): TextAlign {
	if (typeof value !== "string") return fallback;
	if ((HORIZONTAL_TEXT_ALIGNS as readonly string[]).includes(value)) {
		return value as HorizontalTextAlign;
	}
	if ((VERTICAL_TEXT_ALIGNS as readonly string[]).includes(value)) {
		return value as VerticalTextAlign;
	}
	return fallback;
}

/** Horizontal placement inside bounds for vertical blocks. */
export function verticalBlockHorizontalAlign(
	align: VerticalTextAlign,
): HorizontalTextAlign {
	if (align === "vertical-left") return "left";
	if (align === "vertical-right") return "right";
	return "center";
}
```

In `primitives.ts`: remove local `TextAlign` union; `export type { TextAlign } from "./align";` (and keep other exports).

In `measure-element.ts`: import `parseTextAlign` / `TextAlign` from `@/text/align` and replace `readTextAlign` body with `parseTextAlign`.

- [ ] **Step 4: Run tests — expect PASS**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/align.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/text/align.ts freefilmcut/apps/web/src/text/__tests__/align.test.ts freefilmcut/apps/web/src/text/primitives.ts freefilmcut/apps/web/src/text/measure-element.ts
git commit -m "feat(text): extend TextAlign with vertical-* helpers"
```

---

### Task 2: Pure vertical layout

**Files:**
- Create: `freefilmcut/apps/web/src/text/vertical-layout.ts`
- Create: `freefilmcut/apps/web/src/text/__tests__/vertical-layout.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, test } from "bun:test";
import { layoutVerticalText } from "@/text/vertical-layout";

describe("layoutVerticalText", () => {
	test("single column top-to-bottom", () => {
		const layout = layoutVerticalText({
			text: "甲乙丙",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 10,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		expect(layout.columns).toHaveLength(1);
		expect(layout.glyphs.map((g) => g.char)).toEqual(["甲", "乙", "丙"]);
		expect(layout.glyphs[0]!.y).toBeLessThan(layout.glyphs[1]!.y);
		expect(layout.glyphs[1]!.y).toBeLessThan(layout.glyphs[2]!.y);
	});

	test("wraps to next column on the left", () => {
		const layout = layoutVerticalText({
			text: "一二三四五",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 8,
			// one glyph ~20px tall → only 2 fit per column
			maxColumnHeight: 45,
			blockAlign: "vertical-center",
		});
		expect(layout.columns.length).toBeGreaterThan(1);
		// First column is rightmost (CJK vertical)
		expect(layout.columns[0]!.x).toBeGreaterThan(layout.columns[1]!.x);
	});

	test("letterSpacing increases vertical gap", () => {
		const tight = layoutVerticalText({
			text: "甲乙",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 0,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		const loose = layoutVerticalText({
			text: "甲乙",
			fontSize: 20,
			letterSpacing: 10,
			columnGap: 0,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		const d0 = tight.glyphs[1]!.y - tight.glyphs[0]!.y;
		const d1 = loose.glyphs[1]!.y - loose.glyphs[0]!.y;
		expect(d1).toBeGreaterThan(d0);
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/vertical-layout.test.ts
```

- [ ] **Step 3: Implement `layoutVerticalText`**

```ts
// freefilmcut/apps/web/src/text/vertical-layout.ts
import type { VerticalTextAlign } from "@/text/align";
import { verticalBlockHorizontalAlign } from "@/text/align";

export type VerticalGlyph = {
	char: string;
	/** Center X in local block space */
	x: number;
	/** Center Y in local block space (down positive) */
	y: number;
	columnIndex: number;
	indexInColumn: number;
};

export type VerticalColumn = {
	chars: string[];
	x: number;
	glyphs: VerticalGlyph[];
};

export type VerticalTextLayout = {
	columns: VerticalColumn[];
	glyphs: VerticalGlyph[];
	width: number;
	height: number;
};

function iterableChars(text: string): string[] {
	// Spread respects most surrogate pairs / common CJK; good enough for v1.
	return [...text.replace(/\r\n/g, "\n")].filter((ch) => ch !== "\n" || false);
}

export function layoutVerticalText({
	text,
	fontSize,
	letterSpacing,
	columnGap,
	maxColumnHeight,
	blockAlign,
}: {
	text: string;
	fontSize: number;
	letterSpacing: number;
	/** Inter-column gap (from lineHeight mapping). */
	columnGap: number;
	maxColumnHeight: number;
	blockAlign: VerticalTextAlign;
}): VerticalTextLayout {
	const chars = [...text.replace(/\r\n/g, "\n")].filter((ch) => ch !== "\n");
	const advance = fontSize + letterSpacing;
	const maxPerColumn = Math.max(1, Math.floor(maxColumnHeight / Math.max(advance, 1e-3)));

	const rawColumns: string[][] = [];
	for (let i = 0; i < chars.length; i += maxPerColumn) {
		rawColumns.push(chars.slice(i, i + maxPerColumn));
	}
	if (rawColumns.length === 0) {
		return { columns: [], glyphs: [], width: 0, height: 0 };
	}

	const colWidth = fontSize;
	const glyphs: VerticalGlyph[] = [];
	const columns: VerticalColumn[] = [];

	// Place columns right → left: index 0 is rightmost.
	for (let c = 0; c < rawColumns.length; c++) {
		const colChars = rawColumns[c]!;
		const x = -c * (colWidth + columnGap);
		const colGlyphs: VerticalGlyph[] = [];
		for (let r = 0; r < colChars.length; r++) {
			const g: VerticalGlyph = {
				char: colChars[r]!,
				x,
				y: r * advance,
				columnIndex: c,
				indexInColumn: r,
			};
			colGlyphs.push(g);
			glyphs.push(g);
		}
		columns.push({ chars: colChars, x, glyphs: colGlyphs });
	}

	const height =
		Math.max(...columns.map((col) => col.chars.length * advance - letterSpacing), 0) ||
		0;
	const width =
		rawColumns.length * colWidth + Math.max(0, rawColumns.length - 1) * columnGap;

	// Shift so block sits in local space with origin at visual center/top-left as needed.
	// Normalize: leftmost column x becomes -width/2.. for center later via blockAlign.
	const minX = Math.min(...columns.map((c) => c.x)) - colWidth / 2;
	const maxX = Math.max(...columns.map((c) => c.x)) + colWidth / 2;
	const contentW = maxX - minX;
	const hAlign = verticalBlockHorizontalAlign(blockAlign);
	let shiftX = -minX; // left-align content to x=0
	if (hAlign === "center") shiftX = -minX - contentW / 2;
	if (hAlign === "right") shiftX = -minX - contentW;

	for (const g of glyphs) {
		g.x += shiftX;
	}
	for (const col of columns) {
		col.x += shiftX;
	}

	return { columns, glyphs, width: contentW, height };
}
```

Tune constants so tests pass (glyph `y` ordering and column `x` ordering). Prefer fixing the implementation over weakening tests.

- [ ] **Step 4: Run — expect PASS**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/vertical-layout.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/text/vertical-layout.ts freefilmcut/apps/web/src/text/__tests__/vertical-layout.test.ts
git commit -m "feat(text): add CJK vertical column layout"
```

---

### Task 3: Text slots helpers

**Files:**
- Create: `freefilmcut/apps/web/src/text/text-slots.ts`
- Create: `freefilmcut/apps/web/src/text/__tests__/text-slots.test.ts`

- [ ] **Step 1: Failing tests**

```ts
import { describe, expect, test } from "bun:test";
import {
	normalizeTextSlots,
	updateTextSlotContent,
	primaryTextContent,
} from "@/text/text-slots";

describe("normalizeTextSlots", () => {
	test("upgrades legacy content", () => {
		expect(normalizeTextSlots({ content: "你好", textSlots: null })).toEqual([
			{ id: "slot0", content: "你好" },
		]);
	});

	test("keeps existing slots", () => {
		const slots = [
			{ id: "a", content: "特邀嘉宾" },
			{ id: "b", content: "小助理" },
		];
		expect(normalizeTextSlots({ content: "ignored", textSlots: slots })).toEqual(
			slots,
		);
	});
});

describe("updateTextSlotContent", () => {
	test("does not clobber other slots", () => {
		const next = updateTextSlotContent({
			slots: [
				{ id: "a", content: "特邀嘉宾" },
				{ id: "b", content: "小助理" },
			],
			slotId: "b",
			content: "主演",
		});
		expect(next[0]?.content).toBe("特邀嘉宾");
		expect(next[1]?.content).toBe("主演");
	});
});

describe("primaryTextContent", () => {
	test("returns first slot or legacy", () => {
		expect(primaryTextContent({ content: "x", textSlots: [] })).toBe("x");
		expect(
			primaryTextContent({
				content: "",
				textSlots: [{ id: "a", content: "甲" }],
			}),
		).toBe("甲");
	});
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/text-slots.test.ts
```

- [ ] **Step 3: Implement**

```ts
// freefilmcut/apps/web/src/text/text-slots.ts
import type { TextAlign } from "@/text/align";

export type TextSlot = {
	id: string;
	label?: string;
	content: string;
	textAlign?: TextAlign;
};

export function normalizeTextSlots({
	content,
	textSlots,
}: {
	content?: string | null;
	textSlots?: TextSlot[] | null;
}): TextSlot[] {
	if (Array.isArray(textSlots) && textSlots.length > 0) {
		return textSlots.map((slot, index) => ({
			id: slot.id || `slot${index}`,
			label: slot.label,
			content: typeof slot.content === "string" ? slot.content : "",
			textAlign: slot.textAlign,
		}));
	}
	return [
		{
			id: "slot0",
			content: typeof content === "string" ? content : "",
		},
	];
}

export function updateTextSlotContent({
	slots,
	slotId,
	content,
}: {
	slots: TextSlot[];
	slotId: string;
	content: string;
}): TextSlot[] {
	return slots.map((slot) =>
		slot.id === slotId ? { ...slot, content } : slot,
	);
}

export function primaryTextContent({
	content,
	textSlots,
}: {
	content?: string | null;
	textSlots?: TextSlot[] | null;
}): string {
	const slots = normalizeTextSlots({ content, textSlots });
	return slots[0]?.content ?? (typeof content === "string" ? content : "");
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/text-slots.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/web/src/text/text-slots.ts freefilmcut/apps/web/src/text/__tests__/text-slots.test.ts
git commit -m "feat(text): add textSlots normalize/update helpers"
```

---

### Task 4: NLE six-way Align UI + param options

**Files:**
- Modify: `freefilmcut/apps/web/src/params/registry.ts` (`textAlign` options ~514–524)
- Modify: `freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx` (`AlignButtons` ~1511–1557)

- [ ] **Step 1: Extend param registry options**

Replace `textAlign` options with:

```ts
options: [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
  { value: "vertical-left", label: "Vertical Left" },
  { value: "vertical-center", label: "Vertical Center" },
  { value: "vertical-right", label: "Vertical Right" },
],
```

- [ ] **Step 2: Extend `AlignButtons` / `AlignIcon`**

Update `AlignButtons` items to six ids (`left`…`vertical-right`). Extend `AlignIcon` to draw vertical variants (three short vertical bars / CapCut-like glyphs). Keep `onChange` writing `textAlign` via existing `commitParams`.

Use `parseTextAlign` when reading `textAlign` from params (replace raw `readString` if needed).

- [ ] **Step 3: Manual check**

Run NLE (`start-filmcut.bat` / `bun dev`), select a text clip, confirm six icons toggle and persist on the element.

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/web/src/params/registry.ts freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx
git commit -m "feat(nle): six-way text align control for vertical writing"
```

---

### Task 5: NLE compositor vertical rendering (plain text)

**Files:**
- Modify: `freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts` (UIText/Troika apply ~3590+)
- Possibly: scene-builder / measure path used for default text bounds

- [ ] **Step 1: Wire layout into Troika feed**

When `isVerticalTextAlign(props.textAlign)`:

1. Call `layoutVerticalText` with `fontSize`, `letterSpacing`, column gap derived from `lineHeight * fontSize` (or existing lineHeight param), `maxColumnHeight` from clip max height / canvas heuristic used today for wrapping.
2. For each column, create or update a Troika text: `text = column.chars.join("\n")`, `textAlign = "center"`, position at column `x`, top at first glyph.
3. Hide/disable the single horizontal Troika string for that element while vertical.

When horizontal, keep existing path.

- [ ] **Step 2: Verify preview**

In NLE, set align to `vertical-right`, type「默认文本」, confirm column top→bottom and block sits per suffix.

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/services/renderer/compositor/three-compositor.ts
git commit -m "feat(nle): render vertical text via column Troika layout"
```

---

### Task 6: Asset editor six-way align + UIText vertical

**Files:**
- Modify: `three.js/editor/js/Sidebar.Object.UI.js` (align row ~394–408)
- Modify: `three.js/editor/js/ui/UIText.js` (~600–610 and sync paths)

- [ ] **Step 1: Sidebar align control**

Replace horizontal-only `alignSelect` options with six values (labels: 左/中/右/竖左/竖中/竖右). Keep `vAlignSelect` (top/middle/bottom) as anchor only.

- [ ] **Step 2: UIText sync**

In `UIText.js`, when `ui.align` is vertical-*:

- Run the same column strategy as NLE (prefer importing/shared logic if editor can load web package; otherwise duplicate minimal column join `\n` path in editor matching `layoutVerticalText` rules).
- Prefer extracting a tiny shared util under `freefilmcut/apps/web/src/text/` and importing from editor only if the editor already depends on that path; **do not** invent a fragile cross-package import—if blocked, duplicate the pure function into `three.js/editor/js/ui/vertical-layout.js` and add a comment pointing at the web source of truth.

- [ ] **Step 3: Manual editor check**

Set vertical align, confirm preview; export text-template / vfxpack and confirm `align` persisted as `vertical-*`.

- [ ] **Step 4: Commit**

```bash
git add three.js/editor/js/Sidebar.Object.UI.js three.js/editor/js/ui/UIText.js
git commit -m "feat(editor): six-way align and vertical UIText layout"
```

---

### Task 7: Art-text expose align; template browser does not

**Files:**
- Modify: `freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx` (art-text / flower vs templates tabs)
- Grep for other Align UIs on flower/art-text panels

- [ ] **Step 1: Ensure art-text instance properties show six AlignButtons** (same control as plain text).

- [ ] **Step 2: Ensure Templates tab / apply chrome does not add a vertical toggle** — only pack-authored align applies. No new control in template grid.

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx
git commit -m "feat(nle): expose vertical align on art-text, not template browser"
```

---

### Task 8: Multi-slot apply/export + NLE editors

**Files:**
- Modify: `freefilmcut/apps/web/src/vfxpack/apply-text-template.ts`
- Modify: `three.js/editor/js/TextTemplatePackExporter.js` (and synthesize in apply-text-template if needed)
- Modify: `freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx`
- Modify: timeline element type / defaults if `textSlots` lives on element root (prefer `params.textSlots` or element field consistently — **choose element-level `textSlots` beside `content` for templates**, keep `params.content` synced to primary slot for backward compat)

- [ ] **Step 1: Unit-test apply upgrade path** (extend text-slots tests or add apply test):

```ts
// In text-slots or a thin apply helper test:
// buildTextTemplateApply-like mapping: pack text + extra UITexts → textSlots
```

Implement helper:

```ts
export function slotsFromTemplateTexts(
  texts: Array<{ id: string; content: string; textAlign?: TextAlign }>,
): TextSlot[] {
  return texts.map((t, i) => ({
    id: t.id || `slot${i}`,
    label: `第 ${i + 1} 段文本`,
    content: t.content,
    textAlign: t.textAlign,
  }));
}
```

- [ ] **Step 2: Exporter**

When exporting text-template, collect **all** UIText nodes (not only first). Write `textSlots` array into `text-template.json` / payload; keep `text.content` = slot0 for old NLE.

- [ ] **Step 3: Apply**

`buildTextTemplateApply` returns `textSlots` + still sets `content` to primary. Timeline update stores both.

- [ ] **Step 4: Properties UI**

If `isTextTemplateClip` and `normalizeTextSlots(...).length > 1`, render one textarea per slot labeled `slot.label ?? \`第 ${i+1} 段文本\``. On change, `updateTextSlotContent` + sync `params.content` to primary.

- [ ] **Step 5: Manual**

Export a 2-UIText template from editor → NLE shows two fields → edit second only changes second string on canvas.

- [ ] **Step 6: Commit**

```bash
git add freefilmcut/apps/web/src/vfxpack/apply-text-template.ts freefilmcut/apps/web/src/text/text-slots.ts freefilmcut/apps/web/src/components/editor/panels/properties/text-properties-view.tsx three.js/editor/js/TextTemplatePackExporter.js
git commit -m "feat(text-template): multi-slot content edit and pack export"
```

---

### Task 9: Textanim glyph centers on vertical layout

**Files:**
- Modify: `freefilmcut/apps/web/src/vfxpack/textanim/clip-char-sync.ts`
- Possibly: `freefilmcut/apps/web/src/vfxpack/textanim/TextAnimEngine.js` / editor `TextAnimRuntime.js` if caret source is duplicated

- [ ] **Step 1: Identify caret source**

When building char clones, today midpoints come from full-string Troika layout. For vertical, build caret list from `layoutVerticalText(...).glyphs` (`x`,`y` centers) in document order (column0 top→bottom, then column1, …).

- [ ] **Step 2: Implement**

If parent UI align is vertical-*, pass glyph centers into sync instead of horizontal caret positions. Keep `letterSpacing = 0` on single-char clones (existing rule).

- [ ] **Step 3: Manual**

Apply an in-anim on vertical plain text / template; glyphs should fan from vertical positions, not a horizontal line.

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/web/src/vfxpack/textanim/clip-char-sync.ts
git commit -m "feat(textanim): drive glyph sync from vertical layout centers"
```

---

### Task 10: Regression sweep + docs touch

**Files:**
- Possibly update `README` only if user-facing feature blurb needed (optional; skip unless requested)
- Run focused tests

- [ ] **Step 1: Run unit tests**

```bash
cd freefilmcut/apps/web && bun test src/text/__tests__/align.test.ts src/text/__tests__/vertical-layout.test.ts src/text/__tests__/text-slots.test.ts
```

Expected: all pass.

- [ ] **Step 2: Smoke checklist**

1. Plain text horizontal still OK  
2. Plain text vertical six icons  
3. Editor vertical → pack → NLE vertical  
4. Template browser has no vertical control  
5. Two-slot template edit isolation  
6. Textanim on vertical  

- [ ] **Step 3: Commit any fixes**

```bash
git commit -m "fix(text): vertical / multi-slot regression fixes"
```

---

## Spec coverage check

| Spec requirement | Task |
|------------------|------|
| Six-way `TextAlign` + parse/fallback | Task 1, 4 |
| CJK vertical layout + spacing map | Task 2, 5, 6 |
| NLE plain text + art-text expose | Task 4, 5, 7 |
| Template browser no vertical UI | Task 7 |
| Asset editor support + pack RT | Task 6, 8 |
| Multi-slot templates | Task 3, 8 |
| Textanim on vertical glyphs | Task 9 |
| Legacy content / align compat | Task 1, 3, 8 |
| Tests | Tasks 1–3, 10 |

## Self-review notes

- No TBD placeholders in task steps.
- `TextAlign` / `TextSlot` / `layoutVerticalText` names are consistent across tasks.
- Editor may duplicate `vertical-layout` if cross-import is impossible — called out explicitly in Task 6.

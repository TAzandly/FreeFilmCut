# Vertical text, multi-slot templates, and text anim

**Date:** 2026-12-04  
**Status:** Approved for planning  
**Scope:** FreeFilmCut NLE + asset editor (Three.js UIText / text-template packs)

## Goal

Match CapCut/Jianying-style **vertical CJK text** (top→bottom within a column, columns right→left) via a **six-way align control**, support **multiple editable text slots** on text templates, and keep **existing text in/out/loop animations** working on vertical glyph layouts.

## Decisions (locked)

| Topic | Choice |
|--------|--------|
| Vertical flow | True CJK vertical (上→下, 列右→左), not rotate-90° fake |
| UI | Six align icons in one row (3 horizontal + 3 vertical), CapCut-like |
| Data | Extend `textAlign` with `vertical-left \| vertical-center \| vertical-right` |
| NLE expose | Plain text + art-text instances show six-way align |
| Templates library | Do **not** expose vertical controls; authored vertical comes from asset editor |
| Asset editor | Must support vertical authoring and pack round-trip |
| Multi-slot templates | In scope this project (CapCut「第 N 段文本」) |
| Text anim | Existing packs work on vertical glyph positions; no new vertical-only presets |

## Non-goals

- Dedicated vertical animation preset library
- Exhaustive CJK vertical punctuation variant tables (use reasonable defaults)
- Changing template-browser UI to edit writing mode

## Data model

### Align

```ts
type TextAlign =
  | "left"
  | "center"
  | "right"
  | "vertical-left"
  | "vertical-center"
  | "vertical-right";
```

- `vertical-*` implies writing mode vertical.
- Suffix is **horizontal placement of the whole vertical block** inside the bounds (left / center / right).
- Spacing map when vertical:
  - `letterSpacing` → inter-character gap along the column (vertical)
  - line spacing / `lineHeight` → inter-column gap (horizontal)

Legacy projects with only `left|center|right` stay horizontal unchanged.

### Text slots (templates)

Replace single `content` with an ordered list:

```ts
type TextSlot = {
  id: string;
  /** Optional UI label; default 「第 N 段文本」 */
  label?: string;
  content: string;
  /** Per-slot align including vertical-* when authored */
  textAlign?: TextAlign;
  // Slot may also carry font/color overrides already present per UIText; keep existing fields as today where they live per node
};
```

Persistence sketch:

- Timeline / apply payload: `textSlots: TextSlot[]`
- Pack `text-template.json` / scene synthesis: one slot per UIText (or equivalent editable text node)
- Compatibility: missing `textSlots` + present `content` → `[{ id: "slot0", content }]`

Art-text / flower packs that are not multi-UIText templates remain single-slot conceptually.

### Asset editor / pack fields

- UIText `ui.align` accepts the six values (same semantics as NLE `textAlign`).
- Existing block `verticalAlign` (`top|middle|bottom`) stays **anchor** only; do not overload it as writing-mode.
- Exporters (`TextTemplatePackExporter`, VfxPack UI text path) write align + all text nodes into slots.
- NLE reads pack align/slots and renders accordingly.

## UI

### NLE properties

- **Plain text** and **art-text instances**: Align row = six icon buttons; writing updates `params.textAlign` (or per-slot align for multi-slot templates).
- **Text template applied clip**: Show 「第 1 段文本」「第 2 段…」 editors; editing one slot updates only that slot’s content (and optional per-slot style if already modeled).
- **Template asset browser / apply chrome**: No vertical toggle; vertical appearance is whatever the pack authored.

### Asset editor

- Replace or extend the current horizontal-only align `<select>` with six-way control matching CapCut semantics.
- Multi-UIText scenes export as multi-slot text templates.
- Preview in editor uses the same layout rules as NLE.

## Layout and rendering

### Shared layout

Introduce a shared pure layout step (usable from NLE measure/compositor and editor UIText):

1. If align is horizontal → existing Troika / measure path.
2. If vertical → split into columns (height/max constraints as today where applicable), place characters top→bottom, columns right→left, apply spacing map, compute bounds and per-glyph centers.

Do **not** fake vertical by rotating a horizontal block 90°.

### Compositor / preview / export

- Preview and export must share layout results so vertical does not diverge.
- Troika (or current text mesh stack) still rasterizes glyphs; vertical feeding uses column/glyph placement from the layout step (multiple meshes or equivalent), not CSS `writing-mode` alone in WebGL.

### Multi-slot compose

- Each slot layouts independently (own content + align).
- Scene graph / stickers / FX continue to attach as today; only editable strings are multi-slot.

## Text animation

- Keep existing in/out/loop textanim packs and glyph clone sync.
- Vertical mode: caret / glyph midpoints come from **vertical layout** (same contract as `clip-char-sync` / TextAnimEngine expectations: positions for each character).
- No pack format change required for “vertical anim”; layout feeds positions.
- Multi-slot: anim targets glyphs of the relevant text node/slot (same as multi-UIText would imply).

## Compatibility

| Input | Behavior |
|--------|----------|
| Old `textAlign` ∈ left/center/right | Horizontal, unchanged |
| Unknown align string | Fall back to `center` |
| Old single `content` | One slot |
| Pack with multiple UITexts | Multiple slots on apply |
| Template library UI | Still no vertical control |

## Testing

- Unit: vertical column split, RTL column order, spacing map, six-way align parse/serialize.
- Unit: `content` → `textSlots` upgrade; editing slot 2 does not clobber slot 1.
- Integration: NLE six icons → preview vertical; export frame matches.
- Integration: asset editor set vertical → export pack → NLE shows vertical.
- Integration: textanim in/out on vertical string (glyph order/centers sane).
- Integration: multi-slot template property editors bound correctly.

## Milestones

1. Data model + pure vertical layout + tests  
2. NLE plain text six-way align + preview/export  
3. Asset editor six-way align + pack round-trip  
4. Art-text instance expose align; template browser does not  
5. Multi-slot `textSlots` export / NLE editors / legacy upgrade  
6. Textanim glyph sync on vertical layout  

## Open implementation notes (not open product questions)

- Exact Troika feeding strategy (one mesh per column vs per glyph) is an implementation detail inside milestone 1–2; product behavior is fixed above.
- Per-slot style beyond content/align follows whatever multi-UIText already stores in packs; do not invent a parallel style system unless required for parity.

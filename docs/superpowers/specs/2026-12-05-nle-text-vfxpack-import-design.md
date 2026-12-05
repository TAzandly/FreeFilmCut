# NLE Text: Import VfxPack + Effects virtual grid

**Date:** 2026-12-05  
**Status:** Implemented (pending manual QA)  
**Scope:** FreeFilmCut NLE Assets → Text → Effects (艺术字) + Text templates

## Goal

Add **Import VfxPack** on both **Effects** and **Text templates**, so users can load matching `.vfxpack` files. Imported art-text packs appear **immediately in the same Effects grid** as built-in `/flower` styles. Effects grid must scale to **thousands** of items via the same virtual list used by templates.

## Decisions (locked)

| Topic | Choice |
|--------|--------|
| Approach | **A** — Import into existing pipelines; do not migrate Effects fully onto pack catalog as sole source |
| Effects pack type | `art-text` (editor art-text export) |
| Templates pack type | `text-template` |
| Grid after import | Same Effects grid, side-by-side with `/flower` presets (dedupe by id; newer import wins) |
| Effects scale | Convert Effects UI to **virtual grid** in this project (user chose option 2) |
| Persist | Reuse `importVfxPackFiles` + OPFS/IndexedDB user packs (survive refresh) |
| Apply path | Imported art-text must resolve through `getFlowerPackPreset` / `applyFlowerPresetToTextElement` |

## Non-goals

- Rewriting Effects to use only `useResourceCatalog` as the sole data source (approach B/C)
- Changing editor export formats
- Face-FX or unrelated pack types in these tabs
- Server-side search / remote catalog CDN

## Current state

| Panel | Data | Grid | Import |
|--------|------|------|--------|
| Effects | `loadFlowerPackCatalog()` (`/flower/index.json` + builtins), one-shot cache | Plain CSS `map` of **all** cells | None |
| Text templates | `useResourceCatalog({ types: "text-template" })` | `VirtualResourceGrid` + page size ~60 | None |

Stickers / Effects (VFX) / Transitions already use `Import VfxPack` + `importVfxPackFiles`.

## Design

### 1. Shared import control

Reuse `VfxPackImportButton` / `importVfxPackFiles`:

- Effects header: `expectTypes={["art-text"]}`
- Text templates header: `expectTypes={["text-template"]}`

Same UX as Stickers: secondary button + CloudUpload icon, multi-file `.vfxpack`/`.zip`, toast on success/replace/type mismatch.

### 2. Text templates tab

- Add Import button beside the “Text templates (N)” header.
- After import, existing `usePackCatalogStore.entries` subscription already reloads the catalog page → grid updates; no flower-cache work.
- Empty state copy: mention Import as well as `public/vfxpacks/text-templates/`.

### 3. Effects tab — import → flower preset merge

After a successful `art-text` import (and on session hydrate of persisted user `art-text` packs):

1. Pack is already in `usePackRegistry` + user catalog (existing import path).
2. Extract flower style / cover / mediaPlayers from the loaded pack (reuse logic already used when loading `/flower/*.vfxpack`, e.g. scene UIText `flowerStyle` + registered objectUrls).
3. Build a `LoadedFlowerPackPreset` and **upsert into the in-memory flower catalog cache** (`_cache`): same id replaces; otherwise append.
4. Notify Effects UI to re-read the preset list (event, store bump, or invalidate+reload that **re-merges** user art-text after public index load — must not drop user rows).

`invalidateFlowerPackCatalog()` today wipes `_cache` and would lose imports unless merge-from-user runs again after reload. Spec: any public reload path must re-apply user `art-text` presets from registry/catalog.

Drag / add-to-timeline keep using `flowerPresetId` → `applyFlowerPresetToTextElement` (must find imported ids via `getFlowerPackPreset`).

### 4. Effects tab — virtual grid

Replace the full `presets.map` grid with a virtualized list:

- Prefer **generalizing** `VirtualResourceGrid` to a generic item type `{ id: string; updatedAt?: number }` (or a thin adapter), so Effects can pass flower presets without forcing `PackCatalogEntry`.
- Alternatively: map each `LoadedFlowerPackPreset` to a display row + keep apply id on `dragData.flowerPresetId`.

**Paging:** For Effects, primary win is **windowing** (only paint visible rows). Client-side page/slice of the merged in-memory list is optional; if the merged list is already in RAM, virtual scroll alone is enough for UI. Do not fetch all `/flower` packs into DOM nodes.

**Layout:** Keep card + label thumbnails (cover / hover preview), same drag payload as today.

**Header:** `Effects (N)` count = merged list length; Import on the right (match Stickers section).

### 5. Startup / refresh

On app catalog hydrate, for each persisted user pack with type `art-text`, ensure flower cache includes a preset (lazy on first Effects tab open is OK if merge completes before first paint of the grid).

Text templates need no extra hydrate beyond existing user-pack catalog restore.

## UI sketch

```
Text → Effects
  [Effects (N)]              [Import VfxPack]
  ┌──── virtual grid ────┐
  │ flower… | imported…  │
  └──────────────────────┘

Text → Text templates
  [Text templates (N)]       [Import VfxPack]
  ┌──── VirtualResourceGrid (existing) ────┐
```

## Risks / edge cases

- **Wrong type imported** in Effects tab: still register (current import behavior) + toast that type belongs elsewhere; do **not** merge non-`art-text` into flower cache.
- **Missing flowerStyle** in pack: toast failure; do not add empty card.
- **Id collision** with `/flower` preset: import replaces flower-cache entry (same as catalog replace-by-id).
- **Blob URL lifetime:** user packs keep objectUrls via registry; flower preset cover should use catalog poster/hover or pack objectUrls, not one-shot blobs that die on revoke.

## Acceptance

1. Effects and Text templates each show Import VfxPack.
2. Importing an `art-text` pack adds/updates a card in the Effects grid without leaving the tab.
3. Drag/add that card applies the style like built-in flower effects.
4. Importing a `text-template` pack appears in Text templates grid and can be added to the timeline.
5. Effects grid with a large list (hundreds+) does not mount one DOM node per item (virtual rows).
6. After refresh, previously imported art-text / text-template packs still appear.

## Out of scope follow-ups

- Remote / marketplace catalog
- Search/filter bars on Effects (can add later on top of virtual grid)

# NLE Text VfxPack Import + Effects Virtual Grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Import VfxPack on NLE Text → Effects (`art-text`) and Text templates (`text-template`), merge imported art-text into the flower Effects grid immediately, and virtualize that grid so thousands of cards stay smooth.

**Architecture:** Keep approach A: public `/flower` catalog stays the base list; successful `art-text` imports (and hydrated user packs) upsert into the in-memory flower `_cache` so `getFlowerPackPreset` / apply still work. Text templates only need an Import button on the existing catalog + `VirtualResourceGrid`. Generalize `VirtualResourceGrid` to any `{ id; updatedAt? }` item so Effects can pass flower presets.

**Tech Stack:** React, Zustand catalog store, `importVfxPackFiles` / OPFS user packs, `flower-pack-catalog.ts`, `react-window` virtual grid, Bun tests.

**Spec:** `docs/superpowers/specs/2026-12-05-nle-text-vfxpack-import-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| `freefilmcut/apps/web/src/vfxpack/flower-pack-catalog.ts` | `presetFromLoadedArtTextPack`, `upsertFlowerPackPreset`, `mergeUserArtTextIntoFlowerCatalog`, catalog epoch / subscribe, re-merge after invalidate+reload |
| `freefilmcut/apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts` | Unit tests for upsert / dedupe / getFlowerPackPreset |
| `freefilmcut/apps/web/src/vfxpack/import-vfxpack-files.ts` | After register, if `art-text`, upsert flower preset + bump epoch |
| `freefilmcut/apps/web/src/vfxpack/components/vfxpack-import-button.tsx` | Optional `onImported` callback |
| `freefilmcut/apps/web/src/vfxpack/index.ts` | Export new flower helpers |
| `freefilmcut/apps/web/src/components/editor/panels/assets/virtual-resource-grid.tsx` | Generic `VirtualGridItem` |
| `freefilmcut/apps/web/src/text/components/assets-view.tsx` | Effects Import + virtual grid; Templates Import + empty copy |

---

### Task 1: Flower cache upsert + epoch (TDD)

**Files:**
- Create: `freefilmcut/apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/flower-pack-catalog.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/index.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, beforeEach } from "bun:test";
import {
	invalidateFlowerPackCatalog,
	upsertFlowerPackPreset,
	getFlowerPackPreset,
	getFlowerPackPresetsSnapshot,
	subscribeFlowerPackCatalog,
	getFlowerPackCatalogEpoch,
} from "@/vfxpack/flower-pack-catalog";
import { createDefaultFlowerStyle } from "@/vfxpack/flower-style";

function fakePreset(id: string, name = id) {
	return {
		id,
		name,
		cover: "",
		preview: null,
		dir: id,
		vfxpack: null,
		designFontSize: 48,
		designCanvasHeight: 1080,
		create: () => createDefaultFlowerStyle(),
		mediaPlayers: null,
	};
}

describe("flower user merge", () => {
	beforeEach(() => {
		invalidateFlowerPackCatalog();
		// Seed cache without network: upsert into empty then treat as base
		upsertFlowerPackPreset(fakePreset("builtin-a"));
	});

	it("upserts by id and replaces existing", () => {
		upsertFlowerPackPreset(fakePreset("user-1", "One"));
		expect(getFlowerPackPreset("user-1")?.name).toBe("One");
		upsertFlowerPackPreset(fakePreset("user-1", "One-b"));
		expect(getFlowerPackPreset("user-1")?.name).toBe("One-b");
		const list = getFlowerPackPresetsSnapshot();
		expect(list.filter((p) => p.id === "user-1")).toHaveLength(1);
	});

	it("bumps epoch and notifies subscribers", () => {
		const e0 = getFlowerPackCatalogEpoch();
		let hits = 0;
		const unsub = subscribeFlowerPackCatalog(() => {
			hits++;
		});
		upsertFlowerPackPreset(fakePreset("user-2"));
		expect(getFlowerPackCatalogEpoch()).toBeGreaterThan(e0);
		expect(hits).toBeGreaterThan(0);
		unsub();
	});
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd freefilmcut && bun test apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts`

Expected: FAIL (exports / functions missing)

- [ ] **Step 3: Implement cache upsert + subscribe**

In `flower-pack-catalog.ts` (near `_cache` / `invalidateFlowerPackCatalog`):

```ts
let _epoch = 0;
const _subs = new Set<() => void>();

export function getFlowerPackCatalogEpoch(): number {
	return _epoch;
}

export function subscribeFlowerPackCatalog(cb: () => void): () => void {
	_subs.add(cb);
	return () => {
		_subs.delete(cb);
	};
}

function bumpFlowerCatalog() {
	_epoch++;
	for (const cb of _subs) {
		try {
			cb();
		} catch {
			/* ignore */
		}
	}
}

/** Ensure `_cache` is an array (may be empty before public load). */
function ensureCacheArray(): LoadedFlowerPackPreset[] {
	if (!_cache) _cache = [];
	return _cache;
}

/** Insert or replace by id. Does not revoke prior cover blobs (covers are short-lived UI). */
export function upsertFlowerPackPreset(preset: LoadedFlowerPackPreset): void {
	if (!preset?.id) return;
	const list = ensureCacheArray();
	const i = list.findIndex((p) => p.id === preset.id);
	if (i >= 0) list[i] = preset;
	else list.push(preset);
	bumpFlowerCatalog();
}
```

Update `invalidateFlowerPackCatalog` to also `bumpFlowerCatalog()` after clearing.

Update `getFlowerPackPreset` / `getFlowerPackPresetsSnapshot` to keep working when `_cache` was seeded only via upsert (already do).

Export new symbols from `vfxpack/index.ts`.

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd freefilmcut && bun test apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts`

- [ ] **Step 5: Commit** (only if user asked to commit)

```bash
git add freefilmcut/apps/web/src/vfxpack/flower-pack-catalog.ts \
  freefilmcut/apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts \
  freefilmcut/apps/web/src/vfxpack/index.ts
git commit -m "feat(vfxpack): upsert user art-text presets into flower catalog cache"
```

---

### Task 2: Build preset from LoadedVfxPack

**Files:**
- Modify: `freefilmcut/apps/web/src/vfxpack/flower-pack-catalog.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/index.ts`

- [ ] **Step 1: Extend test with a minimal LoadedVfxPack fixture**

Build a tiny in-memory pack: `type: "art-text"`, `scene` with one UIText `userData.fccUI.flowerStyle` (use `createDefaultFlowerStyle()`), `manifest.id` / `displayName`, empty `files` / `objectUrls`.

```ts
it("presetFromLoadedArtTextPack reads flowerStyle from scene", () => {
	const style = createDefaultFlowerStyle();
	const pack = {
		id: "pack-x",
		displayName: "Pack X",
		type: "art-text",
		scope: "stack",
		manifest: { schema: "x", id: "pack-x", version: "1", displayName: "Pack X", type: "art-text" },
		scene: {
			nodes: [
				{
					type: "Group",
					userData: {
						fccUI: {
							kind: "text",
							flowerStyle: style,
							flowerBaseFontSize: 64,
						},
					},
					children: [],
				},
			],
		},
		files: new Map(),
		objectUrls: new Map(),
	} as unknown as import("@/vfxpack/types").LoadedVfxPack;

	const preset = presetFromLoadedArtTextPack(pack);
	expect(preset?.id).toBe("pack-x");
	expect(preset?.name).toBe("Pack X");
	expect(preset?.designFontSize).toBe(64);
	expect(typeof preset?.create).toBe("function");
});
```

Adjust the fixture `scene` shape to whatever `findFlowerUiHits` already walks (same as extract path — inspect `findFlowerUiHits` and mirror a minimal tree).

- [ ] **Step 2: Run — expect FAIL** (`presetFromLoadedArtTextPack` missing)

- [ ] **Step 3: Implement `presetFromLoadedArtTextPack`**

Prefer extracting shared helpers from `extractFlowerStyleFromVfxpackBytes` rather than duplicating:

```ts
export function presetFromLoadedArtTextPack(
	pack: LoadedVfxPack,
	opts?: { coverUrl?: string | null; previewUrl?: string | null },
): LoadedFlowerPackPreset | null {
	const type = String(pack.type || "").toLowerCase();
	if (type && type !== "art-text" && type !== "flower") return null;
	const scene = pack.scene;
	if (!scene) return null;
	const hits: Record<string, unknown>[] = [];
	findFlowerUiHits(scene, hits);
	if (!hits.length) return null;
	const ui = hits[0]!;
	const rawStyle = ui.flowerStyle;
	if (!rawStyle || typeof rawStyle !== "object") return null;
	const designFontSize =
		Number(ui.flowerBaseFontSize) > 0
			? Number(ui.flowerBaseFontSize)
			: Number(ui.fontSize) > 0
				? Number(ui.fontSize)
				: 48;
	const resH = Number(
		(scene as { resolution?: { height?: number } }).resolution?.height,
	);
	const designCanvasHeight = resH > 0 ? resH : 0;
	// Keep textures pack-relative (pack already registered with objectUrls).
	const style = remapFlowerStyleTexturePathsForOpenCut(
		normalizeFlowerStyle(rawStyle),
	);
	const id = String(pack.id || "").trim();
	if (!id) return null;
	const media = collectFlowerMediaFromScene(scene, pack.files);
	return {
		id,
		name: String(pack.displayName || id).trim(),
		cover: opts?.coverUrl || "",
		preview: opts?.previewUrl ?? null,
		dir: id,
		vfxpack: pack.sourceFileName || null,
		designFontSize,
		designCanvasHeight,
		create: makeCreateFromStyle(style, designFontSize),
		mediaPlayers: media.mediaPlayers?.length ? media.mediaPlayers : null,
	};
}
```

Also export:

```ts
export async function mergeUserArtTextIntoFlowerCatalog(): Promise<void> {
	await loadFlowerPackCatalog(); // ensure public base exists
	const { ensureHydratedPack } = await import("@/vfxpack/pack-hydrate");
	const entries = usePackCatalogStore
		.getState()
		.entries.filter((e) => {
			const t = String(e.type || "").toLowerCase();
			return t === "art-text" || t === "flower";
		});
	for (const entry of entries) {
		const pack = await ensureHydratedPack(entry.id);
		if (!pack) continue;
		const preset = presetFromLoadedArtTextPack(pack, {
			coverUrl: entry.posterUrl,
			previewUrl: entry.hoverUrl,
		});
		if (preset) upsertFlowerPackPreset(preset);
	}
}
```

Avoid circular import: if `pack-hydrate` imports flower catalog, use `lookupPack` / registry only for already-hydrated packs and document that Effects tab calls `mergeUserArtTextIntoFlowerCatalog` after catalog ready. Prefer:

```ts
import { usePackRegistry } from "@/vfxpack/pack-registry";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";

export async function mergeUserArtTextIntoFlowerCatalog(): Promise<void> {
	await loadFlowerPackCatalog();
	const entries = usePackCatalogStore.getState().entries.filter(
		(e) => normalizeVfxPackType(e.type) === "art-text",
	);
	for (const entry of entries) {
		let pack = usePackRegistry.getState().getPack(entry.id);
		if (!pack) {
			// Dynamic import to break cycles
			const { ensureHydratedPack } = await import("@/vfxpack/pack-hydrate");
			pack = (await ensureHydratedPack(entry.id)) || undefined;
		}
		if (!pack) continue;
		const preset = presetFromLoadedArtTextPack(pack, {
			coverUrl: entry.posterUrl,
			previewUrl: entry.hoverUrl,
		});
		if (preset) upsertFlowerPackPreset(preset);
	}
}
```

Patch `loadFlowerPackCatalog` completion path: after setting `_cache` from public index, call `void mergeUserArtTextIntoFlowerCatalog()` **only for the registry packs already loaded** OR have Effects tab always call merge on mount — prefer **Effects mount + import path** to avoid recursive `loadFlowerPackCatalog` → merge → load. Implement merge as:

```ts
export async function mergeUserArtTextIntoFlowerCatalog(): Promise<void> {
	if (!_cache) await loadFlowerPackCatalog();
	// ... hydrate + upsert without calling load again if _cache set
}
```

Inside merge, use `if (!_cache) await loadFlowerPackCatalog();` once; do not call merge from inside `loadFlowerPackCatalog`.

- [ ] **Step 4: Run tests — PASS**

- [ ] **Step 5: Commit** (if requested)

```bash
git commit -m "feat(vfxpack): build flower presets from loaded art-text packs"
```

---

### Task 3: Wire import → flower upsert

**Files:**
- Modify: `freefilmcut/apps/web/src/vfxpack/import-vfxpack-files.ts`
- Modify: `freefilmcut/apps/web/src/vfxpack/components/vfxpack-import-button.tsx`

- [ ] **Step 1: After successful register in `importVfxPackFiles`**

```ts
import {
	presetFromLoadedArtTextPack,
	upsertFlowerPackPreset,
} from "@/vfxpack/flower-pack-catalog";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";

// after registerPack(pack) + noteHydratedPack:
if (normalizeVfxPackType(pack.type) === "art-text") {
	const entry = usePackCatalogStore.getState().getEntry(pack.id);
	const preset = presetFromLoadedArtTextPack(pack, {
		coverUrl: entry?.posterUrl ?? null,
		previewUrl: entry?.hoverUrl ?? null,
	});
	if (preset) upsertFlowerPackPreset(preset);
	else
		toast.message(`Imported ${pack.displayName}`, {
			description: "No flowerStyle found — not shown under Text → Effects",
		});
}
```

Keep existing success toast; only add the failure-to-merge message when preset is null (or fold into description).

- [ ] **Step 2: Optional `onImported` on button**

```tsx
export function VfxPackImportButton({
	expectTypes,
	label = "Import VfxPack",
	size = "sm",
	onImported,
}: {
	expectTypes?: PrimaryVfxPackType[] | null;
	label?: string;
	size?: "sm" | "default";
	onImported?: (packs: LoadedVfxPack[]) => void;
}) {
	const { openFilePicker, fileInputProps } = useFileUpload({
		accept: ".vfxpack,application/zip",
		multiple: true,
		onFilesSelected: (files) => {
			void importVfxPackFiles({ files, expectTypes }).then((packs) => {
				if (packs.length) onImported?.(packs);
			});
		},
	});
	// ...
}
```

- [ ] **Step 3: Manual sanity** — import is covered by unit tests above; no new test required if upsert is tested. Optionally assert import file calls upsert via a thin exported helper `applyImportedArtTextToFlowerCatalog(pack)` used by import — extract that one-liner for testability.

- [ ] **Step 4: Commit** (if requested)

---

### Task 4: Generic VirtualResourceGrid

**Files:**
- Modify: `freefilmcut/apps/web/src/components/editor/panels/assets/virtual-resource-grid.tsx`
- Grep call sites: keep `PackCatalogEntry` compatible (`id` + `updatedAt`)

- [ ] **Step 1: Change types**

```tsx
export type VirtualGridItem = {
	id: string;
	updatedAt?: number;
};

export function VirtualResourceGrid<T extends VirtualGridItem>({
	items,
	renderItem,
	// ...
}: {
	items: T[];
	renderItem: (entry: T) => ReactNode;
	hasMore?: boolean;
	onLoadMore?: () => void;
	minCellWidth?: number;
	gap?: number;
	rowExtra?: number;
	className?: string;
	empty?: ReactNode;
}) {
	// same implementation; GridRowProps.items: T[]
}
```

Update `GridRow` key to `` `${entry.id}:${entry.updatedAt || 0}` `` (already).

- [ ] **Step 2: Typecheck / existing catalog panels still compile**

Run: `cd freefilmcut/apps/web && bunx tsc --noEmit -p tsconfig.json 2>&1 | head -40`  
(or project’s usual check). Fix any breakage.

- [ ] **Step 3: Commit** (if requested)

```bash
git commit -m "refactor(assets): generic VirtualResourceGrid item type"
```

---

### Task 5: Effects tab — Import + virtual grid + merge on mount

**Files:**
- Modify: `freefilmcut/apps/web/src/text/components/assets-view.tsx`

- [ ] **Step 1: Rewrite `FlowerLibraryTab`**

```tsx
import { useSyncExternalStore, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { VfxPackImportButton } from "@/vfxpack/components/vfxpack-import-button";
import {
	VirtualResourceGrid,
} from "@/components/editor/panels/assets/virtual-resource-grid";
import {
	loadFlowerPackCatalog,
	mergeUserArtTextIntoFlowerCatalog,
	subscribeFlowerPackCatalog,
	getFlowerPackCatalogEpoch,
	getFlowerPackPresetsSnapshot,
	type LoadedFlowerPackPreset,
} from "@/vfxpack/flower-pack-catalog";

function useFlowerPresets(): LoadedFlowerPackPreset[] {
	const epoch = useSyncExternalStore(
		subscribeFlowerPackCatalog,
		getFlowerPackCatalogEpoch,
		() => 0,
	);
	const [loading, setLoading] = useState(true);
	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void (async () => {
			await loadFlowerPackCatalog();
			await mergeUserArtTextIntoFlowerCatalog();
			if (!cancelled) setLoading(false);
		})();
		return () => {
			cancelled = true;
		};
	}, []);
	// epoch dependency forces re-read after upsert
	void epoch;
	return loading ? [] : getFlowerPackPresetsSnapshot();
}

function FlowerLibraryTab({ onAdd }: { ... }) {
	const presets = useFlowerPresets();
	const renderItem = useCallback(
		(tpl: LoadedFlowerPackPreset) => (
			<DraggableItem
				name={tpl.name}
				preview={
					<FlowerCoverThumb
						cover={tpl.cover}
						preview={tpl.preview}
						name={tpl.name}
					/>
				}
				dragData={{
					id: `text-flower-${tpl.id}`,
					type: DEFAULTS.text.element.type,
					name: tpl.name,
					content: FLOWER_EFFECT_DEFAULT_CONTENT,
					flowerPresetId: tpl.id,
				}}
				aspectRatio={1}
				onAddToTimeline={({ currentTime }) =>
					onAdd({ currentTime, presetId: tpl.id, name: tpl.name })
				}
				shouldShowLabel={true}
				containerClassName="w-full"
				isRounded
				variant="card"
			/>
		),
		[onAdd],
	);

	return (
		<div className="flex min-h-[240px] flex-col gap-3">
			<div className="flex items-center justify-between gap-2 px-1">
				<div className="text-muted-foreground text-xs font-medium">
					Effects
					<span className="ml-1 opacity-60">({presets.length})</span>
				</div>
				<VfxPackImportButton expectTypes={["art-text"]} />
			</div>
			<div className="min-h-[200px] flex-1">
				<VirtualResourceGrid
					items={presets}
					renderItem={renderItem}
					empty={
						<p className="text-muted-foreground px-1 text-xs">
							No effects yet. Import a .vfxpack (Pack type = Art text).
						</p>
					}
				/>
			</div>
		</div>
	);
}
```

Note: `LoadedFlowerPackPreset` may lack `updatedAt` — add optional `updatedAt?: number` on upsert (Date.now()) so grid remounts covers when replaced.

- [ ] **Step 2: Manual check list** (document in PR): open Text → Effects, Import art-text, card appears, drag to timeline applies style; scroll with many items only mounts visible rows.

- [ ] **Step 3: Commit** (if requested)

---

### Task 6: Text templates Import button

**Files:**
- Modify: `freefilmcut/apps/web/src/text/components/assets-view.tsx` (`TextTemplateTab`)

- [ ] **Step 1: Header + empty copy**

```tsx
<div className="flex items-center justify-between gap-2 px-1">
	<div className="text-muted-foreground text-xs font-medium">
		Text templates
		<span className="ml-1 opacity-60">
			({items.length}{hasMore ? "+" : ""})
		</span>
	</div>
	<VfxPackImportButton expectTypes={["text-template"]} />
</div>
```

Empty state:

```tsx
<p className="text-muted-foreground text-sm">No text templates yet</p>
<p className="text-muted-foreground mt-1 text-[11px] leading-relaxed opacity-80">
	Import a .vfxpack (Pack type = Text template), or ship under
	public/vfxpacks/text-templates/ and list it in index.json.
</p>
```

Catalog `entries` already reloads `useResourceCatalog` — no flower merge.

- [ ] **Step 2: Commit** (if requested)

---

### Task 7: Spec status + verification

**Files:**
- Modify: `docs/superpowers/specs/2026-12-05-nle-text-vfxpack-import-design.md` — set Status to `Approved / implemented` when done

- [ ] **Step 1: Run unit tests**

```bash
cd freefilmcut && bun test apps/web/src/vfxpack/__tests__/flower-pack-user-merge.test.ts
```

- [ ] **Step 2: Acceptance checklist**

1. Effects + Text templates show Import VfxPack  
2. Import art-text → card in Effects grid without leaving tab  
3. Drag/add applies style  
4. Import text-template → appears in templates grid  
5. Effects uses virtual rows (DevTools: far fewer thumb nodes than N)  
6. Refresh keeps user imports  

- [ ] **Step 3: Commit** (if requested)

---

## Spec coverage

| Spec requirement | Task |
|------------------|------|
| Import on Effects (`art-text`) | 3, 5 |
| Import on Text templates | 6 |
| Same Effects grid, dedupe by id | 1, 2, 3 |
| Persist via existing import/OPFS | 3 (reuse) |
| apply via `getFlowerPackPreset` | 1, 2 |
| Virtual Effects grid | 4, 5 |
| Re-merge user art-text after load | 2, 5 |
| Wrong type / missing flowerStyle | 3 |

## Placeholder scan

No TBD steps; APIs named consistently: `upsertFlowerPackPreset`, `presetFromLoadedArtTextPack`, `mergeUserArtTextIntoFlowerCatalog`, `subscribeFlowerPackCatalog`, `getFlowerPackCatalogEpoch`.

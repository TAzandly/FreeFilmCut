import { loadVfxPackFromFile } from "@/vfxpack/load-pack";
import { revokePackObjectUrls } from "@/vfxpack/load-pack";
import { usePackRegistry } from "@/vfxpack/pack-registry";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { getCatalogSourceForEntry } from "@/vfxpack/catalog-sources";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";
import type { LoadedVfxPack } from "@/vfxpack/types";
import { bumpFlowerTextFrameEpoch } from "@/vfxpack/flower-text-epoch";

const CATALOG_ENTRY_WAIT_MS = 20_000;

/**
 * F5 race: project timeline restores before OPFS/builtin catalog rows land.
 * Wait for the row (or catalog ready with no row) instead of failing instantly.
 */
function awaitCatalogEntry(packId: string): Promise<PackCatalogEntry | undefined> {
	const immediate = usePackCatalogStore.getState().getEntry(packId);
	if (immediate) return Promise.resolve(immediate);

	return new Promise((resolve) => {
		let settled = false;
		const finish = (entry: PackCatalogEntry | undefined) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			unsub();
			resolve(entry);
		};

		const unsub = usePackCatalogStore.subscribe((state) => {
			const entry = state.entries.find((e) => e.id === packId);
			if (entry) {
				finish(entry);
				return;
			}
			if (state.ready) {
				finish(state.entries.find((e) => e.id === packId));
			}
		});

		const timer = setTimeout(() => {
			finish(usePackCatalogStore.getState().getEntry(packId));
		}, CATALOG_ENTRY_WAIT_MS);

		// Already ready with no row → resolve on next microtask (avoid sync
		// finish before caller attaches .then in edge cases).
		if (usePackCatalogStore.getState().ready) {
			queueMicrotask(() => {
				finish(usePackCatalogStore.getState().getEntry(packId));
			});
		}
	});
}

/** Max fully-hydrated packs kept when not pinned. */
export const PACK_HYDRATE_LRU_LIMIT = 24;

const lruOrder: string[] = [];
/** Merged view of frame + sticky pins (used by LRU). */
const pinnedIds = new Set<string>();
/** Frame-driven pins (compositor last-frame / overlays). Replaced each setPinnedPackIds. */
const framePinnedIds = new Set<string>();
/**
 * Sticky pins survive setPinnedPackIds clears — hydrate/build in flight so
 * long-list LRU cannot revoke blob URLs mid-load (breaks 3D Cube etc.).
 */
const stickyPinRefCount = new Map<string, number>();
const inflight = new Map<string, Promise<LoadedVfxPack | null>>();

function rebuildPinnedView() {
	pinnedIds.clear();
	for (const id of framePinnedIds) pinnedIds.add(id);
	for (const id of stickyPinRefCount.keys()) pinnedIds.add(id);
}

function touchLru(packId: string) {
	const idx = lruOrder.indexOf(packId);
	if (idx >= 0) lruOrder.splice(idx, 1);
	lruOrder.push(packId);
}

function findRegistryPack(packId: string): LoadedVfxPack | undefined {
	return usePackRegistry.getState().packs.find((p) => p.id === packId);
}

function evictIfNeeded() {
	while (lruOrder.length > PACK_HYDRATE_LRU_LIMIT) {
			const victim = lruOrder.find((id) => {
				if (pinnedIds.has(id)) return false;
				// Transitions / text-templates are rare and expensive to rebuild
				// (timeline + 3D / Troika + textures). Long sticker lists hydrate
				// many packs; keep cut + text effect packs warm.
				const entry = usePackCatalogStore.getState().getEntry(id);
				const type =
					normalizeVfxPackType(entry?.type) ||
					normalizeVfxPackType(findRegistryPack(id)?.type);
				if (
					type === "transition" ||
					type === "text-template" ||
					type === "art-text"
				) {
					return false;
				}
				return true;
			});
		if (!victim) break;
		const vi = lruOrder.indexOf(victim);
		if (vi >= 0) lruOrder.splice(vi, 1);
		const pack = findRegistryPack(victim);
		if (pack) {
			revokePackObjectUrls({ pack });
			// Soft-remove from registry without touching OPFS catalog.
			usePackRegistry.setState((state) => ({
				packs: state.packs.filter((p) => p.id !== victim),
				activeOverlayIds: state.activeOverlayIds.filter((id) => id !== victim),
			}));
		}
	}
}

/** Mark packs currently required by the timeline / compositor (not LRU-evicted). */
export function setPinnedPackIds(ids: Iterable<string>) {
	framePinnedIds.clear();
	for (const id of ids) {
		if (id) framePinnedIds.add(id);
	}
	rebuildPinnedView();
}

export function pinPackId(packId: string) {
	if (!packId) return;
	stickyPinRefCount.set(packId, (stickyPinRefCount.get(packId) || 0) + 1);
	rebuildPinnedView();
}

export function unpinPackId(packId: string) {
	const n = (stickyPinRefCount.get(packId) || 0) - 1;
	if (n <= 0) stickyPinRefCount.delete(packId);
	else stickyPinRefCount.set(packId, n);
	rebuildPinnedView();
}

/** Test/helper: true when frame or sticky pin currently protects packId. */
export function isPackHydratePinned(packId: string): boolean {
	return pinnedIds.has(packId);
}

/** Sync hit only — never loads from disk / never kicks hydrate. */
export function getHydratedPackSync(packId: string): LoadedVfxPack | undefined {
	const pack = findRegistryPack(packId);
	if (pack) touchLru(packId);
	return pack;
}

/**
 * Ensure a pack is fully loaded into the session registry.
 * Catalog miss → null. Concurrent callers share one inflight promise.
 */
export async function ensureHydratedPack(
	packId: string,
): Promise<LoadedVfxPack | null> {
	if (!packId) return null;
	const existing = findRegistryPack(packId);
	if (existing) {
		touchLru(packId);
		return existing;
	}

	const pending = inflight.get(packId);
	if (pending) return pending;

	const task = (async () => {
		pinPackId(packId);
		try {
			const entry = await awaitCatalogEntry(packId);
			if (!entry) return null;
			const source = getCatalogSourceForEntry(entry);
			if (!source) return null;
			const blob = await source.openPackBytes(entry);
			const file = new File([blob], entry.sourceFileName || `${packId}.vfxpack`, {
				type: "application/zip",
			});
			const pack = await loadVfxPackFromFile({ file });
			pack.sourceFileName = entry.sourceFileName || pack.sourceFileName;
			usePackRegistry.getState().registerPack(pack);
			touchLru(pack.id);
			evictIfNeeded();
			// Wake paused preview so cut transitions leave the texTo stand-in.
			bumpFlowerTextFrameEpoch();
			return pack;
		} catch (error) {
			console.warn("[FreeFilmCut] ensureHydratedPack failed", packId, error);
			return null;
		} finally {
			inflight.delete(packId);
			unpinPackId(packId);
		}
	})();

	inflight.set(packId, task);
	return task;
}

/**
 * Fire-and-forget hydrate for sync render paths. Returns current pack or null
 * while a background hydrate runs (registry subscribe wakes the preview).
 */
export function getPackOrRequestHydrate(packId: string): LoadedVfxPack | null {
	const hit = getHydratedPackSync(packId);
	if (hit) return hit;
	void ensureHydratedPack(packId);
	return null;
}

/** Register a just-imported / builtin-loaded pack into LRU tracking. */
export function noteHydratedPack(packId: string) {
	touchLru(packId);
	evictIfNeeded();
}

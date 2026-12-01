import type {
	CatalogListArgs,
	CatalogListResult,
	CatalogSource,
	PackCatalogEntry,
} from "@/vfxpack/catalog-types";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";
import type { PrimaryVfxPackType } from "@/vfxpack/types";
import {
	loadPersistedPackBlob,
	loadPersistedPosterBlobUrl,
} from "@/vfxpack/persisted-user-packs";

function matchesType(
	entry: PackCatalogEntry,
	type: CatalogListArgs["type"],
): boolean {
	if (!type) return true;
	const normalized = normalizeVfxPackType(entry.type);
	if (Array.isArray(type)) {
		return type.includes(normalized as PrimaryVfxPackType);
	}
	return normalized === type;
}

function matchesQuery(entry: PackCatalogEntry, query?: string): boolean {
	const q = String(query || "")
		.trim()
		.toLowerCase();
	if (!q) return true;
	return (
		entry.displayName.toLowerCase().includes(q) ||
		entry.id.toLowerCase().includes(q) ||
		entry.sourceFileName.toLowerCase().includes(q)
	);
}

function filterSortEntries(args: CatalogListArgs): PackCatalogEntry[] {
	const all = usePackCatalogStore.getState().entries;
	return all
		.filter(
			(entry) => matchesType(entry, args.type) && matchesQuery(entry, args.query),
		)
		.sort((a, b) => b.updatedAt - a.updatedAt || a.displayName.localeCompare(b.displayName));
}

/**
 * Local + builtin entries already mirrored into the catalog store.
 * `list` paginates the in-memory index (cheap at thousands of rows).
 */
export const localUserPackSource: CatalogSource = {
	id: "local",

	async list(args) {
		const filtered = filterSortEntries(args).filter(
			(e) => e.origin === "user" || e.origin === "builtin",
		);
		const limit = Math.max(1, args.limit || 60);
		const offset = Math.max(0, Number(args.cursor) || 0);
		const slice = filtered.slice(offset, offset + limit);
		const next =
			offset + limit < filtered.length ? String(offset + limit) : null;
		return { items: slice, nextCursor: next };
	},

	async ensurePoster(entry) {
		if (entry.posterUrl) return entry.posterUrl;
		if (entry.origin === "user") {
			const url = await loadPersistedPosterBlobUrl({ packId: entry.id });
			if (url) {
				usePackCatalogStore.getState().replacePosterUrl({
					packId: entry.id,
					posterUrl: url,
				});
				return url;
			}
		}
		return null;
	},

	async openPackBytes(entry) {
		if (entry.origin === "builtin") {
			const response = await fetch(entry.storageKey);
			if (!response.ok) {
				throw new Error(`builtin pack missing: ${entry.storageKey}`);
			}
			return await response.blob();
		}
		const blob = await loadPersistedPackBlob({
			storageKey: entry.storageKey,
			fileName: entry.sourceFileName,
		});
		if (!blob) {
			throw new Error(`persisted pack missing: ${entry.storageKey}`);
		}
		return blob;
	},
};

/**
 * Future marketplace catalog. Not wired to a network API yet —
 * `list` returns empty; panels already speak CatalogSource so a real
 * store only needs to implement this object and register it.
 */
export const marketplaceCatalogSource: CatalogSource = {
	id: "market",

	async list(_args: CatalogListArgs): Promise<CatalogListResult> {
		// Intentionally empty until the store API exists.
		return { items: [], nextCursor: null };
	},

	async ensurePoster(_entry) {
		return null;
	},

	async openPackBytes(entry) {
		throw new Error(
			`MarketplaceCatalogSource is a stub (pack ${entry.id}). Wire the store API before hydrate.`,
		);
	},
};

const sourcesById: Record<string, CatalogSource> = {
	local: localUserPackSource,
	market: marketplaceCatalogSource,
};

export function getCatalogSource(id: string): CatalogSource | undefined {
	return sourcesById[id];
}

export function getCatalogSourceForEntry(
	entry: PackCatalogEntry,
): CatalogSource | undefined {
	if (entry.origin === "market") return marketplaceCatalogSource;
	return localUserPackSource;
}

export function listCatalogSources(): CatalogSource[] {
	return [localUserPackSource, marketplaceCatalogSource];
}

/**
 * Aggregate local (+ future market) pages for infinite resource grids.
 */
export async function listResourceCatalog(
	args: CatalogListArgs,
): Promise<CatalogListResult> {
	// Single local source owns both user+builtin rows today; market appends later.
	const local = await localUserPackSource.list(args);
	if (local.nextCursor || local.items.length >= args.limit) {
		return local;
	}
	const market = await marketplaceCatalogSource.list({
		...args,
		limit: args.limit - local.items.length,
		cursor: null,
	});
	return {
		items: [...local.items, ...market.items],
		nextCursor: market.nextCursor,
	};
}

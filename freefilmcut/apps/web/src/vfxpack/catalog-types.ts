import type { PrimaryVfxPackType } from "@/vfxpack/types";

/** Where a catalog entry came from — marketplace plugs in as `"market"`. */
export type PackCatalogOrigin = "user" | "builtin" | "market";

/**
 * Lightweight library row. Always safe to keep thousands in RAM.
 * Does not hold zip bytes or GPU scene data.
 */
export type PackCatalogEntry = {
	id: string;
	type: string;
	displayName: string;
	sourceFileName: string;
	origin: PackCatalogOrigin;
	/** Local OPFS / IDB key, builtin URL path, or market asset id. */
	storageKey: string;
	/** Displayable poster URL (blob: or https:). May be filled async. */
	posterUrl: string | null;
	hoverUrl: string | null;
	/** Relative path inside the pack zip (for poster cache rebuild). */
	posterPath: string | null;
	hoverPath: string | null;
	/** Manifest version string when known. */
	version: string;
	updatedAt: number;
	/** sticker-anim / text-anim / clip-anim phase when known. */
	phase?: string | null;
	/** Native motion/timeline duration in seconds when known. */
	durationSec?: number | null;
};

export type CatalogListArgs = {
	type?: PrimaryVfxPackType | PrimaryVfxPackType[] | null;
	query?: string;
	cursor?: string | null;
	limit: number;
};

export type CatalogListResult = {
	items: PackCatalogEntry[];
	nextCursor: string | null;
};

/**
 * Pluggable catalog backend. Local OPFS first; MarketplaceCatalogSource later.
 */
export interface CatalogSource {
	readonly id: string;
	list(args: CatalogListArgs): Promise<CatalogListResult>;
	ensurePoster(entry: PackCatalogEntry): Promise<string | null>;
	openPackBytes(entry: PackCatalogEntry): Promise<Blob>;
}

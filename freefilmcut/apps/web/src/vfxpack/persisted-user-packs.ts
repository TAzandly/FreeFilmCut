/**
 * Persist user-imported .vfxpack files across refresh/restart.
 * Startup restores lightweight catalog rows; full packs hydrate on demand.
 */
import {
	blobUrlFromPeekBytes,
	peekVfxPackCatalog,
} from "@/vfxpack/catalog-peek";
import { markCatalogSourceDone } from "@/vfxpack/catalog-bootstrap";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { resolveVfxPackDurationSeconds } from "@/vfxpack/duration";
import type { LoadedVfxPack } from "@/vfxpack/types";
import { OPFSAdapter } from "@/services/storage/opfs-adapter";

const OPFS_DIR = "user-vfxpacks";
const OPFS_POSTER_DIR = "user-vfxpack-posters";
const INDEX_KEY = "_index.json";
const IDB_NAME = "freefilmcut-user-vfxpacks";
const IDB_STORE = "packs";
const IDB_INDEX_KEY = "__index__";

export type PersistedUserPackMeta = {
	id: string;
	fileName: string;
	storageKey: string;
	displayName: string;
	type: string;
	updatedAt: number;
	/** Manifest version when known. */
	version?: string;
	/** OPFS/IDB key for cached poster bytes. */
	posterStorageKey?: string;
	hoverStorageKey?: string;
	posterPath?: string | null;
	hoverPath?: string | null;
	/** sticker-anim / text-anim / clip-anim phase when known. */
	phase?: string | null;
	/** Native pack timeline duration in seconds when known. */
	durationSec?: number | null;
};

type PersistedIndex = {
	version: 1;
	packs: PersistedUserPackMeta[];
};

function emptyIndex(): PersistedIndex {
	return { version: 1, packs: [] };
}

function sanitizeStorageKey(fileName: string): string {
	const base = String(fileName || "pack.vfxpack").trim() || "pack.vfxpack";
	const safe = base.replace(/[^\w.\-()+@]+/g, "_");
	return safe.toLowerCase().endsWith(".vfxpack") ? safe : `${safe}.vfxpack`;
}

function posterKeyFor(packId: string, kind: "poster" | "hover"): string {
	const safe = String(packId || "pack").replace(/[^\w.\-]+/g, "_");
	return `${safe}.${kind}.bin`;
}

function useOpfs(): boolean {
	return typeof window !== "undefined" && OPFSAdapter.isSupported();
}

async function readIndexOpfs(adapter: OPFSAdapter): Promise<PersistedIndex> {
	const file = await adapter.get(INDEX_KEY);
	if (!file) return emptyIndex();
	try {
		const json = JSON.parse(await file.text()) as PersistedIndex;
		if (!json || !Array.isArray(json.packs)) return emptyIndex();
		return { version: 1, packs: json.packs };
	} catch {
		return emptyIndex();
	}
}

async function writeIndexOpfs(
	adapter: OPFSAdapter,
	index: PersistedIndex,
): Promise<void> {
	const blob = new Blob([JSON.stringify(index)], { type: "application/json" });
	const file = new File([blob], INDEX_KEY, { type: "application/json" });
	await adapter.set({ key: INDEX_KEY, value: file });
}

function openIdb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(IDB_NAME, 1);
		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(IDB_STORE)) {
				db.createObjectStore(IDB_STORE, { keyPath: "key" });
			}
		};
	});
}

async function idbGet<T>(key: string): Promise<T | null> {
	const db = await openIdb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, "readonly");
		const req = tx.objectStore(IDB_STORE).get(key);
		req.onerror = () => reject(req.error);
		req.onsuccess = () => resolve((req.result?.value as T) ?? null);
	});
}

async function idbSet(key: string, value: unknown): Promise<void> {
	const db = await openIdb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, "readwrite");
		const req = tx.objectStore(IDB_STORE).put({ key, value });
		req.onerror = () => reject(req.error);
		req.onsuccess = () => resolve();
	});
}

async function idbRemove(key: string): Promise<void> {
	const db = await openIdb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, "readwrite");
		const req = tx.objectStore(IDB_STORE).delete(key);
		req.onerror = () => reject(req.error);
		req.onsuccess = () => resolve();
	});
}

async function readIndexIdb(): Promise<PersistedIndex> {
	const json = await idbGet<PersistedIndex>(IDB_INDEX_KEY);
	if (!json || !Array.isArray(json.packs)) return emptyIndex();
	return { version: 1, packs: json.packs };
}

async function writeIndexIdb(index: PersistedIndex): Promise<void> {
	await idbSet(IDB_INDEX_KEY, index);
}

/** Drop index keys that are not the pack we are about to rewrite. */
export function filterRemovedStorageKeys(
	removedKeys: string[],
	keepKeys: Iterable<string>,
): string[] {
	const keep = new Set(keepKeys);
	return removedKeys.filter((key) => !keep.has(key));
}

function pruneIndexForPack({
	index,
	id,
	fileName,
}: {
	index: PersistedIndex;
	id: string;
	fileName: string;
}): { next: PersistedIndex; removedKeys: string[] } {
	const fileKey = fileName.trim().toLowerCase();
	const removedKeys: string[] = [];
	const packs = index.packs.filter((entry) => {
		const sameId = entry.id === id;
		const sameName =
			fileKey.length > 0 &&
			entry.fileName.trim().toLowerCase() === fileKey;
		if (sameId || sameName) {
			removedKeys.push(entry.storageKey);
			if (entry.posterStorageKey) removedKeys.push(entry.posterStorageKey);
			if (entry.hoverStorageKey) removedKeys.push(entry.hoverStorageKey);
			return false;
		}
		return true;
	});
	return { next: { version: 1, packs }, removedKeys };
}

async function writePosterBytes({
	key,
	bytes,
	pathHint,
}: {
	key: string;
	bytes: Uint8Array;
	pathHint: string;
}): Promise<void> {
	const mime = pathHint.toLowerCase().endsWith(".gif")
		? "image/gif"
		: pathHint.toLowerCase().endsWith(".webp")
			? "image/webp"
			: pathHint.toLowerCase().endsWith(".jpg") ||
				  pathHint.toLowerCase().endsWith(".jpeg")
				? "image/jpeg"
				: "image/png";
	const copy = bytes.slice();
	if (useOpfs()) {
		const adapter = new OPFSAdapter(OPFS_POSTER_DIR);
		const file = new File([copy], key, { type: mime });
		await adapter.set({ key, value: file });
		return;
	}
	await idbSet(`poster:${key}`, { bytes: copy.buffer, mime });
}

async function readPosterBlobUrl(key: string | undefined): Promise<string | null> {
	if (!key) return null;
	if (useOpfs()) {
		const adapter = new OPFSAdapter(OPFS_POSTER_DIR);
		const file = await adapter.get(key);
		if (!file) return null;
		return URL.createObjectURL(file);
	}
	const row = await idbGet<{ bytes?: ArrayBuffer; mime?: string }>(
		`poster:${key}`,
	);
	if (!row?.bytes) return null;
	return URL.createObjectURL(
		new Blob([row.bytes], { type: row.mime || "image/png" }),
	);
}

export async function loadPersistedPosterBlobUrl({
	packId,
}: {
	packId: string;
}): Promise<string | null> {
	const index = useOpfs()
		? await readIndexOpfs(new OPFSAdapter(OPFS_DIR))
		: "indexedDB" in window
			? await readIndexIdb()
			: emptyIndex();
	const meta = index.packs.find((p) => p.id === packId);
	return readPosterBlobUrl(meta?.posterStorageKey);
}

export async function loadPersistedPackBlob({
	storageKey,
	fileName,
}: {
	storageKey: string;
	fileName: string;
}): Promise<Blob | null> {
	const file = await loadFileFromStorage({ storageKey, fileName });
	return file;
}

function metaToCatalogEntry(
	meta: PersistedUserPackMeta,
	posterUrl: string | null,
	hoverUrl: string | null,
): PackCatalogEntry {
	return {
		id: meta.id,
		type: meta.type,
		displayName: meta.displayName || meta.id,
		sourceFileName: meta.fileName,
		origin: "user",
		storageKey: meta.storageKey,
		posterUrl,
		hoverUrl,
		posterPath: meta.posterPath ?? null,
		hoverPath: meta.hoverPath ?? null,
		version: meta.version || "1",
		updatedAt: meta.updatedAt || Date.now(),
		phase: meta.phase ?? null,
		durationSec:
			typeof meta.durationSec === "number" && meta.durationSec > 0
				? meta.durationSec
				: null,
	};
}

/**
 * Save imported pack bytes. Overwrites prior entry with same file name or pack id.
 */
export async function persistUserVfxPackFile({
	file,
	pack,
}: {
	file: File;
	pack: LoadedVfxPack;
}): Promise<void> {
	if (typeof window === "undefined") return;

	const fileName = pack.sourceFileName || file.name || `${pack.id}.vfxpack`;
	const storageKey = sanitizeStorageKey(fileName);
	const posterStorageKey = posterKeyFor(pack.id, "poster");
	const hoverStorageKey = posterKeyFor(pack.id, "hover");

	let posterPath: string | null = null;
	let hoverPath: string | null = null;
	let version = String(pack.manifest?.version || "1");
	let phase: string | null =
		typeof pack.manifest?.phase === "string" ? pack.manifest.phase : null;
	let durationSec: number | null = null;
	try {
		const peek = await peekVfxPackCatalog({ file });
		posterPath = peek.posterPath;
		hoverPath = peek.hoverPath;
		version = peek.version || version;
		if (peek.phase) phase = peek.phase;
		if (typeof peek.durationSec === "number" && peek.durationSec > 0) {
			durationSec = peek.durationSec;
		}
		if (peek.posterBytes && peek.posterPath) {
			await writePosterBytes({
				key: posterStorageKey,
				bytes: peek.posterBytes,
				pathHint: peek.posterPath,
			});
		}
		if (peek.hoverBytes && peek.hoverPath) {
			await writePosterBytes({
				key: hoverStorageKey,
				bytes: peek.hoverBytes,
				pathHint: peek.hoverPath,
			});
		}
	} catch (error) {
		console.warn("[FreeFilmCut] peek poster on persist failed", error);
	}
	if (durationSec == null) {
		const fromManifest = resolveVfxPackDurationSeconds({
			manifest: pack.manifest,
		});
		if (fromManifest != null) durationSec = fromManifest;
	}

	const meta: PersistedUserPackMeta = {
		id: pack.id,
		fileName,
		storageKey,
		displayName: pack.displayName || pack.id,
		type: String(pack.type || ""),
		updatedAt: Date.now(),
		version,
		posterStorageKey,
		hoverStorageKey,
		posterPath,
		hoverPath,
		phase,
		durationSec,
	};

	// Keep keys for the pack we are writing. Re-import used to prune the
	// same poster/hover .bin keys *after* writePosterBytes, wiping the icon
	// until the next cold restore peeked the zip again.
	const keepKeys = new Set([storageKey, posterStorageKey, hoverStorageKey]);

	if (useOpfs()) {
		const adapter = new OPFSAdapter(OPFS_DIR);
		const index = await readIndexOpfs(adapter);
		const { next, removedKeys } = pruneIndexForPack({
			index,
			id: pack.id,
			fileName,
		});
		const posterAdapter = new OPFSAdapter(OPFS_POSTER_DIR);
		for (const key of filterRemovedStorageKeys(removedKeys, keepKeys)) {
			if (key.endsWith(".bin")) await posterAdapter.remove(key);
			else await adapter.remove(key);
		}
		const saved = new File([file], storageKey, {
			type: file.type || "application/zip",
		});
		await adapter.set({ key: storageKey, value: saved });
		next.packs.push(meta);
		await writeIndexOpfs(adapter, next);
	} else if ("indexedDB" in window) {
		const index = await readIndexIdb();
		const { next, removedKeys } = pruneIndexForPack({
			index,
			id: pack.id,
			fileName,
		});
		for (const key of filterRemovedStorageKeys(removedKeys, keepKeys)) {
			if (key.endsWith(".bin")) await idbRemove(`poster:${key}`);
			else await idbRemove(key);
		}
		const buffer = await file.arrayBuffer();
		await idbSet(storageKey, {
			meta,
			bytes: buffer,
		});
		next.packs.push(meta);
		await writeIndexIdb(next);
	}

	const posterUrl = await readPosterBlobUrl(posterStorageKey);
	const hoverUrl = await readPosterBlobUrl(hoverStorageKey);
	usePackCatalogStore
		.getState()
		.upsertEntry(metaToCatalogEntry(meta, posterUrl, hoverUrl));
}

export async function removePersistedUserVfxPack({
	packId,
}: {
	packId: string;
}): Promise<void> {
	if (typeof window === "undefined") return;

	if (useOpfs()) {
		const adapter = new OPFSAdapter(OPFS_DIR);
		const posterAdapter = new OPFSAdapter(OPFS_POSTER_DIR);
		const index = await readIndexOpfs(adapter);
		const keep: PersistedUserPackMeta[] = [];
		for (const entry of index.packs) {
			if (entry.id === packId) {
				await adapter.remove(entry.storageKey);
				if (entry.posterStorageKey) {
					await posterAdapter.remove(entry.posterStorageKey);
				}
				if (entry.hoverStorageKey) {
					await posterAdapter.remove(entry.hoverStorageKey);
				}
			} else {
				keep.push(entry);
			}
		}
		await writeIndexOpfs(adapter, { version: 1, packs: keep });
		usePackCatalogStore.getState().removeEntry(packId);
		return;
	}

	if (!("indexedDB" in window)) return;
	const index = await readIndexIdb();
	const keep: PersistedUserPackMeta[] = [];
	for (const entry of index.packs) {
		if (entry.id === packId) {
			await idbRemove(entry.storageKey);
			if (entry.posterStorageKey) {
				await idbRemove(`poster:${entry.posterStorageKey}`);
			}
			if (entry.hoverStorageKey) {
				await idbRemove(`poster:${entry.hoverStorageKey}`);
			}
		} else {
			keep.push(entry);
		}
	}
	await writeIndexIdb({ version: 1, packs: keep });
	usePackCatalogStore.getState().removeEntry(packId);
}

async function loadFileFromStorage({
	storageKey,
	fileName,
}: {
	storageKey: string;
	fileName: string;
}): Promise<File | null> {
	if (useOpfs()) {
		const adapter = new OPFSAdapter(OPFS_DIR);
		const file = await adapter.get(storageKey);
		if (!file) return null;
		return new File([file], fileName || storageKey, {
			type: "application/zip",
		});
	}
	if (!("indexedDB" in window)) return null;
	const row = await idbGet<{
		meta?: PersistedUserPackMeta;
		bytes?: ArrayBuffer;
	}>(storageKey);
	if (!row?.bytes) return null;
	return new File([row.bytes], fileName || storageKey, {
		type: "application/zip",
	});
}

let loadStarted = false;

/**
 * Restore persisted packs as catalog entries only (no full hydrate).
 * Full LoadedVfxPack is created later via ensureHydratedPack.
 */
export function loadPersistedUserVfxPacks(): void {
	if (typeof window === "undefined") return;
	if (loadStarted) {
		// HMR / remount: rows already restored; still unblock bootstrap latch.
		markCatalogSourceDone();
		return;
	}
	loadStarted = true;
	void (async () => {
		try {
			const index = useOpfs()
				? await readIndexOpfs(new OPFSAdapter(OPFS_DIR))
				: "indexedDB" in window
					? await readIndexIdb()
					: emptyIndex();

			for (const entry of index.packs) {
				try {
					const packType = String(entry.type || "")
						.trim()
						.toLowerCase();
					if (packType === "face-fx") continue;

					let posterUrl = await readPosterBlobUrl(entry.posterStorageKey);
					let hoverUrl = await readPosterBlobUrl(entry.hoverStorageKey);

					// Legacy index without poster cache: peek once and write cache.
					if (!posterUrl) {
						const file = await loadFileFromStorage({
							storageKey: entry.storageKey,
							fileName: entry.fileName,
						});
						if (!file) {
							console.warn(
								"[FreeFilmCut] persisted vfxpack missing bytes",
								entry.fileName,
							);
							continue;
						}
						try {
							const peek = await peekVfxPackCatalog({ file });
							const posterStorageKey =
								entry.posterStorageKey || posterKeyFor(entry.id, "poster");
							const hoverStorageKey =
								entry.hoverStorageKey || posterKeyFor(entry.id, "hover");
							if (peek.posterBytes && peek.posterPath) {
								await writePosterBytes({
									key: posterStorageKey,
									bytes: peek.posterBytes,
									pathHint: peek.posterPath,
								});
								posterUrl = blobUrlFromPeekBytes({
									bytes: peek.posterBytes,
									pathHint: peek.posterPath,
								});
							}
							if (peek.hoverBytes && peek.hoverPath) {
								await writePosterBytes({
									key: hoverStorageKey,
									bytes: peek.hoverBytes,
									pathHint: peek.hoverPath,
								});
								hoverUrl = blobUrlFromPeekBytes({
									bytes: peek.hoverBytes,
									pathHint: peek.hoverPath,
								});
							}
							entry.version = peek.version || entry.version;
							entry.posterPath = peek.posterPath;
							entry.hoverPath = peek.hoverPath;
							entry.posterStorageKey = posterStorageKey;
							entry.hoverStorageKey = hoverStorageKey;
						} catch (error) {
							console.warn(
								"[FreeFilmCut] poster peek failed",
								entry.fileName,
								error,
							);
						}
					}

					usePackCatalogStore
						.getState()
						.upsertEntry(metaToCatalogEntry(entry, posterUrl, hoverUrl));
				} catch (error) {
					console.warn(
						"[FreeFilmCut] failed to restore user vfxpack catalog row",
						entry.fileName,
						error,
					);
				}
			}

			// Persist upgraded poster keys back to index (best-effort).
			if (useOpfs()) {
				await writeIndexOpfs(new OPFSAdapter(OPFS_DIR), index);
			} else if ("indexedDB" in window) {
				await writeIndexIdb(index);
			}

			markCatalogSourceDone();
		} catch (error) {
			console.warn("[FreeFilmCut] loadPersistedUserVfxPacks failed", error);
			markCatalogSourceDone();
		}
	})();
}

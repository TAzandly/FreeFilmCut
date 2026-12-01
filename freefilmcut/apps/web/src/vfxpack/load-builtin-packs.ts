import {
	blobUrlFromPeekBytes,
	peekVfxPackCatalog,
} from "@/vfxpack/catalog-peek";
import { markCatalogSourceDone } from "@/vfxpack/catalog-bootstrap";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";
import type { PrimaryVfxPackType } from "@/vfxpack/types";

/**
 * Built-in library packs under public/vfxpacks/.
 * Startup registers lightweight catalog rows only; full packs hydrate on demand.
 *
 *   stickers/index.json           → type sticker
 *   effects/index.json            → type effect
 *   adjustments/filters/          → type filter (Adjustment → Filters)
 *   transitions/index.json        → type transition
 *   sticker-anims/index.json      → type sticker-anim
 *   text-anims/in|out|loop/       → type text-anim
 *   clip-anims/in|out|combo/      → type clip-anim
 *   face-fx/ — temporarily not loaded (NLE UI hidden until Face FX is stable)
 */
const BUILTIN_FOLDERS: Array<{
	folder: string;
	allowed: PrimaryVfxPackType[] | null;
}> = [
	{ folder: "stickers", allowed: ["sticker"] },
	{ folder: "effects", allowed: ["effect"] },
	{ folder: "adjustments/filters", allowed: ["filter"] },
	{ folder: "transitions", allowed: ["transition"] },
	{ folder: "sticker-anims", allowed: ["sticker-anim"] },
	{ folder: "text-anims/in", allowed: ["text-anim"] },
	{ folder: "text-anims/out", allowed: ["text-anim"] },
	{ folder: "text-anims/loop", allowed: ["text-anim"] },
	{ folder: "text-templates", allowed: ["text-template"] },
	{ folder: "clip-anims/in", allowed: ["clip-anim"] },
	{ folder: "clip-anims/out", allowed: ["clip-anim"] },
	{ folder: "clip-anims/combo", allowed: ["clip-anim"] },
];

let started = false;

async function loadFolder(
	folder: string,
	allowed: PrimaryVfxPackType[] | null,
): Promise<void> {
	let names: string[] = [];
	try {
		const response = await fetch(`/vfxpacks/${folder}/index.json`);
		if (!response.ok) return;
		const json = await response.json();
		if (!Array.isArray(json)) return;
		names = json.filter((name) => typeof name === "string" && name.length > 0);
	} catch {
		return;
	}

	for (const name of names) {
		try {
			const fileName = name.endsWith(".vfxpack") ? name : `${name}.vfxpack`;
			const url = `/vfxpacks/${folder}/${encodeURIComponent(fileName)}`;
			const response = await fetch(url);
			if (!response.ok) {
				console.warn(
					`[FreeFilmCut] builtin missing ${folder}/${fileName} (index entry: ${name})`,
				);
				continue;
			}
			const blob = await response.blob();
			const peek = await peekVfxPackCatalog({ file: blob });
			const type = normalizeVfxPackType(peek.type);
			if (allowed && !allowed.includes(type)) {
				console.warn(
					`[FreeFilmCut] builtin ${folder}/${fileName} type=${peek.type}, expected ${allowed.join("|")} — not registered`,
				);
				continue;
			}

			const posterUrl =
				peek.posterBytes && peek.posterPath
					? blobUrlFromPeekBytes({
							bytes: peek.posterBytes,
							pathHint: peek.posterPath,
						})
					: null;
			const hoverUrl =
				peek.hoverBytes && peek.hoverPath
					? blobUrlFromPeekBytes({
							bytes: peek.hoverBytes,
							pathHint: peek.hoverPath,
						})
					: null;

			const entry: PackCatalogEntry = {
				id: peek.id,
				type,
				displayName: peek.displayName,
				sourceFileName: fileName,
				origin: "builtin",
				storageKey: url,
				posterUrl,
				hoverUrl,
				posterPath: peek.posterPath,
				hoverPath: peek.hoverPath,
				version: peek.version,
				updatedAt: 0,
				phase: peek.phase,
				durationSec: peek.durationSec,
			};
			usePackCatalogStore.getState().upsertEntry(entry);
		} catch (error) {
			console.warn("[FreeFilmCut] builtin pack skipped", folder, name, error);
		}
	}
}

/** Load all built-in .vfxpack libraries once per session (catalog rows only). */
export function loadBuiltinVfxPacks(): void {
	if (typeof window === "undefined") return;
	if (started) {
		// HMR / remount: rows already in catalog; still unblock bootstrap latch.
		markCatalogSourceDone();
		return;
	}
	started = true;
	void (async () => {
		try {
			for (const entry of BUILTIN_FOLDERS) {
				await loadFolder(entry.folder, entry.allowed);
			}
		} finally {
			markCatalogSourceDone();
		}
	})();
}

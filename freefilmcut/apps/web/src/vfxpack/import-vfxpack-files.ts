import { toast } from "sonner";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { loadVfxPackFromFile } from "@/vfxpack/load-pack";
import { noteHydratedPack } from "@/vfxpack/pack-hydrate";
import { usePackRegistry } from "@/vfxpack/pack-registry";
import { persistUserVfxPackFile } from "@/vfxpack/persisted-user-packs";
import {
	getVfxPackPlacement,
	normalizeVfxPackType,
	VFX_PACK_TYPE_LABELS,
} from "@/vfxpack/pack-placement";
import {
	presetFromLoadedArtTextPack,
	upsertFlowerPackPreset,
} from "@/vfxpack/flower-pack-catalog";
import type { LoadedVfxPack, PrimaryVfxPackType } from "@/vfxpack/types";

function isVfxPackFile(file: File): boolean {
	const name = file.name.toLowerCase();
	return (
		name.endsWith(".vfxpack") ||
		name.endsWith(".zip") ||
		file.type === "application/zip" ||
		file.type === "application/x-zip-compressed"
	);
}

/**
 * Load .vfxpack files into the session registry and persist them locally
 * (OPFS / IndexedDB) so they survive refresh. Same pack id / same filename
 * replaces the previous entry (no duplicates).
 */
export async function importVfxPackFiles({
	files,
	expectTypes,
}: {
	files: File[];
	/** When set, warn if imported type is outside this set (still registers). */
	expectTypes?: PrimaryVfxPackType[] | null;
}): Promise<LoadedVfxPack[]> {
	const packFiles = files.filter(isVfxPackFile);
	if (packFiles.length === 0) {
		toast.error("Please choose a .vfxpack file");
		return [];
	}

	const imported: LoadedVfxPack[] = [];
	const registerPack = usePackRegistry.getState().registerPack;

	for (const file of packFiles) {
		try {
			const catalogBefore = usePackCatalogStore.getState();
			const existingByName = catalogBefore.entries.find(
				(p) =>
					p.sourceFileName &&
					p.sourceFileName.toLowerCase() === file.name.toLowerCase(),
			);
			const pack = await loadVfxPackFromFile({ file });
			const type = normalizeVfxPackType(pack.type);
			// Face FX is temporarily hidden in the NLE until the feature is stable.
			if (type === "face-fx") {
				toast.message(`Skipped ${pack.displayName}`, {
					description:
						"Face FX packs are temporarily unavailable in the editor.",
				});
				continue;
			}
			const existingById =
				catalogBefore.getEntry(pack.id) ||
				usePackRegistry.getState().getPack(pack.id);
			await persistUserVfxPackFile({ file, pack });
			registerPack(pack);
			noteHydratedPack(pack.id);
			imported.push(pack);
			const replaced = Boolean(existingById || existingByName);

			let skipSuccessToast = false;
			if (type === "art-text") {
				// Fresh store after persist — poster/hover are written by persistUserVfxPackFile.
				const entry = usePackCatalogStore.getState().getEntry(pack.id);
				const preset = presetFromLoadedArtTextPack(pack, {
					coverUrl: entry?.posterUrl ?? null,
					previewUrl: entry?.hoverUrl ?? null,
				});
				if (preset) {
					upsertFlowerPackPreset(preset);
				} else {
					skipSuccessToast = true;
					toast.message(
						replaced
							? `Replaced ${pack.displayName}`
							: `Imported ${pack.displayName}`,
						{
							description:
								"No flowerStyle found — not shown under Text → Effects",
						},
					);
				}
			}

			const placement = getVfxPackPlacement({ type: pack.type });
			const typeMismatch =
				expectTypes != null &&
				expectTypes.length > 0 &&
				!expectTypes.includes(type);

			if (!skipSuccessToast) {
				toast.success(
					replaced
						? `Replaced ${pack.displayName}`
						: `Imported ${pack.displayName}`,
					{
						description: typeMismatch
							? `Type is ${VFX_PACK_TYPE_LABELS[type]} — open that panel to use it. ${placement.dragHint}`
							: `${placement.label} · saved for next launch`,
					},
				);
			}
		} catch (error) {
			console.error(error);
			toast.error(`Failed to import ${file.name}`, {
				description:
					error instanceof Error ? error.message : String(error),
			});
		}
	}

	return imported;
}

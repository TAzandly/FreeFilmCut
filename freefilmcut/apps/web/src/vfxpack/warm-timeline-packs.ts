import type { SceneTracks, TScene, TextElement } from "@/timeline/types";
import { ensureHydratedPack } from "@/vfxpack/pack-hydrate";
import { bumpFlowerTextFrameEpoch } from "@/vfxpack/flower-text-epoch";

/** Pack ids referenced by cut transitions on a scene's tracks. */
export function collectTransitionPackIdsFromTracks(
	tracks: SceneTracks,
): string[] {
	const ids = new Set<string>();
	const visit = (transitions: { packId?: string }[] | undefined) => {
		if (!transitions) return;
		for (const edge of transitions) {
			const id = String(edge.packId || "").trim();
			if (id) ids.add(id);
		}
	};
	visit(tracks.main?.transitions);
	for (const track of tracks.overlay) {
		if (track.type === "video") visit(track.transitions);
	}
	return [...ids];
}

export function collectTransitionPackIdsFromScenes(
	scenes: TScene[],
): string[] {
	const ids = new Set<string>();
	for (const scene of scenes) {
		for (const id of collectTransitionPackIdsFromTracks(scene.tracks)) {
			ids.add(id);
		}
	}
	return [...ids];
}

function addPackId(ids: Set<string>, raw: unknown) {
	const id = typeof raw === "string" ? raw.trim() : "";
	if (!id) return;
	// Virtual embedded text-anim packs are derived after the parent hydrates.
	if (id.endsWith("::embedded-textanim")) return;
	ids.add(id);
}

/** Pack ids text clips need for flower / template / text-anim effects. */
export function collectTextTemplatePackIdsFromTracks(
	tracks: SceneTracks,
): string[] {
	const ids = new Set<string>();
	for (const track of tracks.overlay) {
		if (track.type !== "text") continue;
		for (const el of track.elements) {
			if (el.type !== "text") continue;
			const text = el as TextElement;
			addPackId(ids, text.textTemplatePackId);
			addPackId(ids, text.flowerTemplateId);
			const params = text.params as
				| { textTemplatePackId?: unknown; flowerTemplateId?: unknown }
				| undefined;
			addPackId(ids, params?.textTemplatePackId);
			addPackId(ids, params?.flowerTemplateId);
			const anims = text.textAnims;
			if (anims) {
				addPackId(ids, anims.in?.packId);
				addPackId(ids, anims.out?.packId);
				addPackId(ids, anims.loop?.packId);
			}
		}
	}
	return [...ids];
}

export function collectTextTemplatePackIdsFromScenes(
	scenes: TScene[],
): string[] {
	const ids = new Set<string>();
	for (const scene of scenes) {
		for (const id of collectTextTemplatePackIdsFromTracks(scene.tracks)) {
			ids.add(id);
		}
	}
	return [...ids];
}

/** Union of transition + text-template packs still referenced by the project. */
export function collectWarmTimelinePackIdsFromScenes(
	scenes: TScene[],
): string[] {
	const ids = new Set<string>();
	for (const id of collectTransitionPackIdsFromScenes(scenes)) ids.add(id);
	for (const id of collectTextTemplatePackIdsFromScenes(scenes)) ids.add(id);
	return [...ids];
}

/**
 * After F5 the registry is empty. Hydrate every transition / text-template pack
 * still on the timeline so the first paint can build scenes instead of staying
 * on stand-ins / plain Troika without textures.
 */
export async function warmTimelineTransitionPacks({
	scenes,
}: {
	scenes: TScene[];
}): Promise<void> {
	const packIds = collectWarmTimelinePackIdsFromScenes(scenes);
	if (packIds.length === 0) return;
	await Promise.all(packIds.map((id) => ensureHydratedPack(id)));
	bumpFlowerTextFrameEpoch();
}

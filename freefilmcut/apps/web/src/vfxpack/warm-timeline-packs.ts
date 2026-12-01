import type { SceneTracks, TScene } from "@/timeline/types";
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

/**
 * After F5 the registry is empty; warm every transition still on the timeline
 * so the first paint can build scenes instead of staying on the texTo stand-in.
 */
export async function warmTimelineTransitionPacks({
	scenes,
}: {
	scenes: TScene[];
}): Promise<void> {
	const packIds = collectTransitionPackIdsFromScenes(scenes);
	if (packIds.length === 0) return;
	await Promise.all(packIds.map((id) => ensureHydratedPack(id)));
	bumpFlowerTextFrameEpoch();
}

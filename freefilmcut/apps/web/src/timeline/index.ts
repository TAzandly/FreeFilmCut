import { addMediaTime, type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import type { SceneTracks } from "./types";

export * from "./types";
export * from "./transitions";
export * from "./drag";
export * from "./track-capabilities";
export * from "./track-element-update";
export * from "./element-utils";
export * from "./audio-separation";
export * from "./zoom-utils";
export * from "./ruler-utils";
export * from "./pixel-utils";

/**
 * Timeline / export length from visible content only.
 *
 * Matches scene-builder: hidden tracks and hidden visual elements are not
 * drawn, so they must not extend the ruler or the export frame count.
 */
export function calculateTotalDuration({
	tracks,
}: {
	tracks: SceneTracks;
}): MediaTime {
	const orderedTracks = [...tracks.overlay, tracks.main, ...tracks.audio];
	if (orderedTracks.length === 0) return ZERO_MEDIA_TIME;

	let maxEnd: MediaTime = ZERO_MEDIA_TIME;
	for (const track of orderedTracks) {
		if ("hidden" in track && track.hidden) continue;
		for (const element of track.elements) {
			if ("hidden" in element && element.hidden) continue;
			const elementEnd = addMediaTime({
				a: element.startTime,
				b: element.duration,
			});
			if (elementEnd > maxEnd) maxEnd = elementEnd;
		}
	}
	return maxEnd;
}

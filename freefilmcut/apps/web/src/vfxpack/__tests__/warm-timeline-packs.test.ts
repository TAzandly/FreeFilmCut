import { describe, expect, test } from "bun:test";
import type { SceneTracks, TScene } from "@/timeline/types";
import { mediaTime } from "@/wasm";
import {
	collectTransitionPackIdsFromScenes,
	collectTransitionPackIdsFromTracks,
} from "@/vfxpack/warm-timeline-packs";

function emptyTracks(): SceneTracks {
	return {
		main: {
			id: "main",
			name: "Main",
			type: "video",
			elements: [],
			transitions: [],
			muted: false,
			hidden: false,
		},
		overlay: [],
		audio: [],
	};
}

describe("warm-timeline-packs", () => {
	test("collects transition pack ids from main + overlay video tracks", () => {
		const tracks = emptyTracks();
		tracks.main.transitions = [
			{
				id: "t1",
				trackId: "main",
				fromElementId: "a",
				toElementId: "b",
				packId: "freecapcut.3dcubetrans",
				duration: mediaTime({ ticks: 15 }),
			},
		];
		tracks.overlay = [
			{
				id: "ov",
				name: "V2",
				type: "video",
				elements: [],
				transitions: [
					{
						id: "t2",
						trackId: "ov",
						fromElementId: "c",
						toElementId: "d",
						packId: "freecapcut.crossfade",
						duration: mediaTime({ ticks: 10 }),
					},
				],
				muted: false,
				hidden: false,
			},
		];
		expect(collectTransitionPackIdsFromTracks(tracks).sort()).toEqual([
			"freecapcut.3dcubetrans",
			"freecapcut.crossfade",
		]);
	});

	test("dedupes across scenes", () => {
		const mk = (packId: string): TScene => ({
			id: packId,
			name: packId,
			isMain: true,
			bookmarks: [],
			createdAt: new Date(),
			updatedAt: new Date(),
			tracks: {
				...emptyTracks(),
				main: {
					...emptyTracks().main,
					transitions: [
						{
							id: "t",
							trackId: "main",
							fromElementId: "a",
							toElementId: "b",
							packId,
							duration: mediaTime({ ticks: 10 }),
						},
					],
				},
			},
		});
		expect(
			collectTransitionPackIdsFromScenes([
				mk("freecapcut.3dcubetrans"),
				mk("freecapcut.3dcubetrans"),
				mk("freecapcut.crossfade"),
			]).sort(),
		).toEqual(["freecapcut.3dcubetrans", "freecapcut.crossfade"]);
	});
});

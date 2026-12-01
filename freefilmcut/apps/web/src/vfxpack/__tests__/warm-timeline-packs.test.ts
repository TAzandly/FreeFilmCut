import { describe, expect, test } from "bun:test";
import type { SceneTracks, TScene, TextElement } from "@/timeline/types";
import { mediaTime } from "@/wasm";
import {
	collectTextTemplatePackIdsFromScenes,
	collectTextTemplatePackIdsFromTracks,
	collectTransitionPackIdsFromScenes,
	collectTransitionPackIdsFromTracks,
	collectWarmTimelinePackIdsFromScenes,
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

function textClip(partial: Partial<TextElement> & { id: string }): TextElement {
	const zero = mediaTime({ ticks: 0 });
	const len = mediaTime({ ticks: 30 });
	return {
		type: "text",
		name: partial.id,
		duration: len,
		startTime: zero,
		trimStart: zero,
		trimEnd: len,
		params: {},
		...partial,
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

	test("collects text-template / flower / textAnim pack ids from text tracks", () => {
		const tracks = emptyTracks();
		tracks.overlay = [
			{
				id: "text",
				name: "Text",
				type: "text",
				elements: [
					textClip({
						id: "tx1",
						textTemplatePackId: "user.text-template.neon",
						flowerTemplateId: "freecapcut.arttext.glow",
						textAnims: {
							in: { packId: "user.text-template.neon::embedded-textanim" },
							loop: { packId: "library.textanim.bounce" },
						},
					}),
					textClip({
						id: "tx2",
						textTemplatePackId: "user.text-template.neon",
					}),
				],
				muted: false,
				hidden: false,
			},
		];
		expect(collectTextTemplatePackIdsFromTracks(tracks).sort()).toEqual([
			"freecapcut.arttext.glow",
			"library.textanim.bounce",
			"user.text-template.neon",
		]);
	});

	test("warm timeline pack ids include transitions and text templates", () => {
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
				id: "text",
				name: "Text",
				type: "text",
				elements: [
					textClip({
						id: "tx1",
						textTemplatePackId: "user.text-template.neon",
					}),
				],
				muted: false,
				hidden: false,
			},
		];
		const scene: TScene = {
			id: "s1",
			name: "s1",
			isMain: true,
			bookmarks: [],
			createdAt: new Date(),
			updatedAt: new Date(),
			tracks,
		};
		expect(collectWarmTimelinePackIdsFromScenes([scene]).sort()).toEqual([
			"freecapcut.3dcubetrans",
			"user.text-template.neon",
		]);
		expect(collectTextTemplatePackIdsFromScenes([scene])).toEqual([
			"user.text-template.neon",
		]);
	});
});

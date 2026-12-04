import { describe, expect, test } from "bun:test";
import {
	expandCaptionStyleSyncUpdates,
	isCaptionStyleRelevantPatch,
	stylePatchWithoutContent,
} from "@/subtitles/caption-style-sync";
import type { SceneTracks, TextElement, TextTrack } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

function textEl({
	id,
	groupId,
	content,
}: {
	id: string;
	groupId?: string | null;
	content: string;
}): TextElement {
	return {
		id,
		type: "text",
		name: id,
		duration: TICKS_PER_SECOND,
		startTime: 0,
		trimStart: 0,
		trimEnd: 0,
		params: { content },
		captionStyleGroupId: groupId,
	} as TextElement;
}

function tracksWith(elements: TextElement[]): SceneTracks {
	const track = {
		id: "text-1",
		name: "Text",
		type: "text",
		elements,
		hidden: false,
	} as TextTrack;
	return {
		overlay: [track],
		main: {
			id: "main",
			name: "Main",
			type: "video",
			elements: [],
			transitions: [],
			muted: false,
			hidden: false,
		},
		audio: [],
	} as SceneTracks;
}

describe("caption style sync", () => {
	test("content-only patch is not style-relevant", () => {
		expect(
			isCaptionStyleRelevantPatch({
				patch: { params: { content: "hi" } },
			}),
		).toBe(false);
		expect(
			isCaptionStyleRelevantPatch({
				patch: { params: { fontSize: 35, content: "hi" } },
			}),
		).toBe(true);
	});

	test("strips content from sibling patch", () => {
		expect(
			stylePatchWithoutContent({
				patch: {
					params: { fontSize: 35, content: "only mine" },
					flowerStyle: { stroke: true },
					startTime: 10,
				},
			}),
		).toEqual({
			params: { fontSize: 35 },
			flowerStyle: { stroke: true },
		});
	});

	test("expands style updates to same-track same-group cues", () => {
		const tracks = tracksWith([
			textEl({ id: "a", groupId: "g1", content: "one" }),
			textEl({ id: "b", groupId: "g1", content: "two" }),
			textEl({ id: "c", groupId: "g2", content: "other" }),
		]);

		const expanded = expandCaptionStyleSyncUpdates({
			tracks,
			updates: [
				{
					trackId: "text-1",
					elementId: "a",
					patch: { params: { fontSize: 35, content: "one!" } },
				},
			],
		});

		expect(expanded).toHaveLength(2);
		expect(expanded[1]).toEqual({
			trackId: "text-1",
			elementId: "b",
			patch: { params: { fontSize: 35, content: "two" } },
		});
	});

	test("preserves sibling content when syncing full params from a move", () => {
		const tracks = tracksWith([
			textEl({ id: "a", groupId: "g1", content: "one" }),
			textEl({ id: "b", groupId: "g1", content: "two" }),
		]);

		const expanded = expandCaptionStyleSyncUpdates({
			tracks,
			updates: [
				{
					trackId: "text-1",
					elementId: "a",
					patch: {
						params: {
							content: "one",
							fontSize: 35,
							"transform.positionX": 12,
							"transform.positionY": -40,
						},
					},
				},
			],
		});

		expect(expanded[1]?.patch.params).toEqual({
			fontSize: 35,
			"transform.positionX": 12,
			"transform.positionY": -40,
			content: "two",
		});
	});

	test("legacy Caption N names sync without group id", () => {
		const tracks = tracksWith([
			{
				...textEl({ id: "a", content: "one" }),
				name: "Caption 1",
			},
			{
				...textEl({ id: "b", content: "two" }),
				name: "Caption 2",
			},
			{
				...textEl({ id: "c", content: "title" }),
				name: "Title",
			},
		]);

		const expanded = expandCaptionStyleSyncUpdates({
			tracks,
			updates: [
				{
					trackId: "text-1",
					elementId: "a",
					patch: { flowerStyle: { stroke: true } },
				},
			],
		});

		expect(expanded.map((u) => u.elementId).sort()).toEqual(["a", "b"]);
	});
});

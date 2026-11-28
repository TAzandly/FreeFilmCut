import { describe, expect, test } from "bun:test";
import { selectIdleStreamKeys } from "../idle-streams";

describe("selectIdleStreamKeys", () => {
	test("releases streams unread for more than idleFrames", () => {
		const lastUsedFrame = new Map([
			["clipA", 0],
			["clipB", 100],
			["clipC", 160],
		]);
		expect(
			selectIdleStreamKeys({ lastUsedFrame, currentFrame: 160, idleFrames: 60 }),
		).toEqual(["clipA"]);
	});

	test("keeps a stream exactly at the idle boundary", () => {
		const lastUsedFrame = new Map([["clipA", 100]]);
		expect(
			selectIdleStreamKeys({ lastUsedFrame, currentFrame: 160, idleFrames: 60 }),
		).toEqual([]);
	});

	test("keeps both sides of an active transition", () => {
		const lastUsedFrame = new Map([
			["media1#transition:from", 300],
			["media2#transition:to", 300],
			["media1", 120],
		]);
		expect(
			selectIdleStreamKeys({ lastUsedFrame, currentFrame: 300, idleFrames: 60 }),
		).toEqual(["media1"]);
	});

	test("never releases a stream with a decode in flight", () => {
		const lastUsedFrame = new Map([
			["clipA", 0],
			["clipB", 0],
		]);
		expect(
			selectIdleStreamKeys({
				lastUsedFrame,
				currentFrame: 500,
				idleFrames: 60,
				busyKeys: new Set(["clipB"]),
			}),
		).toEqual(["clipA"]);
	});
});

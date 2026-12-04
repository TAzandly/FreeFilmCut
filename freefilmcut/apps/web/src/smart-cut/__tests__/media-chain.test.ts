import { describe, expect, test } from "bun:test";
import {
	getContiguousMediaChain,
	getMediaChainDurationSec,
	splitVirtualRangeAcrossChain,
	virtualLocalSecToTimelineTicks,
} from "@/smart-cut/media-chain";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

function videoEl({
	id,
	startSec,
	durationSec,
	mediaId = "m1",
}: {
	id: string;
	startSec: number;
	durationSec: number;
	mediaId?: string;
}): TimelineElement {
	return {
		id,
		type: "video",
		name: id,
		mediaId,
		startTime: startSec * TICKS_PER_SECOND,
		duration: durationSec * TICKS_PER_SECOND,
		trimStart: 0,
		trimEnd: 0,
		params: {},
	};
}

function trackWith(elements: TimelineElement[]): TimelineTrack {
	return {
		id: "t1",
		name: "V1",
		type: "video",
		elements,
		muted: false,
		hidden: false,
	} as TimelineTrack;
}

describe("getContiguousMediaChain", () => {
	test("returns abutting same-media segments around the target", () => {
		const track = trackWith([
			videoEl({ id: "a", startSec: 0, durationSec: 2 }),
			videoEl({ id: "b", startSec: 2, durationSec: 3 }),
			videoEl({ id: "other", startSec: 10, durationSec: 1, mediaId: "m2" }),
			videoEl({ id: "far", startSec: 20, durationSec: 1 }),
		]);
		const chain = getContiguousMediaChain({
			track,
			mediaId: "m1",
			elementId: "b",
		});
		expect(chain.map((el) => el.id)).toEqual(["a", "b"]);
	});
});

describe("virtualLocalSecToTimelineTicks", () => {
	test("maps across concatenated segments", () => {
		const chain = [
			videoEl({ id: "a", startSec: 1, durationSec: 2 }),
			videoEl({ id: "b", startSec: 3, durationSec: 4 }),
		];
		expect(getMediaChainDurationSec({ chain })).toBe(6);
		expect(
			virtualLocalSecToTimelineTicks({ chain, localSec: 0 }),
		).toBe(1 * TICKS_PER_SECOND);
		expect(
			virtualLocalSecToTimelineTicks({ chain, localSec: 2.5 }),
		).toBe(3.5 * TICKS_PER_SECOND);
		expect(
			virtualLocalSecToTimelineTicks({ chain, localSec: 6 }),
		).toBe(7 * TICKS_PER_SECOND);
	});
});

describe("splitVirtualRangeAcrossChain", () => {
	test("splits a range that spans the join", () => {
		const chain = [
			videoEl({ id: "a", startSec: 0, durationSec: 2 }),
			videoEl({ id: "b", startSec: 2, durationSec: 3 }),
		];
		const cuts = splitVirtualRangeAcrossChain({
			chain,
			localStart: 1.5,
			localEnd: 3.0,
		});
		expect(cuts).toHaveLength(2);
		expect(cuts[0]).toMatchObject({
			elementId: "a",
			localStartOnElement: 1.5,
			localEndOnElement: 2,
		});
		expect(cuts[1]).toMatchObject({
			elementId: "b",
			localStartOnElement: 0,
			localEndOnElement: 1,
		});
	});
});

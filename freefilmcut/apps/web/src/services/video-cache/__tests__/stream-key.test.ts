import { describe, expect, test } from "bun:test";

/**
 * Mirror of VideoCache.getFrameAt keying — overlapping clips from one media
 * must use distinct streamKeys or they share a decoder / chase target.
 */
function sinkKey({
	mediaId,
	streamKey,
}: {
	mediaId: string;
	streamKey?: string;
}): string {
	return streamKey ? `${mediaId}#${streamKey}` : mediaId;
}

describe("video cache stream keys", () => {
	test("same media without streamKey shares one sink", () => {
		expect(
			sinkKey({ mediaId: "media-1" }),
		).toBe(sinkKey({ mediaId: "media-1" }));
	});

	test("same media with different element streamKeys stay isolated", () => {
		const a = sinkKey({ mediaId: "media-1", streamKey: "element-a" });
		const b = sinkKey({ mediaId: "media-1", streamKey: "element-b" });
		expect(a).not.toBe(b);
		expect(a).toBe("media-1#element-a");
		expect(b).toBe("media-1#element-b");
	});
});

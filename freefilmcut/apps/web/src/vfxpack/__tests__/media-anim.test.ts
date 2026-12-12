import { describe, expect, test } from "bun:test";
import {
	activeMediaAnimAtTime,
	mediaAnimDefaultSlotDuration,
	mediaAnimPackNativeDuration,
	mediaAnimPackTime,
	mediaAnimResolveSlotDuration,
	mediaAnimSpans,
} from "@/vfxpack/media-anim";

describe("mediaAnimDefaultSlotDuration", () => {
	test("combo defaults to clip duration", () => {
		expect(
			mediaAnimDefaultSlotDuration({
				phase: "combo",
				packNativeDurationSec: 0.5,
				clipDurationSec: 4.2,
			}),
		).toBe(4.2);
	});

	test("in/out default to pack native duration", () => {
		expect(
			mediaAnimDefaultSlotDuration({
				phase: "in",
				packNativeDurationSec: 0.5,
				clipDurationSec: 4.2,
			}),
		).toBe(0.5);
		expect(
			mediaAnimDefaultSlotDuration({
				phase: "out",
				packNativeDurationSec: 0.8,
				clipDurationSec: 4.2,
			}),
		).toBe(0.8);
	});
});

describe("mediaAnimResolveSlotDuration", () => {
	test("keeps existing duration when re-selecting the same pack", () => {
		expect(
			mediaAnimResolveSlotDuration({
				packId: "fade-in",
				existingSlot: { packId: "fade-in", durationSec: 2.4 },
				nativeDurationSec: 0.5,
			}),
		).toBe(2.4);
	});

	test("uses native duration when switching to a different pack", () => {
		expect(
			mediaAnimResolveSlotDuration({
				packId: "zoom-in",
				existingSlot: { packId: "fade-in", durationSec: 2.4 },
				nativeDurationSec: 0.5,
			}),
		).toBe(0.5);
	});

	test("explicit duration wins over existing and native", () => {
		expect(
			mediaAnimResolveSlotDuration({
				packId: "fade-in",
				explicitDurationSec: 1.2,
				existingSlot: { packId: "fade-in", durationSec: 2.4 },
				nativeDurationSec: 0.5,
			}),
		).toBe(1.2);
	});

	test("combo first assign uses clip-length native default", () => {
		expect(
			mediaAnimResolveSlotDuration({
				packId: "combo-fx",
				nativeDurationSec: mediaAnimDefaultSlotDuration({
					phase: "combo",
					packNativeDurationSec: 0.5,
					clipDurationSec: 6,
				}),
			}),
		).toBe(6);
	});
});

describe("mediaAnimPackNativeDuration", () => {
	test("uses manifest.duration when present", () => {
		expect(
			mediaAnimPackNativeDuration({
				pack: { manifest: { duration: 0.5 } as never },
			}),
		).toBe(0.5);
	});

	test("falls back to max timeline duration", () => {
		expect(
			mediaAnimPackNativeDuration({
				pack: {
					manifest: {
						timelines: [{ duration: 0.8 }, { duration: 1.2 }],
					} as never,
				},
			}),
		).toBe(1.2);
	});

	test("defaults to 1 when missing", () => {
		expect(mediaAnimPackNativeDuration({ pack: null })).toBe(1);
	});
});

describe("mediaAnimSpans", () => {
	test("combo uses assignment duration, not full clip", () => {
		const spans = mediaAnimSpans({
			clipDurationSec: 4,
			assignment: {
				combo: { packId: "c", durationSec: 1 },
			},
		});
		expect(spans.combo).toEqual([0, 1]);
		expect(spans.in).toBeNull();
		expect(spans.out).toBeNull();
	});

	test("combo clamps to clip length", () => {
		const spans = mediaAnimSpans({
			clipDurationSec: 2,
			assignment: {
				combo: { packId: "c", durationSec: 5 },
			},
		});
		expect(spans.combo).toEqual([0, 2]);
	});

	test("compresses overlapping in+out symmetrically", () => {
		const spans = mediaAnimSpans({
			clipDurationSec: 2,
			assignment: {
				in: { packId: "i", durationSec: 2 },
				out: { packId: "o", durationSec: 2 },
			},
		});
		expect(spans.in?.[0]).toBeCloseTo(0, 5);
		expect(spans.in?.[1]).toBeCloseTo(1, 5);
		expect(spans.out?.[0]).toBeCloseTo(1, 5);
		expect(spans.out?.[1]).toBeCloseTo(2, 5);
	});

	test("remaps pack time across a span", () => {
		expect(
			mediaAnimPackTime({
				localTimeSec: 0.5,
				span: [0, 1],
				packNativeDurationSec: 2,
			}),
		).toBeCloseTo(1, 5);
	});

	test("picks active slot by local time", () => {
		const active = activeMediaAnimAtTime({
			assignment: {
				in: { packId: "i", durationSec: 1 },
				out: { packId: "o", durationSec: 1 },
			},
			localTimeSec: 0.25,
			clipDurationSec: 3,
		});
		expect(active?.phase).toBe("in");
		expect(active?.slot.packId).toBe("i");
	});
});

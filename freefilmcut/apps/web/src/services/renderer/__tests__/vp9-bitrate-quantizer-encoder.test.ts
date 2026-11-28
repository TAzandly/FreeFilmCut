import { describe, expect, test } from "bun:test";
import {
	adjustVp9Quantizer,
	estimateInitialVp9Quantizer,
} from "../vp9-bitrate-quantizer-encoder";

describe("estimateInitialVp9Quantizer", () => {
	test("4K very_high starts with a low QP", () => {
		const qp = estimateInitialVp9Quantizer({
			bitrate: 75_000_000,
			width: 3840,
			height: 2160,
			fps: 30,
		});
		expect(qp).toBeLessThanOrEqual(16);
		expect(qp).toBeGreaterThanOrEqual(4);
	});

	test("1080p low uses a higher QP than 4K very_high", () => {
		const lowQp = estimateInitialVp9Quantizer({
			bitrate: 4_000_000,
			width: 1920,
			height: 1080,
			fps: 30,
		});
		const highQp = estimateInitialVp9Quantizer({
			bitrate: 75_000_000,
			width: 3840,
			height: 2160,
			fps: 30,
		});
		expect(lowQp).toBeGreaterThan(highQp);
	});
});

describe("adjustVp9Quantizer", () => {
	test("lowers QP when undershooting target bitrate", () => {
		expect(
			adjustVp9Quantizer({
				qp: 20,
				actualBps: 12_000_000,
				targetBps: 75_000_000,
			}),
		).toBe(16);
	});

	test("raises QP when overshooting target bitrate", () => {
		expect(
			adjustVp9Quantizer({
				qp: 12,
				actualBps: 120_000_000,
				targetBps: 75_000_000,
			}),
		).toBe(16);
	});

	test("clamps to VP9 QP range", () => {
		expect(
			adjustVp9Quantizer({
				qp: 1,
				actualBps: 1_000_000,
				targetBps: 75_000_000,
			}),
		).toBe(0);
		expect(
			adjustVp9Quantizer({
				qp: 62,
				actualBps: 200_000_000,
				targetBps: 75_000_000,
			}),
		).toBe(63);
	});
});

import { describe, expect, test } from "bun:test";
import {
	buildExportVideoConfig,
	EXPORT_CLARITY_BITRATE_BPS,
	listExportEncodeCandidates,
	resolveExportVideoBitrate,
	shouldPreferSoftwareEncode,
} from "../export-encode-config";

describe("resolveExportVideoBitrate", () => {
	test("1080p high is about 12 Mbps", () => {
		const bps = resolveExportVideoBitrate({
			width: 1920,
			height: 1080,
			quality: "high",
		});
		expect(bps).toBe(12_000_000);
	});

	test("1080p very_high is about 20 Mbps", () => {
		const bps = resolveExportVideoBitrate({
			width: 1920,
			height: 1080,
			quality: "very_high",
		});
		expect(bps).toBe(20_000_000);
	});

	test("4K high is about 45 Mbps", () => {
		const bps = resolveExportVideoBitrate({
			width: 3840,
			height: 2160,
			quality: "high",
		});
		expect(bps).toBeGreaterThanOrEqual(40_000_000);
		expect(bps).toBeLessThanOrEqual(50_000_000);
	});

	test("4K very_high is about 75 Mbps", () => {
		const bps = resolveExportVideoBitrate({
			width: 3840,
			height: 2160,
			quality: "very_high",
		});
		expect(bps).toBeGreaterThanOrEqual(70_000_000);
		expect(bps).toBeLessThanOrEqual(80_000_000);
	});
});

describe("listExportEncodeCandidates", () => {
	test("4K very_high MP4 uses software only, VP9 first", () => {
		const bitrate = resolveExportVideoBitrate({
			width: 3840,
			height: 2160,
			quality: "very_high",
		});
		const paths = listExportEncodeCandidates({ format: "mp4", bitrate });
		expect(paths[0]).toEqual({
			codec: "vp9",
			hardwareAcceleration: "prefer-software",
		});
		expect(
			paths.every((p) => p.hardwareAcceleration === "prefer-software"),
		).toBe(true);
	});

	test("low bitrate MP4 still prefers hardware AVC", () => {
		const paths = listExportEncodeCandidates({
			format: "mp4",
			bitrate: 4_000_000,
		});
		expect(paths[0]).toEqual({
			codec: "avc",
			hardwareAcceleration: "prefer-hardware",
		});
	});
});

describe("shouldPreferSoftwareEncode", () => {
	test("CapCut-like clarity targets use software preference helper", () => {
		expect(
			shouldPreferSoftwareEncode({ bitrate: EXPORT_CLARITY_BITRATE_BPS }),
		).toBe(true);
		expect(shouldPreferSoftwareEncode({ bitrate: 75_000_000 })).toBe(true);
		expect(shouldPreferSoftwareEncode({ bitrate: 8_000_000 })).toBe(false);
	});
});

describe("buildExportVideoConfig", () => {
	test("passes numeric bitrate with CBR", () => {
		const cfg = buildExportVideoConfig({
			codec: "vp9",
			bitrate: 75_000_000,
			hardwareAcceleration: "prefer-software",
		});
		expect(cfg.codec).toBe("vp9");
		expect(cfg.bitrate).toBe(75_000_000);
		expect(cfg.bitrateMode).toBe("constant");
		expect(cfg.hardwareAcceleration).toBe("prefer-software");
		expect(cfg.latencyMode).toBe("quality");
		expect(cfg.keyFrameInterval).toBe(2);
	});
});

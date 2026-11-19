import { describe, expect, test } from "bun:test";
import { QUALITY_HIGH } from "mediabunny";
import {
	buildPreferredExportVideoConfig,
	buildSoftwareExportVideoConfig,
} from "../export-encode-config";

describe("export-encode-config", () => {
	test("preferred asks for hardware + quality latency + ~2s keyframes", () => {
		const cfg = buildPreferredExportVideoConfig({
			codec: "avc",
			bitrate: QUALITY_HIGH,
			fpsFloat: 30,
		});
		expect(cfg.codec).toBe("avc");
		expect(cfg.hardwareAcceleration).toBe("prefer-hardware");
		expect(cfg.latencyMode).toBe("quality");
		expect(cfg.keyFrameInterval).toBe(2);
	});

	test("software fallback omits prefer-hardware", () => {
		const cfg = buildSoftwareExportVideoConfig({
			codec: "avc",
			bitrate: QUALITY_HIGH,
			fpsFloat: 30,
		});
		expect(cfg.hardwareAcceleration).toBe("no-preference");
		expect(cfg.keyFrameInterval).toBeUndefined();
	});
});
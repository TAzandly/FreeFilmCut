import type { Quality, VideoEncodingConfig } from "mediabunny";

type Codec = "avc" | "vp9";

export function buildPreferredExportVideoConfig({
	codec,
	bitrate,
	fpsFloat: _fpsFloat,
}: {
	codec: Codec;
	bitrate: number | Quality;
	fpsFloat: number;
}): VideoEncodingConfig {
	return {
		codec,
		bitrate,
		hardwareAcceleration: "prefer-hardware",
		latencyMode: "quality",
		keyFrameInterval: 2,
	};
}

export function buildSoftwareExportVideoConfig({
	codec,
	bitrate,
}: {
	codec: Codec;
	bitrate: number | Quality;
	fpsFloat?: number;
}): VideoEncodingConfig {
	return {
		codec,
		bitrate,
		hardwareAcceleration: "no-preference",
	};
}
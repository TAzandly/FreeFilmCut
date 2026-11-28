import { canEncodeVideo, type VideoEncodingConfig } from "mediabunny";
import type { ExportFormat, ExportQuality } from "@/export";

export type ExportVideoCodec = "avc" | "hevc" | "vp9";

type HardwareAcceleration = NonNullable<
	VideoEncodingConfig["hardwareAcceleration"]
>;

/** 1080p baseline Mbps for CapCut-like clarity (not mediabunny Quality factors). */
const EXPORT_BITRATE_BASE_1080P_BPS: Record<ExportQuality, number> = {
	low: 4_000_000,
	medium: 8_000_000,
	high: 12_000_000,
	very_high: 20_000_000,
};

const REF_1080P_PIXELS = 1920 * 1080;

/**
 * High CapCut-like targets. Windows AVC/HEVC hardware often ignores these and
 * lands near ~4–8 Mbps — prefer software (VP9) so the numeric bitrate sticks.
 */
export const EXPORT_CLARITY_BITRATE_BPS = 12_000_000;

/**
 * Explicit H.264/HEVC/VP9 target bitrate from export size + quality tier.
 * WebCodecs has no CRF; CapCut-like clarity needs numeric bps.
 */
export function resolveExportVideoBitrate({
	width,
	height,
	quality,
}: {
	width: number;
	height: number;
	quality: ExportQuality;
}): number {
	const w = Math.max(1, Math.round(width));
	const h = Math.max(1, Math.round(height));
	const base = EXPORT_BITRATE_BASE_1080P_BPS[quality];
	const scale = Math.pow((w * h) / REF_1080P_PIXELS, 0.95);
	return Math.ceil((base * scale) / 1000) * 1000;
}

export type ExportEncodePath = {
	codec: ExportVideoCodec;
	hardwareAcceleration: HardwareAcceleration;
};

/**
 * Candidate encoders for the target bitrate.
 * Clarity targets: software only — HW HEVC/AVC on Windows ignore high bps.
 */
export function listExportEncodeCandidates({
	format,
	bitrate,
}: {
	format: ExportFormat;
	bitrate: number;
}): ExportEncodePath[] {
	const clarity = bitrate >= EXPORT_CLARITY_BITRATE_BPS;

	if (format === "webm") {
		return clarity
			? [
					{ codec: "vp9", hardwareAcceleration: "prefer-software" },
					{ codec: "vp9", hardwareAcceleration: "no-preference" },
				]
			: [
					{ codec: "vp9", hardwareAcceleration: "prefer-hardware" },
					{ codec: "vp9", hardwareAcceleration: "prefer-software" },
				];
	}

	if (clarity) {
		// VP9 software tracks bitrate; keep AVC/HEVC software as fallbacks.
		// Do not offer prefer-hardware — it reports supported then ~6 Mbps.
		return [
			{ codec: "vp9", hardwareAcceleration: "prefer-software" },
			{ codec: "avc", hardwareAcceleration: "prefer-software" },
			{ codec: "hevc", hardwareAcceleration: "prefer-software" },
		];
	}

	return [
		{ codec: "avc", hardwareAcceleration: "prefer-hardware" },
		{ codec: "avc", hardwareAcceleration: "prefer-software" },
	];
}

/**
 * Pick an encoder path that can actually honor the requested bitrate.
 */
export async function resolveExportEncodePath({
	format,
	width,
	height,
	bitrate,
	fpsFloat: _fpsFloat,
}: {
	format: ExportFormat;
	width: number;
	height: number;
	bitrate: number;
	fpsFloat: number;
}): Promise<ExportEncodePath> {
	const candidates = listExportEncodeCandidates({ format, bitrate });

	for (const candidate of candidates) {
		const ok = await canEncodeVideo(candidate.codec, {
			width,
			height,
			bitrate,
			bitrateMode: "constant",
			hardwareAcceleration: candidate.hardwareAcceleration,
			latencyMode: "quality",
		});
		if (ok) return candidate;
	}

	return format === "webm"
		? { codec: "vp9", hardwareAcceleration: "prefer-software" }
		: { codec: "vp9", hardwareAcceleration: "prefer-software" };
}

export function buildExportVideoConfig({
	codec,
	bitrate,
	hardwareAcceleration,
}: {
	codec: ExportVideoCodec;
	bitrate: number;
	hardwareAcceleration: HardwareAcceleration;
	fpsFloat?: number;
}): VideoEncodingConfig {
	return {
		codec,
		bitrate,
		bitrateMode: "constant",
		hardwareAcceleration,
		latencyMode: "quality",
		keyFrameInterval: 2,
	};
}

/** @deprecated Prefer {@link listExportEncodeCandidates}. */
export function shouldPreferSoftwareEncode({
	bitrate,
}: {
	bitrate: number;
}): boolean {
	return bitrate >= EXPORT_CLARITY_BITRATE_BPS;
}

/** @deprecated Prefer {@link buildExportVideoConfig}. */
export function buildPreferredExportVideoConfig({
	codec,
	bitrate,
}: {
	codec: ExportVideoCodec;
	bitrate: number;
	fpsFloat: number;
}): VideoEncodingConfig {
	return buildExportVideoConfig({
		codec,
		bitrate,
		hardwareAcceleration: shouldPreferSoftwareEncode({ bitrate })
			? "prefer-software"
			: "prefer-hardware",
	});
}

/** @deprecated Prefer {@link buildExportVideoConfig}. */
export function buildSoftwareExportVideoConfig({
	codec,
	bitrate,
}: {
	codec: ExportVideoCodec;
	bitrate: number;
	fpsFloat?: number;
}): VideoEncodingConfig {
	return buildExportVideoConfig({
		codec,
		bitrate,
		hardwareAcceleration: "prefer-software",
	});
}

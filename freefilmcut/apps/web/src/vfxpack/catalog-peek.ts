import { unzipSync } from "fflate";
import { resolveVfxPackDurationSeconds } from "@/vfxpack/duration";
import { normalizeVfxPackType } from "@/vfxpack/pack-placement";
import type { VfxManifest } from "@/vfxpack/types";

function normalizeZipPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function stripPackPrefix(path: string): string {
	const normalized = normalizeZipPath(path);
	if (normalized === "pack" || normalized.startsWith("pack/")) {
		return normalized.slice("pack/".length);
	}
	return normalized;
}

function decodeText(bytes: Uint8Array): string {
	return new TextDecoder("utf-8").decode(bytes);
}

function guessImageMime(path: string): string {
	const lower = path.toLowerCase();
	if (lower.endsWith(".png")) return "image/png";
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
	if (lower.endsWith(".webp")) return "image/webp";
	if (lower.endsWith(".gif")) return "image/gif";
	return "application/octet-stream";
}

export type PackCatalogPeek = {
	id: string;
	displayName: string;
	type: string;
	version: string;
	posterPath: string | null;
	hoverPath: string | null;
	posterBytes: Uint8Array | null;
	hoverBytes: Uint8Array | null;
	phase: string | null;
	durationSec: number | null;
};

/**
 * Unzip just enough of a .vfxpack to build a catalog row (manifest + preview images).
 * Does not allocate object URLs for every media file.
 */
export async function peekVfxPackCatalog({
	file,
}: {
	file: Blob;
}): Promise<PackCatalogPeek> {
	const buffer = new Uint8Array(await file.arrayBuffer());
	let unzipped: Record<string, Uint8Array>;
	try {
		unzipped = unzipSync(buffer);
	} catch (error) {
		throw new Error(
			`Failed to unzip vfxpack: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
	}

	const files = new Map<string, Uint8Array>();
	for (const [rawPath, bytes] of Object.entries(unzipped)) {
		const rel = stripPackPrefix(rawPath);
		if (!rel || rel.endsWith("/")) continue;
		files.set(rel, bytes);
	}

	const manifestKey =
		[...files.keys()].find(
			(k) => k === "manifest.json" || k.endsWith("/manifest.json"),
		) ?? null;
	if (!manifestKey) {
		throw new Error("vfxpack missing manifest.json");
	}

	const manifest = JSON.parse(
		decodeText(files.get(manifestKey)!),
	) as VfxManifest;
	if (!manifest?.id) {
		throw new Error("vfxpack manifest missing id");
	}

	const posterPath =
		typeof manifest.preview?.poster === "string" && manifest.preview.poster
			? String(manifest.preview.poster)
			: null;
	const hoverPath =
		typeof manifest.preview?.hover === "string" && manifest.preview.hover
			? String(manifest.preview.hover)
			: null;

	const posterBytes =
		posterPath && files.has(posterPath)
			? files.get(posterPath)!.slice()
			: null;
	const hoverBytes =
		hoverPath && files.has(hoverPath) ? files.get(hoverPath)!.slice() : null;

	const textAnim = (manifest as { textAnim?: { category?: string } }).textAnim;
	const phaseRaw =
		typeof manifest.phase === "string"
			? manifest.phase
			: typeof textAnim?.category === "string"
				? textAnim.category
				: null;
	const motionDur = (
		manifest as { motion?: { duration?: number }; duration?: number }
	).motion?.duration;
	const durationSec =
		typeof motionDur === "number" && motionDur > 0
			? motionDur
			: resolveVfxPackDurationSeconds({ manifest });

	return {
		id: manifest.id,
		displayName: manifest.displayName || manifest.id,
		type: normalizeVfxPackType(manifest.type),
		version: String(manifest.version || "1"),
		posterPath,
		hoverPath,
		posterBytes,
		hoverBytes,
		phase: phaseRaw,
		durationSec,
	};
}

export function blobUrlFromPeekBytes({
	bytes,
	pathHint,
}: {
	bytes: Uint8Array;
	pathHint: string;
}): string {
	const copy = bytes.slice();
	const blob = new Blob([copy], { type: guessImageMime(pathHint) });
	return URL.createObjectURL(blob);
}

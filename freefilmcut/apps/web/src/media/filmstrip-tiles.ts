import type { RetimeConfig } from "@/timeline";
import { getMappedSourceTime } from "@/retime";

/** ~30fps grid so nearby tiles share cache entries. */
export const FILMSTRIP_SOURCE_QUANTUM_SEC = 1 / 30;

export function quantizeFilmstripSourceSec(sourceSec: number): number {
	const q = FILMSTRIP_SOURCE_QUANTUM_SEC;
	return Math.max(0, Math.round(sourceSec / q) * q);
}

export function filmstripTileCount({
	clipWidthPx,
	tileWidthPx,
}: {
	clipWidthPx: number;
	tileWidthPx: number;
}): number {
	const tw = Math.max(1, tileWidthPx);
	return Math.max(0, Math.ceil(Math.max(0, clipWidthPx) / tw));
}

/**
 * Source media seconds for the center of tile `tileIndex` (0-based from clip left).
 */
export function filmstripTileSourceSec({
	tileIndex,
	tileWidthPx,
	pixelsPerSecond,
	clipDurationSec,
	trimStartSec,
	retime,
	reversed = false,
}: {
	tileIndex: number;
	tileWidthPx: number;
	pixelsPerSecond: number;
	clipDurationSec: number;
	trimStartSec: number;
	retime?: RetimeConfig;
	reversed?: boolean;
}): number {
	const pps = Math.max(1e-6, pixelsPerSecond);
	const centerPx = (tileIndex + 0.5) * Math.max(1, tileWidthPx);
	const clipLocalSec = Math.max(
		0,
		Math.min(clipDurationSec, centerPx / pps),
	);
	return getMappedSourceTime({
		clipTime: clipLocalSec,
		clipDuration: clipDurationSec,
		trimStart: trimStartSec,
		retime,
		reversed,
	});
}

/**
 * Half-open tile index range [start, end) overlapping [visibleLeftPx, visibleRightPx)
 * in clip-local pixels.
 */
export function visibleFilmstripTileRange({
	clipWidthPx,
	tileWidthPx,
	visibleLeftPx,
	visibleRightPx,
}: {
	clipWidthPx: number;
	tileWidthPx: number;
	visibleLeftPx: number;
	visibleRightPx: number;
}): { start: number; end: number } {
	const tw = Math.max(1, tileWidthPx);
	const total = filmstripTileCount({ clipWidthPx, tileWidthPx: tw });
	if (total === 0 || visibleRightPx <= visibleLeftPx) {
		return { start: 0, end: 0 };
	}
	const left = Math.max(0, visibleLeftPx);
	const right = Math.min(clipWidthPx, visibleRightPx);
	if (right <= left) {
		return { start: 0, end: 0 };
	}
	const start = Math.min(total, Math.max(0, Math.floor(left / tw)));
	const end = Math.min(total, Math.max(start, Math.ceil(right / tw)));
	return { start, end };
}

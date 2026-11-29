import type { QuadTransformDescriptor } from "./types";

/**
 * Clip-anim RTs match media pixels, not project canvas. Cap GPU size.
 * NLE order: beauty → correction/grade → pack (this RT as uInput) → transform.
 */
export const CLIP_ANIM_RT_MAX_EDGE = 2048;

export function clipAnimRtSize({
	sourceWidth,
	sourceHeight,
	maxEdge = CLIP_ANIM_RT_MAX_EDGE,
}: {
	sourceWidth: number;
	sourceHeight: number;
	maxEdge?: number;
}): { width: number; height: number } {
	const sw = Math.max(1, sourceWidth);
	const sh = Math.max(1, sourceHeight);
	const scale = Math.min(1, maxEdge / Math.max(sw, sh));
	return {
		width: Math.max(1, Math.round(sw * scale)),
		height: Math.max(1, Math.round(sh * scale)),
	};
}

/** Fill a clip-sized RT with the source (no NLE placement). */
export function clipAnimFillQuad({
	rtWidth,
	rtHeight,
	flipX = false,
	flipY = false,
}: {
	rtWidth: number;
	rtHeight: number;
	flipX?: boolean;
	flipY?: boolean;
}): QuadTransformDescriptor {
	return {
		centerX: rtWidth / 2,
		centerY: rtHeight / 2,
		width: rtWidth,
		height: rtHeight,
		rotationDegrees: 0,
		flipX,
		flipY,
	};
}

/**
 * Pack output is a GPU attachment (v=0 = bottom). Compositor layer maps use
 * upload-style sampling (flipY=false → v=0 = top). XOR NLE flipY so user flip
 * still applies.
 */
export function clipAnimPlaceTransform(
	transform: QuadTransformDescriptor,
): QuadTransformDescriptor {
	return { ...transform, flipY: !transform.flipY };
}

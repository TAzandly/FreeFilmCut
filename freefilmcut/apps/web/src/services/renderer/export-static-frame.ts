import type { FrameItemDescriptor } from "./compositor/types";

/**
 * True only when every item is still imagery / static flower text with no
 * time-varying drivers. Any doubt → false (must re-composite).
 */
export function frameDescriptorIsStatic({
	items,
}: {
	items: FrameItemDescriptor[];
}): boolean {
	if (!items.length) return true;
	for (const item of items) {
		if (item.type === "transition" || item.type === "sceneEffect") {
			return false;
		}
		if (item.type === "layer") {
			// Video / unknown → not static. Only explicit stills.
			if (item.sourceIsStatic !== true) return false;
			if (item.mediaAnims) return false;
			if (item.beauty) return false;
			continue;
		}
		if (item.type === "flowerText") {
			if (
				item.textAnims &&
				(item.textAnims.in || item.textAnims.out || item.textAnims.loop)
			) {
				return false;
			}
			const players = item.props?.textTemplateMediaPlayers;
			if (Array.isArray(players) && players.length > 0) return false;
			continue;
		}
		return false;
	}
	return true;
}

/**
 * Content identity for static-frame reuse. Null when the frame is not static.
 * Includes hashes / texture ids / transforms so layout changes force re-render.
 */
export function staticFrameContentKey({
	items,
}: {
	items: FrameItemDescriptor[];
}): string | null {
	if (!frameDescriptorIsStatic({ items })) return null;
	const parts: string[] = [];
	for (const item of items) {
		if (item.type === "layer") {
			parts.push(
				`L:${item.textureId}:${item.opacity}:${item.transform.centerX},${item.transform.centerY},${item.transform.width},${item.transform.height},${item.transform.rotationDegrees},${item.transform.flipX},${item.transform.flipY}`,
			);
		} else if (item.type === "flowerText") {
			parts.push(
				`F:${item.elementId}:${item.contentHash}:${item.opacity}`,
			);
		}
	}
	return parts.join("|");
}

/** Opt out: `window.__exportReuseStaticFrames = false`. Default on for export. */
export function isExportStaticReuseEnabled(): boolean {
	if (typeof window === "undefined") return true;
	const flag = (
		window as Window & { __exportReuseStaticFrames?: boolean }
	).__exportReuseStaticFrames;
	if (flag === false) return false;
	return true;
}

declare global {
	interface Window {
		/** Set `false` to disable static-frame reuse during browser export. */
		__exportReuseStaticFrames?: boolean;
	}
}

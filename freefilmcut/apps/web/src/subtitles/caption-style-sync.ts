import type { ParamValues } from "@/params";
import type { SceneTracks, TextElement, TimelineElement } from "@/timeline";
import { findTrackInSceneTracks } from "@/timeline";

export type ElementUpdateEntry = {
	trackId: string;
	elementId: string;
	patch: Partial<TimelineElement>;
};

const TIMING_OR_IDENTITY_KEYS = new Set([
	"id",
	"name",
	"startTime",
	"duration",
	"trimStart",
	"trimEnd",
]);

const CAPTION_NAME_RE = /^Caption\s+\d+/i;

export function isAutoCaptionTextElement({
	element,
}: {
	element: TimelineElement;
}): element is TextElement {
	if (element.type !== "text") return false;
	if (
		typeof element.captionStyleGroupId === "string" &&
		element.captionStyleGroupId.length > 0
	) {
		return true;
	}
	return CAPTION_NAME_RE.test(element.name);
}

function sameCaptionBatch({
	source,
	sibling,
}: {
	source: TextElement;
	sibling: TextElement;
}): boolean {
	const sourceGroup =
		typeof source.captionStyleGroupId === "string" &&
		source.captionStyleGroupId.length > 0
			? source.captionStyleGroupId
			: null;
	const siblingGroup =
		typeof sibling.captionStyleGroupId === "string" &&
		sibling.captionStyleGroupId.length > 0
			? sibling.captionStyleGroupId
			: null;

	if (sourceGroup && siblingGroup) {
		return sourceGroup === siblingGroup;
	}
	// Legacy auto-captions (before captionStyleGroupId): same track + Caption N names.
	if (!sourceGroup && !siblingGroup) {
		return (
			CAPTION_NAME_RE.test(source.name) && CAPTION_NAME_RE.test(sibling.name)
		);
	}
	return false;
}

/** True when the patch changes style-like fields (not only content/timing). */
export function isCaptionStyleRelevantPatch({
	patch,
}: {
	patch: Partial<TimelineElement>;
}): boolean {
	for (const key of Object.keys(patch) as Array<keyof TimelineElement>) {
		if (key === "params") continue;
		if (TIMING_OR_IDENTITY_KEYS.has(key)) continue;
		return true;
	}

	const params = patch.params;
	if (!params || typeof params !== "object") {
		return false;
	}
	return Object.keys(params).some((key) => key !== "content");
}

/** Drop content + timing so sibling cues keep their own text and schedule. */
export function stylePatchWithoutContent({
	patch,
}: {
	patch: Partial<TimelineElement>;
}): Partial<TimelineElement> | null {
	const next: Partial<TimelineElement> = {};

	for (const [key, value] of Object.entries(patch)) {
		if (TIMING_OR_IDENTITY_KEYS.has(key)) continue;
		if (key === "params") continue;
		(next as Record<string, unknown>)[key] = value;
	}

	if (patch.params && typeof patch.params === "object") {
		const { content: _content, ...rest } = patch.params as ParamValues & {
			content?: unknown;
		};
		if (Object.keys(rest).length > 0) {
			next.params = rest;
		}
	}

	if (Object.keys(next).length === 0) {
		return null;
	}
	return next;
}

/**
 * Preview overlay shallow-replaces `params`, so sibling patches must carry that
 * cue's own `content` or the text is wiped on commit.
 */
export function stylePatchForSibling({
	stylePatch,
	sibling,
}: {
	stylePatch: Partial<TimelineElement>;
	sibling: TextElement;
}): Partial<TimelineElement> {
	if (!stylePatch.params) {
		return stylePatch;
	}
	return {
		...stylePatch,
		params: {
			...stylePatch.params,
			content: sibling.params.content,
		},
	};
}

/**
 * When an auto-caption cue is style-edited, mirror the style patch onto other
 * cues on the same track in the same caption batch.
 */
export function expandCaptionStyleSyncUpdates({
	tracks,
	updates,
}: {
	tracks: SceneTracks;
	updates: ElementUpdateEntry[];
}): ElementUpdateEntry[] {
	if (updates.length === 0) return updates;

	const seen = new Set(
		updates.map((update) => `${update.trackId}:${update.elementId}`),
	);
	const extras: ElementUpdateEntry[] = [];

	for (const update of updates) {
		if (!isCaptionStyleRelevantPatch({ patch: update.patch })) {
			continue;
		}

		const track = findTrackInSceneTracks({
			tracks,
			trackId: update.trackId,
		});
		if (!track || track.type !== "text") {
			continue;
		}

		const source = track.elements.find(
			(element) => element.id === update.elementId,
		);
		if (!source || !isAutoCaptionTextElement({ element: source })) {
			continue;
		}

		const stylePatch = stylePatchWithoutContent({ patch: update.patch });
		if (!stylePatch) {
			continue;
		}

		for (const sibling of track.elements) {
			if (sibling.id === source.id) continue;
			if (sibling.type !== "text") continue;
			if (!sameCaptionBatch({ source, sibling })) continue;

			const key = `${track.id}:${sibling.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			extras.push({
				trackId: track.id,
				elementId: sibling.id,
				patch: stylePatchForSibling({ stylePatch, sibling }),
			});
		}
	}

	if (extras.length === 0) {
		return updates;
	}
	return [...updates, ...extras];
}

/** Same expansion for previewElements / commitElements (`updates` field name). */
export function expandCaptionStyleSyncPreviewUpdates({
	tracks,
	updates,
}: {
	tracks: SceneTracks;
	updates: readonly {
		trackId: string;
		elementId: string;
		updates: Partial<TimelineElement>;
	}[];
}): Array<{
	trackId: string;
	elementId: string;
	updates: Partial<TimelineElement>;
}> {
	const asPatches = expandCaptionStyleSyncUpdates({
		tracks,
		updates: updates.map((entry) => ({
			trackId: entry.trackId,
			elementId: entry.elementId,
			patch: entry.updates,
		})),
	});
	return asPatches.map((entry) => ({
		trackId: entry.trackId,
		elementId: entry.elementId,
		updates: entry.patch,
	}));
}

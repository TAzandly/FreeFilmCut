import {
	AddTrackCommand,
	BatchCommand,
	InsertElementCommand,
	RemoveTrackCommand,
} from "@/commands";
import type { EditorCore } from "@/core";
import { buildCaptionCuesFromTokens } from "@/smart-cut/captions-from-tokens";
import {
	getContiguousMediaChain,
	getMediaChainDurationSec,
	virtualLocalSecToTimelineTicks,
} from "@/smart-cut/media-chain";
import type { SmartCutToken } from "@/smart-cut/types";
import { buildSubtitleTextElement } from "@/subtitles/build-subtitle-text-element";
import type {
	CaptionChunk,
	TranscriptionSegment,
} from "@/transcription/types";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * Prefer ASR segments only when they still fit the current token timeline
 * (after deletes, stale original segments must not be used).
 */
function segmentsForCurrentTimeline({
	tokens,
	segments,
}: {
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
}): TranscriptionSegment[] | null {
	if (!segments || segments.length === 0) return null;

	const wordEnds = tokens
		.filter((token): token is Extract<SmartCutToken, { kind: "word" }> =>
			token.kind === "word",
		)
		.map((token) => token.end);
	if (wordEnds.length === 0) return null;

	const tokenEnd = Math.max(...wordEnds);
	const segmentEnd = Math.max(...segments.map((segment) => segment.end));
	// Stale pre-delete ASR spans past the remapped clip.
	if (segmentEnd > tokenEnd + 0.35) {
		return null;
	}
	return segments;
}

function cuesToAbsoluteChunks({
	editor,
	trackId,
	elementId,
	mediaId,
	tokens,
	segments,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	mediaId: string;
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
}): CaptionChunk[] {
	const track = editor.timeline.getTrackById({ trackId });
	if (!track) return [];

	const chain = getContiguousMediaChain({ track, mediaId, elementId });
	if (chain.length === 0) return [];

	const chainDurationSec = getMediaChainDurationSec({ chain });
	const activeSegments = segmentsForCurrentTimeline({ tokens, segments });
	const cues = buildCaptionCuesFromTokens({
		tokens,
		segments: activeSegments,
	});
	const chunks: CaptionChunk[] = [];
	let globalEndSec = 0;

	for (const cue of cues) {
		if (cue.localStartSec >= chainDurationSec - 1e-3) {
			continue;
		}
		const localEndSec = Math.min(cue.localEndSec, chainDurationSec);
		if (localEndSec <= cue.localStartSec + 1e-3) {
			continue;
		}

		const startTicks = virtualLocalSecToTimelineTicks({
			chain,
			localSec: cue.localStartSec,
		});
		const endTicks = virtualLocalSecToTimelineTicks({
			chain,
			localSec: localEndSec,
		});
		if (startTicks === null || endTicks === null) continue;
		if (endTicks <= startTicks) continue;

		const rawStart = startTicks / TICKS_PER_SECOND;
			const rawEnd = endTicks / TICKS_PER_SECOND;
			// Clamp start so cues never overlap, but keep the intended end —
			// using rawEnd-rawStart here used to stretch cues and cascade drift.
			const startTime = Math.max(rawStart, globalEndSec);
			if (rawEnd <= startTime + 1e-3) {
				continue;
			}
			const duration = Math.max(0.05, rawEnd - startTime);
			chunks.push({ text: cue.text, startTime, duration });
			globalEndSec = startTime + duration;
	}

	return chunks;
}

/**
 * Replace (or create) the smart-cut caption text track from current tokens.
 * Returns the new track id, or null if there was nothing to insert.
 */
export function syncSmartCutCaptions({
	editor,
	trackId,
	elementId,
	mediaId,
	tokens,
	segments,
	previousCaptionTrackId,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	mediaId: string;
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
	previousCaptionTrackId: string | null;
}): string | null {
	const captions = cuesToAbsoluteChunks({
		editor,
		trackId,
		elementId,
		mediaId,
		tokens,
		segments,
	});

	const commands = [];

	if (previousCaptionTrackId) {
		const existing = editor.timeline.getTrackById({
			trackId: previousCaptionTrackId,
		});
		if (existing) {
			commands.push(new RemoveTrackCommand(previousCaptionTrackId));
		}
	}

	if (captions.length === 0) {
		if (commands.length > 0) {
			editor.command.execute({
				command:
					commands.length === 1
						? commands[0]!
						: new BatchCommand(commands),
			});
		}
		return null;
	}

	const addTrackCommand = new AddTrackCommand({ type: "text", index: 0 });
	const captionTrackId = addTrackCommand.getTrackId();
	const canvasSize = editor.project.getActive().settings.canvasSize;
	const captionStyleGroupId = crypto.randomUUID();
	const insertCommands = captions.map(
		(caption, index) =>
			new InsertElementCommand({
				placement: { mode: "explicit", trackId: captionTrackId },
				element: buildSubtitleTextElement({
					index,
					caption,
					canvasSize,
					captionStyleGroupId,
				}),
			}),
	);

	editor.command.execute({
		command: new BatchCommand([
			...commands,
			addTrackCommand,
			...insertCommands,
		]),
	});

	return captionTrackId;
}

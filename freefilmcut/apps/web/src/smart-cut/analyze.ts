import type { EditorCore } from "@/core";
import { buildTranscript } from "@/smart-cut/build-transcript";
import {
	extractClipAudioForTranscription,
	hasNonDefaultRetime,
} from "@/smart-cut/extract-clip-audio";
import type { SmartCutParagraph, SmartCutToken } from "@/smart-cut/types";
import { transcriptionService } from "@/services/transcription/service";
import type { TranscriptionProgress } from "@/transcription/types";
import type { TimelineElement } from "@/timeline";

type CachedAnalysis = {
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
};

const analysisCache = new Map<string, CachedAnalysis>();

export function analysisCacheKey({
	mediaId,
	trimKey,
}: {
	mediaId: string;
	trimKey: string;
}): string {
	return `${mediaId}:${trimKey}`;
}

export function getCachedAnalysis(cacheKey: string): CachedAnalysis | undefined {
	return analysisCache.get(cacheKey);
}

export function setCachedAnalysis(
	cacheKey: string,
	analysis: CachedAnalysis,
): void {
	analysisCache.set(cacheKey, analysis);
}

function getUploadMediaId(element: TimelineElement): string | null {
	if (
		(element.type === "video" || element.type === "audio") &&
		"mediaId" in element &&
		typeof element.mediaId === "string"
	) {
		return element.mediaId;
	}
	return null;
}

export async function analyzeSelectedClip({
	editor,
	trackId,
	elementId,
	onProgress,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	onProgress?: (p: TranscriptionProgress) => void;
}): Promise<{ tokens: SmartCutToken[]; paragraphs: SmartCutParagraph[] }> {
	const track = editor.timeline.getTrackById({ trackId });
	const element = track?.elements.find((el) => el.id === elementId);
	if (!element || (element.type !== "video" && element.type !== "audio")) {
		throw new Error("Select a video or audio clip");
	}
	if (hasNonDefaultRetime({ element })) {
		throw new Error("Smart cut does not support retimed clips yet");
	}

	const mediaId = getUploadMediaId(element);
	if (!mediaId) {
		throw new Error("Selected clip has no media asset");
	}

	const mediaAsset = editor.media
		.getAssets()
		.find((asset) => asset.id === mediaId);
	if (!mediaAsset) {
		throw new Error("Media asset not found");
	}

	const { samples } = await extractClipAudioForTranscription({
		mediaAsset,
		trimStartTicks: element.trimStart,
		durationTicks: element.duration,
	});

	const result = await transcriptionService.transcribe({
		audioData: samples,
		language: "auto",
		wordTimestamps: true,
		onProgress,
	});

	const words =
		result.words && result.words.length > 0
			? result.words
			: (result.segments ?? []).map((segment) => ({
					text: segment.text,
					start: segment.start,
					end: segment.end,
				}));

	return buildTranscript({ words });
}
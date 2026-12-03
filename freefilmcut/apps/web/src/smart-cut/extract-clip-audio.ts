import type { RetimeConfig } from "@/timeline";
import { isCurveRetime } from "@/retime/curve";
import type { MediaAsset } from "@/media/types";
import {
	createAudioContext,
	resolveAudioBufferForAsset,
} from "@/media/audio";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "@/transcription/audio";
import { TICKS_PER_SECOND } from "@/wasm";

export function hasNonDefaultRetime({
	element,
}: {
	element: { retime?: RetimeConfig };
}): boolean {
	const retime = element.retime;
	if (!retime) return false;
	if (retime.rate !== 1) return true;
	if (isCurveRetime({ retime })) return true;
	return Array.isArray(retime.keys) && retime.keys.length > 0;
}

export interface ExtractClipAudioForTranscriptionParams {
	mediaAsset: MediaAsset;
	trimStartTicks: number;
	durationTicks: number;
}

export interface ExtractedClipAudio {
	samples: Float32Array;
	durationSec: number;
}

async function resampleMonoSliceToSampleRate({
	monoSamples,
	sourceSampleRate,
	targetSampleRate,
}: {
	monoSamples: Float32Array;
	sourceSampleRate: number;
	targetSampleRate: number;
}): Promise<Float32Array> {
	if (monoSamples.length === 0) {
		return new Float32Array(0);
	}

	const outputLength = Math.max(
		1,
		Math.ceil(monoSamples.length * (targetSampleRate / sourceSampleRate)),
	);
	const offlineContext = new OfflineAudioContext(
		1,
		outputLength,
		targetSampleRate,
	);
	const audioContext = createAudioContext();
	const sourceBuffer = audioContext.createBuffer(
		1,
		monoSamples.length,
		sourceSampleRate,
	);
	sourceBuffer.copyToChannel(monoSamples, 0);
	const sourceNode = offlineContext.createBufferSource();
	sourceNode.buffer = sourceBuffer;
	sourceNode.connect(offlineContext.destination);
	sourceNode.start(0);
	const rendered = await offlineContext.startRendering();
	return rendered.getChannelData(0).slice();
}

function sliceBufferToMono({
	buffer,
	trimStartSec,
	durationSec,
}: {
	buffer: AudioBuffer;
	trimStartSec: number;
	durationSec: number;
}): { mono: Float32Array; sourceSampleRate: number } {
	const sourceSampleRate = buffer.sampleRate;
	const startSample = Math.max(
		0,
		Math.min(buffer.length, Math.round(trimStartSec * sourceSampleRate)),
	);
	const requestedLength = Math.round(durationSec * sourceSampleRate);
	const endSample = Math.min(buffer.length, startSample + requestedLength);
	const length = Math.max(0, endSample - startSample);

	const mono = new Float32Array(length);
	const channelCount = buffer.numberOfChannels;
	for (let i = 0; i < length; i++) {
		let sum = 0;
		for (let channel = 0; channel < channelCount; channel++) {
			sum += buffer.getChannelData(channel)[startSample + i];
		}
		mono[i] = channelCount > 0 ? sum / channelCount : 0;
	}

	return { mono, sourceSampleRate };
}

export async function extractClipAudioForTranscription({
	mediaAsset,
	trimStartTicks,
	durationTicks,
}: ExtractClipAudioForTranscriptionParams): Promise<ExtractedClipAudio> {
	if (durationTicks <= 0) {
		throw new Error("Clip has no duration to transcribe");
	}

	const audioContext = createAudioContext();
	const buffer = await resolveAudioBufferForAsset({
		asset: mediaAsset,
		audioContext,
	});
	if (!buffer || buffer.length === 0) {
		throw new Error("Selected clip has no audio track");
	}

	const trimStartSec = trimStartTicks / TICKS_PER_SECOND;
	const durationSec = durationTicks / TICKS_PER_SECOND;
	const { mono, sourceSampleRate } = sliceBufferToMono({
		buffer,
		trimStartSec,
		durationSec,
	});

	if (mono.length === 0) {
		throw new Error("Selected clip has no audio in the trim range");
	}

	const samples = await resampleMonoSliceToSampleRate({
		monoSamples: mono,
		sourceSampleRate,
		targetSampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	});

	return {
		samples,
		durationSec: samples.length / DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	};
}
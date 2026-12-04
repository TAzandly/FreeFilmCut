import type {
	TranscriptionLanguage,
	TranscriptionResult,
	TranscriptionProgress,
	TranscriptionModelId,
} from "@/transcription/types";
import {
	DEFAULT_TRANSCRIPTION_MODEL,
	TRANSCRIPTION_MODELS,
} from "@/transcription/models";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "@/transcription/audio";
import { encodePcmFloat32ToWavBlob } from "./encode-wav";
import { ensureAsrServerWithProgress } from "./ensure-server";
import { localHealth, localTranscribe } from "./local-client";

type ProgressCallback = (progress: TranscriptionProgress) => void;

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		throw new Error("Transcription cancelled");
	}
}

class TranscriptionService {
	private transcribeAbort: AbortController | null = null;

	async transcribe({
		audioData,
		language = "auto",
		modelId = DEFAULT_TRANSCRIPTION_MODEL,
		wordTimestamps: _wordTimestamps = false,
		onProgress,
		signal: externalSignal,
	}: {
		audioData: Float32Array;
		language?: TranscriptionLanguage;
		modelId?: TranscriptionModelId;
		wordTimestamps?: boolean;
		onProgress?: ProgressCallback;
		signal?: AbortSignal;
	}): Promise<TranscriptionResult> {
		const model = TRANSCRIPTION_MODELS.find((m) => m.id === modelId);
		if (!model) {
			throw new Error(`Unknown model: ${modelId}`);
		}

		throwIfAborted(externalSignal);

		onProgress?.({
			status: "loading-model",
			progress: 0,
			message: `Preparing ${model.name}…`,
		});

		if (!(await localHealth())) {
			throwIfAborted(externalSignal);
			try {
				await ensureAsrServerWithProgress(onProgress);
			} catch (error) {
				throwIfAborted(externalSignal);
				const detail =
					error instanceof Error ? error.message : String(error);
				throw new Error(
					detail ||
						"Local transcription service is not ready. Check the Python environment or restart FreeFilmCut.",
				);
			}
		}

		throwIfAborted(externalSignal);

		if (!(await localHealth())) {
			throw new Error(
				"Local transcription service is not ready. Check the Python environment or restart FreeFilmCut.",
			);
		}

		throwIfAborted(externalSignal);

		onProgress?.({
			status: "loading-model",
			progress: 100,
			message: `${model.name} ready`,
		});

		const wav = encodePcmFloat32ToWavBlob({
			samples: audioData,
			sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
		});

		throwIfAborted(externalSignal);

		// Per-call controller. Do NOT abort an in-flight newer request when a
		// stale caller finally reaches this point (React Strict Mode remount).
		const ac = new AbortController();
		const onExternalAbort = () => ac.abort();
		if (externalSignal) {
			if (externalSignal.aborted) {
				ac.abort();
			} else {
				externalSignal.addEventListener("abort", onExternalAbort, {
					once: true,
				});
			}
		}
		this.transcribeAbort = ac;
		const signal = ac.signal;

		onProgress?.({
			status: "transcribing",
			progress: 0,
			message: "Transcribing locally…",
		});

		try {
			throwIfAborted(signal);
			const result = await localTranscribe({
				wav,
				modelId,
				language,
				signal,
			});

			throwIfAborted(signal);

			onProgress?.({
				status: "transcribing",
				progress: 100,
				message: "Transcribing locally…",
			});

			return result;
		} catch (error) {
			if (signal.aborted) {
				throw new Error("Transcription cancelled");
			}
			throw error;
		} finally {
			externalSignal?.removeEventListener("abort", onExternalAbort);
			if (this.transcribeAbort === ac) {
				this.transcribeAbort = null;
			}
		}
	}

	cancel() {
		this.transcribeAbort?.abort();
	}
}

export const transcriptionService = new TranscriptionService();

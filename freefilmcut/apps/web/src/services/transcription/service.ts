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

class TranscriptionService {
	private transcribeAbort: AbortController | null = null;

	async transcribe({
		audioData,
		language = "auto",
		modelId = DEFAULT_TRANSCRIPTION_MODEL,
		wordTimestamps: _wordTimestamps = false,
		onProgress,
	}: {
		audioData: Float32Array;
		language?: TranscriptionLanguage;
		modelId?: TranscriptionModelId;
		wordTimestamps?: boolean;
		onProgress?: ProgressCallback;
	}): Promise<TranscriptionResult> {
		const model = TRANSCRIPTION_MODELS.find((m) => m.id === modelId);
		if (!model) {
			throw new Error(`Unknown model: ${modelId}`);
		}

		onProgress?.({
			status: "loading-model",
			progress: 0,
			message: `正在准备 ${model.name}…`,
		});

		if (!(await localHealth())) {
			try {
				await ensureAsrServerWithProgress(onProgress);
			} catch (error) {
				const detail =
					error instanceof Error ? error.message : String(error);
				throw new Error(
					detail ||
						"本机转写服务未就绪，请检查 Python 环境或重新启动 FreeFilmCut",
				);
			}
		}

		if (!(await localHealth())) {
			throw new Error(
				"本机转写服务未就绪，请检查 Python 环境或重新启动 FreeFilmCut",
			);
		}

		onProgress?.({
			status: "loading-model",
			progress: 100,
			message: `${model.name} 已就绪`,
		});

		const wav = encodePcmFloat32ToWavBlob({
			samples: audioData,
			sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
		});

		this.transcribeAbort?.abort();
		this.transcribeAbort = new AbortController();
		const signal = this.transcribeAbort.signal;

		onProgress?.({
			status: "transcribing",
			progress: 0,
			message: "Transcribing audio…",
		});

		try {
			const result = await localTranscribe({
				wav,
				modelId,
				language,
				signal,
			});

			onProgress?.({
				status: "transcribing",
				progress: 100,
				message: "Transcribing audio…",
			});

			return result;
		} catch (error) {
			if (signal.aborted) {
				throw new Error("Transcription cancelled");
			}
			throw error;
		} finally {
			if (this.transcribeAbort?.signal === signal) {
				this.transcribeAbort = null;
			}
		}
	}

	cancel() {
		this.transcribeAbort?.abort();
	}
}

export const transcriptionService = new TranscriptionService();
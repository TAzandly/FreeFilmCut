import type { TranscriptionProgress } from "@/transcription/types";

export type AsrEnsureEvent = {
	phase?: string;
	ok?: boolean;
	started?: boolean;
	percent?: number;
	error?: string;
	message?: string;
	modelPath?: string;
};

type ProgressCallback = (progress: TranscriptionProgress) => void;

function mapEnsureEventToProgress(event: AsrEnsureEvent): TranscriptionProgress {
	switch (event.phase) {
		case "venv":
			return {
				status: "loading-model",
				progress: 5,
				message: event.message ?? "Preparing Python environment…",
			};
		case "pip":
			return {
				status: "loading-model",
				progress:
					typeof event.percent === "number"
						? Math.min(40, Math.max(10, event.percent * 0.4))
						: 15,
				message:
					typeof event.percent === "number"
						? `Installing transcription dependencies… ${Math.round(event.percent)}%`
						: event.message
							? `Installing transcription dependencies… ${event.message}`
							: "Installing transcription dependencies…",
			};
		case "download":
			return {
				status: "loading-model",
				progress:
					typeof event.percent === "number"
						? 40 + event.percent * 0.45
						: 50,
				message:
					typeof event.percent === "number"
						? `Downloading transcription model… ${Math.round(event.percent)}%`
						: event.message
							? `Downloading transcription model… ${event.message}`
							: "Downloading transcription model…",
			};
		case "starting":
			return {
				status: "loading-model",
				progress: 90,
				message: "Starting local transcription service…",
			};
		case "ready":
			return {
				status: "loading-model",
				progress: 100,
				message: event.started
					? "Local transcription service started"
					: "Local transcription service ready",
			};
		default:
			return {
				status: "loading-model",
				progress: 10,
				message: "Preparing local transcription service…",
			};
	}
}

/**
 * Call Next ensure API with NDJSON stream so pip/model progress can update UI.
 */
export async function ensureAsrServerWithProgress(
	onProgress?: ProgressCallback,
): Promise<void> {
	onProgress?.({
		status: "loading-model",
		progress: 0,
		message: "Checking local transcription service…",
	});

	const res = await fetch("/api/asr/ensure?stream=1", {
		method: "POST",
		cache: "no-store",
		headers: { Accept: "application/x-ndjson" },
	});

	if (!res.body) {
		const json = (await res.json().catch(() => null)) as AsrEnsureEvent | null;
		if (json) onProgress?.(mapEnsureEventToProgress(json));
		if (!(json?.ok ?? res.ok) || json?.phase === "error") {
			throw new Error(
				json?.error || "Failed to start local transcription service",
			);
		}
		return;
	}

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let last: AsrEnsureEvent = {};

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			try {
				const ev = JSON.parse(trimmed) as AsrEnsureEvent;
				last = ev;
				onProgress?.(mapEnsureEventToProgress(ev));
			} catch {
				/* ignore */
			}
		}
	}

	if (buffer.trim()) {
		try {
			const ev = JSON.parse(buffer.trim()) as AsrEnsureEvent;
			last = ev;
			onProgress?.(mapEnsureEventToProgress(ev));
		} catch {
			/* ignore */
		}
	}

	if (last.phase === "error" || last.ok === false) {
		throw new Error(
			last.error ||
				"Local transcription service is not ready. Check the Python environment or restart FreeFilmCut.",
		);
	}
}
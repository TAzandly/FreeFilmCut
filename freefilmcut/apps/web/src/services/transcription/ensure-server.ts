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
				message: event.message ?? "正在准备 Python 环境…",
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
						? `正在安装转写依赖… ${Math.round(event.percent)}%`
						: event.message
							? `正在安装转写依赖… ${event.message}`
							: "正在安装转写依赖…",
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
						? `正在下载转写模型… ${Math.round(event.percent)}%`
						: event.message
							? `正在下载转写模型… ${event.message}`
							: "正在下载转写模型…",
			};
		case "starting":
			return {
				status: "loading-model",
				progress: 90,
				message: "正在启动本机转写服务…",
			};
		case "ready":
			return {
				status: "loading-model",
				progress: 100,
				message: event.started
					? "本机转写服务已启动"
					: "本机转写服务已就绪",
			};
		default:
			return {
				status: "loading-model",
				progress: 10,
				message: "正在准备本机转写服务…",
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
		message: "正在检查本机转写服务…",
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
			throw new Error(json?.error || "本机转写服务启动失败");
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
				"本机转写服务未就绪，请检查 Python 环境或重新启动 FreeFilmCut",
		);
	}
}
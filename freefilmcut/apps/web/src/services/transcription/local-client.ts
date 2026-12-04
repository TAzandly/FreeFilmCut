import type { TranscriptionResult } from "@/transcription/types";

export function asrBaseUrl(): string {
	const fromEnv =
		typeof process !== "undefined"
			? process.env.NEXT_PUBLIC_ASR_URL?.trim()
			: undefined;
	return fromEnv && fromEnv.length > 0
		? fromEnv.replace(/\/$/, "")
		: "http://127.0.0.1:39202";
}

export async function localHealth(): Promise<boolean> {
	try {
		const res = await fetch(`${asrBaseUrl()}/health`, {
			cache: "no-store",
			signal: AbortSignal.timeout(2000),
		});
		return res.ok;
	} catch {
		return false;
	}
}

async function readErrorMessage(res: Response): Promise<string> {
	const text = await res.text().catch(() => "");
	if (text.trim()) {
		try {
			const data = JSON.parse(text) as { detail?: string };
			if (typeof data.detail === "string" && data.detail.length > 0) {
				return data.detail;
			}
		} catch {
			return text.trim();
		}
	}
	return res.statusText || `HTTP ${res.status}`;
}

export async function localTranscribe({
	wav,
	modelId,
	language,
	signal,
}: {
	wav: Blob;
	modelId: string;
	language: string;
	signal?: AbortSignal;
}): Promise<TranscriptionResult> {
	const body = new FormData();
	body.append("file", wav, "audio.wav");
	body.append("model", modelId);
	body.append("language", language);

	const res = await fetch(`${asrBaseUrl()}/v1/transcribe`, {
		method: "POST",
		body,
		cache: "no-store",
		signal,
	});

	if (!res.ok) {
		throw new Error(
			`ASR server ${res.status}: ${await readErrorMessage(res)}`,
		);
	}

	const data = (await res.json()) as TranscriptionResult;
	return {
		text: data.text ?? "",
		segments: data.segments ?? [],
		language: data.language ?? language,
		...(data.words !== undefined ? { words: data.words } : {}),
	};
}
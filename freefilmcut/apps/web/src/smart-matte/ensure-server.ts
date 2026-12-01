export type SmartMatteEnsureEvent = {
	phase?: string;
	ok?: boolean;
	started?: boolean;
	percent?: number;
	error?: string;
	bytesReceived?: number;
	bytesTotal?: number;
};

/**
 * Call Next ensure API with NDJSON stream so model download progress can update UI.
 */
export async function ensureSmartMatteServerWithProgress({
	onEvent,
	signal,
}: {
	onEvent?: (event: SmartMatteEnsureEvent) => void;
	signal?: AbortSignal;
} = {}): Promise<{ ok: boolean; error?: string }> {
	const res = await fetch("/api/smart-matte/ensure?stream=1", {
		method: "POST",
		cache: "no-store",
		headers: { Accept: "application/x-ndjson" },
		signal,
	});

	if (!res.body) {
		const json = (await res.json().catch(() => null)) as SmartMatteEnsureEvent | null;
		if (json) onEvent?.(json);
		return {
			ok: Boolean(json?.ok ?? res.ok),
			error: json?.error,
		};
	}

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let last: SmartMatteEnsureEvent = {};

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
				const ev = JSON.parse(trimmed) as SmartMatteEnsureEvent;
				last = ev;
				onEvent?.(ev);
			} catch {
				/* ignore */
			}
		}
	}

	if (buffer.trim()) {
		try {
			const ev = JSON.parse(buffer.trim()) as SmartMatteEnsureEvent;
			last = ev;
			onEvent?.(ev);
		} catch {
			/* ignore */
		}
	}

	if (last.phase === "error" || last.ok === false) {
		return { ok: false, error: last.error || "ensure failed" };
	}
	return { ok: true };
}

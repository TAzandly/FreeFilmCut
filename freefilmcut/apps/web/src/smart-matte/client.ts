export type SmartMatteHealth = {
	ok: boolean;
	device: string;
	model: string;
	version: string;
};

export type SmartMatteJobStatus =
	| "pending"
	| "running"
	| "completed"
	| "failed";

export type SmartMatteJob = {
	status: SmartMatteJobStatus;
	current: number;
	total: number;
	etaMs?: number;
	error?: string;
	downloadUrl?: string;
};

function smartMatteUrl({
	baseUrl,
	path,
}: {
	baseUrl: string;
	path: string;
}): string {
	const normalized = baseUrl.replace(/\/$/, "");
	return `${normalized}${path}`;
}

export type SmartMatteGpuStatus =
	| { busy: false }
	| {
			busy: true;
			jobId: string;
			status: SmartMatteJobStatus;
			current: number;
			total: number;
			etaMs?: number | null;
	  };

export type SmartMatteConflictDetail = {
	message: string;
	activeJobId?: string | null;
	current?: number;
	total?: number;
	status?: string | null;
};

async function readErrorMessage(res: Response): Promise<string> {
	try {
		const data = (await res.json()) as { detail?: string | unknown };
		if (typeof data.detail === "string" && data.detail.length > 0) {
			return data.detail;
		}
		if (
			data.detail &&
			typeof data.detail === "object" &&
			"message" in data.detail &&
			typeof (data.detail as { message: unknown }).message === "string"
		) {
			return (data.detail as { message: string }).message;
		}
	} catch {
		/* ignore */
	}
	return res.statusText || `HTTP ${res.status}`;
}

async function readConflictDetail(
	res: Response,
): Promise<SmartMatteConflictDetail | null> {
	try {
		const data = (await res.json()) as { detail?: unknown };
		if (!data.detail || typeof data.detail !== "object") return null;
		const detail = data.detail as Record<string, unknown>;
		if (typeof detail.message !== "string") return null;
		return {
			message: detail.message,
			activeJobId:
				typeof detail.activeJobId === "string" ? detail.activeJobId : null,
			current: typeof detail.current === "number" ? detail.current : 0,
			total: typeof detail.total === "number" ? detail.total : 0,
			status: typeof detail.status === "string" ? detail.status : null,
		};
	} catch {
		return null;
	}
}

export async function getSmartMatteHealth({
	baseUrl,
}: {
	baseUrl: string;
}): Promise<SmartMatteHealth> {
	const res = await fetch(smartMatteUrl({ baseUrl, path: "/health" }));
	if (!res.ok) {
		throw new Error(`health ${res.status}: ${await readErrorMessage(res)}`);
	}
	return (await res.json()) as SmartMatteHealth;
}

export async function matteImage({
	baseUrl,
	file,
}: {
	baseUrl: string;
	file: Blob;
}): Promise<Blob> {
	const body = new FormData();
	const name =
		file instanceof File && file.name.length > 0 ? file.name : "source.png";
	body.append("file", file, name);
	const res = await fetch(
		smartMatteUrl({ baseUrl, path: "/v1/matte/image" }),
		{ method: "POST", body },
	);
	if (!res.ok) {
		throw new Error(`matte image ${res.status}: ${await readErrorMessage(res)}`);
	}
	return await res.blob();
}

export async function getSmartMatteGpuStatus({
	baseUrl,
}: {
	baseUrl: string;
}): Promise<SmartMatteGpuStatus> {
	const res = await fetch(smartMatteUrl({ baseUrl, path: "/v1/gpu" }));
	if (!res.ok) {
		throw new Error(`gpu ${res.status}: ${await readErrorMessage(res)}`);
	}
	const data = (await res.json()) as Record<string, unknown>;
	if (data.busy !== true) return { busy: false };
	return {
		busy: true,
		jobId: typeof data.jobId === "string" ? data.jobId : "",
		status:
			data.status === "pending" ||
			data.status === "running" ||
			data.status === "completed" ||
			data.status === "failed"
				? data.status
				: "running",
		current: typeof data.current === "number" ? data.current : 0,
		total: typeof data.total === "number" ? data.total : 0,
		etaMs: typeof data.etaMs === "number" ? data.etaMs : null,
	};
}

/**
 * Start a video matte job. If the GPU is busy (409), wait and retry until free
 * (or `signal` aborts). Calls `onBusy` so the UI can show the active job's %.
 */
export async function startVideoMatteJob({
	baseUrl,
	file,
	startSec,
	durationSec,
	signal,
	onBusy,
}: {
	baseUrl: string;
	file: Blob;
	/** Source-media seconds where the clip trim begins (matte t=0). */
	startSec?: number;
	/** Length of source to bake (trim window / retime span). */
	durationSec?: number;
	signal?: AbortSignal;
	onBusy?: (info: {
		current: number;
		total: number;
		status?: string | null;
	}) => void;
}): Promise<{ jobId: string }> {
	const name =
		file instanceof File && file.name.length > 0 ? file.name : "source.mp4";

	for (;;) {
		if (signal?.aborted) {
			throw signal.reason ?? new DOMException("Aborted", "AbortError");
		}

		const body = new FormData();
		body.append("file", file, name);
		if (
			typeof startSec === "number" &&
			Number.isFinite(startSec) &&
			startSec >= 0
		) {
			body.append("startSec", String(startSec));
		}
		if (
			typeof durationSec === "number" &&
			Number.isFinite(durationSec) &&
			durationSec > 0
		) {
			body.append("durationSec", String(durationSec));
		}
		const res = await fetch(
			smartMatteUrl({ baseUrl, path: "/v1/matte/video" }),
			{ method: "POST", body, signal },
		);

		if (res.ok) {
			const data = (await res.json()) as { jobId?: string };
			if (typeof data.jobId !== "string" || data.jobId.length === 0) {
				throw new Error("matte video: missing jobId");
			}
			return { jobId: data.jobId };
		}

		if (res.status === 409) {
			const conflict = await readConflictDetail(res.clone());
			const gpu = await getSmartMatteGpuStatus({ baseUrl }).catch(() => null);
			const current =
				gpu && gpu.busy
					? gpu.current
					: (conflict?.current ?? 0);
			const total =
				gpu && gpu.busy ? gpu.total : (conflict?.total ?? 0);
			onBusy?.({
				current,
				total,
				status:
					gpu && gpu.busy ? gpu.status : (conflict?.status ?? "running"),
			});
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(resolve, 1000);
				const onAbort = () => {
					clearTimeout(timer);
					reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
				};
				if (signal) {
					if (signal.aborted) {
						onAbort();
						return;
					}
					signal.addEventListener("abort", onAbort, { once: true });
				}
			});
			continue;
		}

		throw new Error(
			`matte video ${res.status}: ${await readErrorMessage(res)}`,
		);
	}
}

export async function getSmartMatteJob({
	baseUrl,
	jobId,
}: {
	baseUrl: string;
	jobId: string;
}): Promise<SmartMatteJob> {
	const res = await fetch(
		smartMatteUrl({ baseUrl, path: `/v1/jobs/${encodeURIComponent(jobId)}` }),
	);
	if (!res.ok) {
		throw new Error(`job ${res.status}: ${await readErrorMessage(res)}`);
	}
	return (await res.json()) as SmartMatteJob;
}

export async function downloadSmartMatteJobResult({
	baseUrl,
	jobId,
}: {
	baseUrl: string;
	jobId: string;
}): Promise<Blob> {
	const res = await fetch(
		smartMatteUrl({
			baseUrl,
			path: `/v1/jobs/${encodeURIComponent(jobId)}/result`,
		}),
	);
	if (!res.ok) {
		throw new Error(
			`job result ${res.status}: ${await readErrorMessage(res)}`,
		);
	}
	return await res.blob();
}
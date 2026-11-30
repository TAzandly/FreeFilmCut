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

async function readErrorMessage(res: Response): Promise<string> {
	try {
		const data = (await res.json()) as { detail?: string | unknown };
		if (typeof data.detail === "string" && data.detail.length > 0) {
			return data.detail;
		}
	} catch {
		/* ignore */
	}
	return res.statusText || `HTTP ${res.status}`;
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

export async function startVideoMatteJob({
	baseUrl,
	file,
}: {
	baseUrl: string;
	file: Blob;
}): Promise<{ jobId: string }> {
	const body = new FormData();
	const name =
		file instanceof File && file.name.length > 0 ? file.name : "source.mp4";
	body.append("file", file, name);
	const res = await fetch(
		smartMatteUrl({ baseUrl, path: "/v1/matte/video" }),
		{ method: "POST", body },
	);
	if (!res.ok) {
		throw new Error(
			`matte video ${res.status}: ${await readErrorMessage(res)}`,
		);
	}
	const data = (await res.json()) as { jobId?: string };
	if (typeof data.jobId !== "string" || data.jobId.length === 0) {
		throw new Error("matte video: missing jobId");
	}
	return { jobId: data.jobId };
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
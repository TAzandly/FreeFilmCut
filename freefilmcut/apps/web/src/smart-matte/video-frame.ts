import { videoCache } from "@/services/video-cache/service";

export type SmartMatteVideoFrame = {
	source: CanvasImageSource;
	width: number;
	height: number;
	frameKey: string;
};

type HtmlVideoEntry = {
	video: HTMLVideoElement;
	url: string;
	canvas: HTMLCanvasElement;
	lastTime: number;
	seekPromise: Promise<void> | null;
};

const htmlVideoByAsset = new Map<string, HtmlVideoEntry>();
let didWarnVideoCacheMiss = false;

function warnVideoCacheMissOnce(error: unknown): void {
	if (didWarnVideoCacheMiss) return;
	didWarnVideoCacheMiss = true;
	console.warn(
		"[smart-matte] videoCache could not decode matte MP4; using HTMLVideoElement fallback",
		error,
	);
}

function ensureHtmlVideo({
	matteAssetId,
	url,
}: {
	matteAssetId: string;
	url: string;
}): HtmlVideoEntry {
	const existing = htmlVideoByAsset.get(matteAssetId);
	if (existing && existing.url === url) return existing;

	if (existing) {
		// Do not revoke `url` — it belongs to the MediaAsset blob lifetime.
		existing.video.removeAttribute("src");
		existing.video.load();
	}

	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.preload = "auto";
	video.crossOrigin = "anonymous";
	video.src = url;

	const entry: HtmlVideoEntry = {
		video,
		url,
		canvas: document.createElement("canvas"),
		lastTime: Number.NaN,
		seekPromise: null,
	};
	htmlVideoByAsset.set(matteAssetId, entry);
	return entry;
}

async function waitForVideoReady(video: HTMLVideoElement): Promise<void> {
	if (video.readyState >= 2 && video.videoWidth > 0) return;
	await new Promise<void>((resolve, reject) => {
		const onReady = () => {
			cleanup();
			resolve();
		};
		const onError = () => {
			cleanup();
			reject(new Error("smart-matte HTMLVideoElement failed to load"));
		};
		const cleanup = () => {
			video.removeEventListener("loadeddata", onReady);
			video.removeEventListener("error", onError);
		};
		video.addEventListener("loadeddata", onReady, { once: true });
		video.addEventListener("error", onError, { once: true });
		video.load();
	});
}

async function seekHtmlVideo({
	entry,
	timeSec,
}: {
	entry: HtmlVideoEntry;
	timeSec: number;
}): Promise<void> {
	const video = entry.video;
	const duration = Number.isFinite(video.duration) ? video.duration : timeSec;
	const clamped = Math.max(0, Math.min(timeSec, Math.max(0, duration - 1e-3)));

	// Skip tiny seeks — HTMLVideoElement seek cost dominates preview.
	if (
		Number.isFinite(entry.lastTime) &&
		Math.abs(clamped - entry.lastTime) < 1 / 120
	) {
		return;
	}

	if (entry.seekPromise) {
		await entry.seekPromise;
		if (
			Number.isFinite(entry.lastTime) &&
			Math.abs(clamped - entry.lastTime) < 1 / 120
		) {
			return;
		}
	}

	entry.seekPromise = new Promise<void>((resolve, reject) => {
		const onSeeked = () => {
			cleanup();
			entry.lastTime = video.currentTime;
			resolve();
		};
		const onError = () => {
			cleanup();
			reject(new Error("smart-matte HTMLVideoElement seek failed"));
		};
		const cleanup = () => {
			video.removeEventListener("seeked", onSeeked);
			video.removeEventListener("error", onError);
			entry.seekPromise = null;
		};
		video.addEventListener("seeked", onSeeked, { once: true });
		video.addEventListener("error", onError, { once: true });
		try {
			video.currentTime = clamped;
		} catch (error) {
			cleanup();
			reject(error);
		}
	});
	await entry.seekPromise;
}

async function sampleViaHtmlVideo({
	matteAssetId,
	url,
	timeSec,
}: {
	matteAssetId: string;
	url: string;
	timeSec: number;
}): Promise<SmartMatteVideoFrame | null> {
	if (typeof document === "undefined") return null;
	const entry = ensureHtmlVideo({ matteAssetId, url });
	await waitForVideoReady(entry.video);
	await seekHtmlVideo({ entry, timeSec });

	const width = entry.video.videoWidth;
	const height = entry.video.videoHeight;
	if (width <= 0 || height <= 0) return null;

	if (entry.canvas.width !== width || entry.canvas.height !== height) {
		entry.canvas.width = width;
		entry.canvas.height = height;
	}
	const ctx = entry.canvas.getContext("2d", { willReadFrequently: false });
	if (!ctx) return null;
	ctx.drawImage(entry.video, 0, 0, width, height);

	return {
		source: entry.canvas,
		width,
		height,
		frameKey: `${matteAssetId}@html:${entry.lastTime.toFixed(4)}`,
	};
}

/**
 * Decode one matte frame at `timeSec`. Prefer mediabunny videoCache (same path
 * as timeline video); fall back to HTMLVideoElement when WebCodecs rejects the
 * baked gray H.264 bitstream — that used to abort the whole clip resolve and
 * leave the previous unmatted preview frame on screen.
 */
export async function resolveSmartMatteVideoFrame({
	matteAssetId,
	file,
	url,
	timeSec,
	streamKey,
}: {
	matteAssetId: string;
	file: File;
	url: string;
	timeSec: number;
	streamKey: string | undefined;
}): Promise<SmartMatteVideoFrame | null> {
	try {
		const frame = await videoCache.getFrameAt({
			mediaId: matteAssetId,
			file,
			time: timeSec,
			streamKey: streamKey ? `${streamKey}:smart-matte` : undefined,
		});
		if (frame) {
			return {
				source: frame.canvas,
				width: frame.canvas.width,
				height: frame.canvas.height,
				frameKey: `${matteAssetId}@${frame.timestamp}`,
			};
		}
		warnVideoCacheMissOnce("getFrameAt returned null");
	} catch (error) {
		warnVideoCacheMissOnce(error);
	}

	try {
		return await sampleViaHtmlVideo({ matteAssetId, url, timeSec });
	} catch (error) {
		console.warn("[smart-matte] HTMLVideoElement matte sample failed", error);
		return null;
	}
}

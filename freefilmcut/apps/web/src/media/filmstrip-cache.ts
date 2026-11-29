import {
	ALL_FORMATS,
	BlobSource,
	Input,
	VideoSampleSink,
} from "mediabunny";
import {
	quantizeFilmstripSourceSec,
	FILMSTRIP_SOURCE_QUANTUM_SEC,
} from "./filmstrip-tiles";

const MAX_CACHE_ENTRIES = 96;
const MAX_CONCURRENT = 2;
/** Decode tiles small — timeline track height is ~48–64px. */
const TILE_MAX_HEIGHT = 72;

type CacheEntry = {
	url: string;
	lastUsed: number;
};

type MediaSession = {
	file: File;
	input: Input;
	sink: VideoSampleSink;
	width: number;
	height: number;
};

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<string | null>>();
const sessions = new Map<string, Promise<MediaSession | null>>();
const listeners = new Set<() => void>();
let activeJobs = 0;
const waitQueue: Array<() => void> = [];

function notify() {
	for (const listener of listeners) {
		try {
			listener();
		} catch {
			/* ignore */
		}
	}
}

export function subscribeFilmstripCache(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function filmstripCacheKey({
	mediaId,
	sourceSec,
}: {
	mediaId: string;
	sourceSec: number;
}): string {
	return `${mediaId}:${quantizeFilmstripSourceSec(sourceSec).toFixed(6)}`;
}

export function peekFilmstripFrame(key: string): string | null {
	const entry = cache.get(key);
	if (!entry) return null;
	entry.lastUsed = performance.now();
	return entry.url;
}

function touchAndStore(key: string, url: string) {
	const existing = cache.get(key);
	if (existing) {
		if (existing.url !== url && existing.url.startsWith("blob:")) {
			URL.revokeObjectURL(existing.url);
		}
	}
	cache.set(key, { url, lastUsed: performance.now() });
	evictIfNeeded();
	notify();
}

function evictIfNeeded() {
	while (cache.size > MAX_CACHE_ENTRIES) {
		let oldestKey: string | null = null;
		let oldestAt = Infinity;
		for (const [key, entry] of cache) {
			if (entry.lastUsed < oldestAt) {
				oldestAt = entry.lastUsed;
				oldestKey = key;
			}
		}
		if (!oldestKey) break;
		const entry = cache.get(oldestKey);
		cache.delete(oldestKey);
		if (entry?.url.startsWith("blob:")) {
			URL.revokeObjectURL(entry.url);
		}
	}
}

async function acquireSlot() {
	if (activeJobs < MAX_CONCURRENT) {
		activeJobs += 1;
		return;
	}
	await new Promise<void>((resolve) => {
		waitQueue.push(resolve);
	});
	activeJobs += 1;
}

function releaseSlot() {
	activeJobs = Math.max(0, activeJobs - 1);
	const next = waitQueue.shift();
	if (next) next();
}

async function ensureSession({
	mediaId,
	file,
}: {
	mediaId: string;
	file: File;
}): Promise<MediaSession | null> {
	const existing = sessions.get(mediaId);
	if (existing) {
		const session = await existing;
		if (session && session.file === file) return session;
		session?.input.dispose();
		sessions.delete(mediaId);
	}

	const pending = (async (): Promise<MediaSession | null> => {
		try {
			const input = new Input({
				source: new BlobSource(file),
				formats: ALL_FORMATS,
			});
			const videoTrack = await input.getPrimaryVideoTrack();
			if (!videoTrack) {
				input.dispose();
				return null;
			}
			const canDecode = await videoTrack.canDecode();
			if (!canDecode) {
				input.dispose();
				return null;
			}
			return {
				file,
				input,
				sink: new VideoSampleSink(videoTrack),
				width: videoTrack.displayWidth,
				height: videoTrack.displayHeight,
			};
		} catch {
			return null;
		}
	})();

	sessions.set(mediaId, pending);
	return pending;
}

function renderSampleToDataUrl({
	frame,
	width,
	height,
}: {
	frame: { draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void; close: () => void };
	width: number;
	height: number;
}): string | null {
	const aspect = width / Math.max(1, height);
	let tw = Math.round(TILE_MAX_HEIGHT * aspect);
	let th = TILE_MAX_HEIGHT;
	if (tw < 1) tw = 1;
	if (th < 1) th = 1;
	const canvas = document.createElement("canvas");
	canvas.width = tw;
	canvas.height = th;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	try {
		frame.draw(ctx, 0, 0, tw, th);
		return canvas.toDataURL("image/jpeg", 0.7);
	} catch {
		return null;
	}
}

async function decodeFrame({
	mediaId,
	file,
	sourceSec,
}: {
	mediaId: string;
	file: File;
	sourceSec: number;
}): Promise<string | null> {
	await acquireSlot();
	try {
		const session = await ensureSession({ mediaId, file });
		if (!session) return null;
		const t = Math.max(0, sourceSec);
		const frame = await session.sink.getSample(t);
		if (!frame) return null;
		try {
			return renderSampleToDataUrl({
				frame,
				width: session.width,
				height: session.height,
			});
		} finally {
			frame.close();
		}
	} catch {
		return null;
	} finally {
		releaseSlot();
	}
}

/**
 * Request a filmstrip tile. Resolves with a data URL or null.
 * Coalesces duplicate keys; updates subscribers when a frame lands.
 */
export function requestFilmstripFrame({
	mediaId,
	file,
	sourceSec,
}: {
	mediaId: string;
	file: File;
	sourceSec: number;
}): Promise<string | null> {
	const key = filmstripCacheKey({ mediaId, sourceSec });
	const hit = peekFilmstripFrame(key);
	if (hit) return Promise.resolve(hit);

	const pending = inflight.get(key);
	if (pending) return pending;

	const job = decodeFrame({ mediaId, file, sourceSec }).then((url) => {
		inflight.delete(key);
		if (url) touchAndStore(key, url);
		else notify();
		return url;
	});
	inflight.set(key, job);
	return job;
}

/** Drop session for a media id (file replaced / asset removed). */
export function disposeFilmstripMedia(mediaId: string) {
	const pending = sessions.get(mediaId);
	sessions.delete(mediaId);
	if (pending) {
		void pending.then((session) => {
			session?.input.dispose();
		});
	}
	const prefix = `${mediaId}:`;
	for (const key of [...cache.keys()]) {
		if (!key.startsWith(prefix)) continue;
		const entry = cache.get(key);
		cache.delete(key);
		if (entry?.url.startsWith("blob:")) URL.revokeObjectURL(entry.url);
	}
	notify();
}

export function __filmstripCacheTestReset() {
	for (const entry of cache.values()) {
		if (entry.url.startsWith("blob:")) URL.revokeObjectURL(entry.url);
	}
	cache.clear();
	inflight.clear();
	for (const pending of sessions.values()) {
		void pending.then((s) => s?.input.dispose());
	}
	sessions.clear();
	activeJobs = 0;
	waitQueue.length = 0;
}

export { FILMSTRIP_SOURCE_QUANTUM_SEC };

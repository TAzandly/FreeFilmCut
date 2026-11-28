import {
	Input,
	ALL_FORMATS,
	BlobSource,
	CanvasSink,
	type WrappedCanvas,
} from "mediabunny";
import {
	incrementCounter,
	isRenderPerfEnabled,
	recordSpan,
} from "@/diagnostics/render-perf";
import {
	createPrefetchQueue,
	prefetchQueueClear,
	prefetchQueueHasRoom,
	prefetchQueuePeek,
	prefetchQueuePush,
	prefetchQueueShift,
	prefetchQueueLength,
	setPrefetchQueueDepth,
	type PrefetchQueue,
} from "./prefetch-queue";
import { selectIdleStreamKeys } from "./idle-streams";

interface VideoSinkData {
	input: Input;
	sink: CanvasSink;
	iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null;
	currentFrame: WrappedCanvas | null;
	/** Forward-prefetch buffer; depth 1 for preview, raised during export. */
	prefetchQueue: PrefetchQueue<WrappedCanvas>;
	lastTime: number;
	prefetching: boolean;
	prefetchPromise: Promise<void> | null;
}

/**
 * Forward distance inside which walking the open iterator beats re-opening one
 * at a keyframe. Past this the walk would decode more frames than a seek costs.
 */
const ITERATE_WINDOW_S = 2.0;

/**
 * A seek costs ~35ms: re-open a canvas iterator at the previous keyframe and
 * decode up to the target. Which branch lost continuity decides the fix, and
 * the four cases need opposite treatment:
 *
 * - `cold`     nothing decoded yet — prewarm before play starts.
 * - `rewind`   playhead went backwards — legitimate (scrub), mask with a
 *              low-res preview instead of making the seek cheaper.
 * - `jump`     playhead moved more than `ITERATE_WINDOW_S` — same as above.
 * - `iterateMissed` forward walk failed (iterator exhausted / ended mid-clip)
 *              after already paying for the walk, then paid for the seek too.
 */
function classifySeekCause({
	sinkData,
	time,
	iterateMissed,
}: {
	sinkData: VideoSinkData;
	time: number;
	iterateMissed: boolean;
}): string {
	if (!sinkData.currentFrame) return "cold";
	if (time < sinkData.lastTime) return "rewind";
	if (time >= sinkData.lastTime + ITERATE_WINDOW_S) return "jump";
	if (iterateMissed) return "iterateMissed";
	return "invalid";
}

export class VideoCache {
	private sinks = new Map<string, VideoSinkData>();
	private initPromises = new Map<string, Promise<void>>();
	private frameChain = new Map<string, Promise<unknown>>();
	/** Latest media time asked for while a decode is in flight (seconds). */
	private latestWantedTime = new Map<string, number>();
	/**
	 * In-flight chase promise per sink. Concurrent readers (main video + blur
	 * fill, or reverse RAF vs a still-running seek) share one result instead of
	 * cancelling each other with a stale frame.
	 */
	private inflightChase = new Map<string, Promise<WrappedCanvas | null>>();
	/** Forward prefetch depth applied to new sinks and existing queues. Default 1. */
	private exportPrefetchDepth = 1;
	/** Export frame being rendered; null outside export. */
	private exportFrame: number | null = null;
	/** Last export frame that read each stream (export only). */
	private lastUsedExportFrame = new Map<string, number>();

	/**
	 * Export raises this to 3–4 so forward iteration stays ahead of the encode loop.
	 * Preview / scrub should leave it at 1. Always reset in a `finally`.
	 */
	setExportPrefetchDepth(depth: number): void {
		this.exportPrefetchDepth = Math.max(1, Math.floor(depth));
		for (const sinkData of this.sinks.values()) {
			setPrefetchQueueDepth(sinkData.prefetchQueue, this.exportPrefetchDepth);
		}
	}

	getExportPrefetchDepth(): number {
		return this.exportPrefetchDepth;
	}

	/**
	 * Export calls this before rendering each frame so reads are stamped with
	 * the frame index. Streams already open when tracking starts count as used
	 * at that frame, so unused preview decoders age out too. Pass null to stop.
	 */
	setExportFrame(frameIndex: number | null): void {
		if (frameIndex === null) {
			this.exportFrame = null;
			this.lastUsedExportFrame.clear();
			return;
		}
		if (this.exportFrame === null) {
			for (const key of this.sinks.keys()) {
				this.lastUsedExportFrame.set(key, frameIndex);
			}
		}
		this.exportFrame = frameIndex;
	}

	/** Close streams no export frame has read for more than `idleFrames`. */
	releaseIdleStreams({
		currentFrame,
		idleFrames,
	}: {
		currentFrame: number;
		idleFrames: number;
	}): string[] {
		const released = selectIdleStreamKeys({
			lastUsedFrame: this.lastUsedExportFrame,
			currentFrame,
			idleFrames,
			busyKeys: this.busyStreamKeys(),
		});
		for (const key of released) {
			this.clearStream({ key });
		}
		return released;
	}

	/** Close one `mediaId#streamKey` decoder (single-use readers). */
	releaseStream({
		mediaId,
		streamKey,
	}: {
		mediaId: string;
		streamKey: string;
	}): void {
		this.clearStream({ key: `${mediaId}#${streamKey}` });
	}

	/** Close every stream without a decode in flight (end of export). */
	releaseAllIdleStreams(): void {
		const busy = this.busyStreamKeys();
		for (const key of [...this.sinks.keys()]) {
			if (!busy.has(key)) this.clearStream({ key });
		}
	}

	private busyStreamKeys(): Set<string> {
		return new Set([...this.inflightChase.keys(), ...this.initPromises.keys()]);
	}

	getStreamStats(): {
		count: number;
		keys: string[];
		prefetchedFrames: number;
	} {
		let prefetchedFrames = 0;
		for (const sinkData of this.sinks.values()) {
			prefetchedFrames += prefetchQueueLength(sinkData.prefetchQueue);
		}
		return {
			count: this.sinks.size,
			keys: [...this.sinks.keys()],
			prefetchedFrames,
		};
	}

	/**
	 * `streamKey` opens an independent decoder for the same media. Two readers
	 * at different times on one decoder force a keyframe seek on every frame
	 * (e.g. both sides of a transition between halves of a split clip).
	 */
	async getFrameAt({
		mediaId,
		file,
		time,
		streamKey,
	}: {
		mediaId: string;
		file: File;
		time: number;
		streamKey?: string;
	}): Promise<WrappedCanvas | null> {
		const key = streamKey ? `${mediaId}#${streamKey}` : mediaId;
		if (this.exportFrame !== null) {
			this.lastUsedExportFrame.set(key, this.exportFrame);
		}
		await this.ensureSink({ mediaId: key, file });

		const sinkData = this.sinks.get(key);
		if (!sinkData) return null;

		this.latestWantedTime.set(key, time);

		const existing = this.inflightChase.get(key);
		if (existing) {
			return existing;
		}

		/**
		 * Frames for one media are serialised through `frameChain`, so a single
		 * 200ms seek blocks every frame queued behind it. Measuring the wait
		 * separately from the decode is what tells contention apart from a slow
		 * decoder — they need opposite fixes.
		 *
		 * Reverse playback seeks almost every frame (time decreases, so the
		 * forward iterate window never applies). Returning a superseded caller's
		 * stale `currentFrame` made reverse look frozen/forward. Instead, all
		 * concurrent waiters share one chase that always ends on
		 * `latestWantedTime`.
		 */
		const perf = isRenderPerfEnabled();
		const enqueuedAt = perf ? performance.now() : 0;
		const previous = this.frameChain.get(key) ?? Promise.resolve();
		const chase = previous.then(async () => {
			if (perf) {
				recordSpan({
					name: "vcache:queueWait",
					durationMs: performance.now() - enqueuedAt,
				});
			}

			let result: WrappedCanvas | null = null;
			for (let step = 0; step < 8; step++) {
				const target = this.latestWantedTime.get(key) ?? time;
				result = await this.resolveFrame({ sinkData, time: target });
				if ((this.latestWantedTime.get(key) ?? time) === target) {
					return result;
				}
				if (perf) incrementCounter({ name: "vcache:timeChase" });
			}
			return result;
		});
		const tracked = chase.finally(() => {
			if (this.inflightChase.get(key) === tracked) {
				this.inflightChase.delete(key);
			}
		});
		this.inflightChase.set(key, tracked);
		this.frameChain.set(
			key,
			tracked.catch(() => {}),
		);
		return tracked;
	}

	private async resolveFrame({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): Promise<WrappedCanvas | null> {
		this.consumePrefetchUpTo({ sinkData, time });

		if (
			sinkData.currentFrame &&
			this.isFrameValid({ frame: sinkData.currentFrame, time })
		) {
			if (isRenderPerfEnabled()) incrementCounter({ name: "vcache:pathHit" });
			this.startPrefetch({ sinkData });
			return sinkData.currentFrame;
		}

		let iterateMissed = false;
		if (
			sinkData.iterator &&
			sinkData.currentFrame &&
			time >= sinkData.lastTime &&
			time < sinkData.lastTime + ITERATE_WINDOW_S
		) {
			const iterateStart = isRenderPerfEnabled() ? performance.now() : 0;
			const frame = await this.iterateToTime({ sinkData, targetTime: time });
			if (iterateStart) {
				recordSpan({
					name: "vcache:iterate",
					durationMs: performance.now() - iterateStart,
				});
			}
			if (frame) {
				this.startPrefetch({ sinkData });
				return frame;
			}
			iterateMissed = true;
		}

		if (isRenderPerfEnabled()) {
			incrementCounter({
				name: `vcache:seekCause:${classifySeekCause({ sinkData, time, iterateMissed })}`,
			});
		}

		const seekStart = isRenderPerfEnabled() ? performance.now() : 0;
		const frame = await this.seekToTime({ sinkData, time });
		if (seekStart) {
			recordSpan({
				name: "vcache:seek",
				durationMs: performance.now() - seekStart,
			});
			incrementCounter({ name: "vcache:seekCount" });
		}
		if (frame) {
			this.startPrefetch({ sinkData });
		}
		return frame;
	}

	/** Promote queued frames whose timestamp is already at/before `time`. */
	private consumePrefetchUpTo({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): void {
		while (true) {
			const next = prefetchQueuePeek(sinkData.prefetchQueue);
			if (!next || next.timestamp > time) break;
			const shifted = prefetchQueueShift(sinkData.prefetchQueue);
			if (shifted) sinkData.currentFrame = shifted;
		}
	}

	private isFrameValid({
		frame,
		time,
	}: {
		frame: WrappedCanvas;
		time: number;
	}): boolean {
		return time >= frame.timestamp && time < frame.timestamp + frame.duration;
	}
	private async iterateToTime({
		sinkData,
		targetTime,
	}: {
		sinkData: VideoSinkData;
		targetTime: number;
	}): Promise<WrappedCanvas | null> {
		if (!sinkData.iterator) return null;

		try {
			while (true) {
				// Wait for any pending prefetch to finish before touching iterator
				if (sinkData.prefetching && sinkData.prefetchPromise) {
					await sinkData.prefetchPromise;
				}

				const queued = prefetchQueuePeek(sinkData.prefetchQueue);
				if (queued && queued.timestamp <= targetTime + 0.05) {
					const shifted = prefetchQueueShift(sinkData.prefetchQueue);
					if (shifted) sinkData.currentFrame = shifted;
				} else {
					const { value: frame, done } = await sinkData.iterator.next();

					if (done || !frame) break;

					sinkData.currentFrame = frame;
				}

				const frame = sinkData.currentFrame;
				if (!frame) break;

				sinkData.lastTime = frame.timestamp;

				if (this.isFrameValid({ frame, time: targetTime })) {
					return frame;
				}

				if (frame.timestamp > targetTime + 1.0) break;
			}
		} catch (error) {
			console.warn("Iterator failed, will restart:", error);
			sinkData.iterator = null;
		}

		return null;
	}
	private async seekToTime({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): Promise<WrappedCanvas | null> {
		try {
			if (sinkData.prefetching && sinkData.prefetchPromise) {
				await sinkData.prefetchPromise;
			}

			if (sinkData.iterator) {
				await sinkData.iterator.return();
				sinkData.iterator = null;
			}

			prefetchQueueClear(sinkData.prefetchQueue);
			sinkData.iterator = sinkData.sink.canvases(time);
			sinkData.lastTime = time;

			// Fetch current frame
			const { value: frame } = await sinkData.iterator.next();

			if (frame) {
				sinkData.currentFrame = frame;
				this.startPrefetch({ sinkData });
				return frame;
			}
		} catch (error) {
			console.warn("Failed to seek video:", error);
		}

		return null;
	}

	private startPrefetch({ sinkData }: { sinkData: VideoSinkData }): void {
		if (
			sinkData.prefetching ||
			!sinkData.iterator ||
			!prefetchQueueHasRoom(sinkData.prefetchQueue)
		) {
			return;
		}

		sinkData.prefetching = true;
		sinkData.prefetchPromise = this.prefetchFill({ sinkData });
	}

	/** Fill the prefetch queue up to `depth` frames ahead of the iterator. */
	private async prefetchFill({
		sinkData,
	}: {
		sinkData: VideoSinkData;
	}): Promise<void> {
		if (!sinkData.iterator) {
			sinkData.prefetching = false;
			sinkData.prefetchPromise = null;
			return;
		}

		try {
			while (prefetchQueueHasRoom(sinkData.prefetchQueue)) {
				const { value: frame, done } = await sinkData.iterator.next();

				if (done || !frame) break;

				prefetchQueuePush(sinkData.prefetchQueue, frame);
			}
		} catch (error) {
			console.warn("Prefetch failed:", error);
			sinkData.iterator = null;
		} finally {
			sinkData.prefetching = false;
			sinkData.prefetchPromise = null;
		}
	}
	private async ensureSink({
		mediaId,
		file,
	}: {
		mediaId: string;
		file: File;
	}): Promise<void> {
		if (this.sinks.has(mediaId)) return;

		if (this.initPromises.has(mediaId)) {
			await this.initPromises.get(mediaId);
			return;
		}

		const initStart = isRenderPerfEnabled() ? performance.now() : 0;
		const initPromise = this.initializeSink({ mediaId, file });
		this.initPromises.set(mediaId, initPromise);

		try {
			await initPromise;
		} finally {
			this.initPromises.delete(mediaId);
			if (initStart) {
				// One-shot per media, but it can be seconds on a big file — worth
				// separating from the per-frame numbers.
				recordSpan({
					name: "vcache:sink",
					durationMs: performance.now() - initStart,
				});
			}
		}
	}
	private async initializeSink({
		mediaId,
		file,
	}: {
		mediaId: string;
		file: File;
	}): Promise<void> {
		const input = new Input({
			source: new BlobSource(file),
			formats: ALL_FORMATS,
		});

		try {
			const videoTrack = await input.getPrimaryVideoTrack();
			if (!videoTrack) {
				throw new Error("No video track found");
			}

			const canDecode = await videoTrack.canDecode();
			if (!canDecode) {
				throw new Error("Video codec not supported for decoding");
			}

			const sink = new CanvasSink(videoTrack, {
				poolSize: 3,
				fit: "contain",
			});

				this.sinks.set(mediaId, {
					input,
					sink,
					iterator: null,
					currentFrame: null,
					prefetchQueue: createPrefetchQueue<WrappedCanvas>(
						this.exportPrefetchDepth,
					),
					lastTime: -1,
					prefetching: false,
					prefetchPromise: null,
				});
		} catch (error) {
			input.dispose();
			console.error(`Failed to initialize video sink for ${mediaId}:`, error);
			throw error;
		}
	}

	clearVideo({ mediaId }: { mediaId: string }): void {
		const streamPrefix = `${mediaId}#`;
		for (const key of [...this.sinks.keys()]) {
			if (key === mediaId || key.startsWith(streamPrefix)) {
				this.clearStream({ key });
			}
		}
		this.clearStream({ key: mediaId });
	}

	private clearStream({ key }: { key: string }): void {
		const sinkData = this.sinks.get(key);
		if (sinkData) {
			if (sinkData.iterator) {
				void sinkData.iterator.return();
			}

			sinkData.input.dispose();
			this.sinks.delete(key);
		}

		this.initPromises.delete(key);
		this.frameChain.delete(key);
		this.latestWantedTime.delete(key);
		this.inflightChase.delete(key);
		this.lastUsedExportFrame.delete(key);
	}

	clearAll(): void {
		for (const key of [...this.sinks.keys()]) {
			this.clearStream({ key });
		}
	}

	getStats() {
		return {
			totalSinks: this.sinks.size,
			activeSinks: Array.from(this.sinks.values()).filter((s) => s.iterator)
				.length,
			cachedFrames: Array.from(this.sinks.values()).filter(
				(s) => s.currentFrame,
			).length,
		};
	}
}

export const videoCache = new VideoCache();

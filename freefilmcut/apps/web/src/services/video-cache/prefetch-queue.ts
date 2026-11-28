/**
 * Bounded forward-prefetch buffer for export (depth N) and preview (depth 1).
 * Oldest frame is at index 0.
 */
export type PrefetchQueue<T> = {
	frames: T[];
	depth: number;
};

export function createPrefetchQueue<T>(depth = 1): PrefetchQueue<T> {
	return { frames: [], depth: Math.max(1, Math.floor(depth)) };
}

export function setPrefetchQueueDepth<T>(
	queue: PrefetchQueue<T>,
	depth: number,
): void {
	queue.depth = Math.max(1, Math.floor(depth));
	while (queue.frames.length > queue.depth) {
		queue.frames.pop();
	}
}

export function prefetchQueueHasRoom<T>(queue: PrefetchQueue<T>): boolean {
	return queue.frames.length < queue.depth;
}

export function prefetchQueuePush<T>(queue: PrefetchQueue<T>, frame: T): void {
	if (queue.frames.length >= queue.depth) {
		queue.frames.shift();
	}
	queue.frames.push(frame);
}

export function prefetchQueueShift<T>(queue: PrefetchQueue<T>): T | null {
	return queue.frames.shift() ?? null;
}

export function prefetchQueuePeek<T>(queue: PrefetchQueue<T>): T | null {
	return queue.frames[0] ?? null;
}

export function prefetchQueueClear<T>(queue: PrefetchQueue<T>): void {
	queue.frames.length = 0;
}

export function prefetchQueueLength<T>(queue: PrefetchQueue<T>): number {
	return queue.frames.length;
}

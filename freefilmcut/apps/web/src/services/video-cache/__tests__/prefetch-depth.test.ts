import { describe, expect, test } from "bun:test";
import {
	createPrefetchQueue,
	prefetchQueueClear,
	prefetchQueueHasRoom,
	prefetchQueueLength,
	prefetchQueuePeek,
	prefetchQueuePush,
	prefetchQueueShift,
	setPrefetchQueueDepth,
} from "../prefetch-queue";

describe("PrefetchQueue", () => {
	test("depth 1 holds a single frame", () => {
		const q = createPrefetchQueue<number>(1);
		expect(prefetchQueueHasRoom(q)).toBe(true);
		prefetchQueuePush(q, 10);
		expect(prefetchQueueHasRoom(q)).toBe(false);
		expect(prefetchQueuePeek(q)).toBe(10);
		expect(prefetchQueueShift(q)).toBe(10);
		expect(prefetchQueueLength(q)).toBe(0);
	});

	test("depth 3 fills then shifts oldest", () => {
		const q = createPrefetchQueue<number>(3);
		prefetchQueuePush(q, 1);
		prefetchQueuePush(q, 2);
		prefetchQueuePush(q, 3);
		expect(prefetchQueueHasRoom(q)).toBe(false);
		expect(prefetchQueueShift(q)).toBe(1);
		expect(prefetchQueuePeek(q)).toBe(2);
		expect(prefetchQueueHasRoom(q)).toBe(true);
	});

	test("setPrefetchQueueDepth trims overflow", () => {
		const q = createPrefetchQueue<number>(3);
		prefetchQueuePush(q, 1);
		prefetchQueuePush(q, 2);
		prefetchQueuePush(q, 3);
		setPrefetchQueueDepth(q, 1);
		expect(prefetchQueueLength(q)).toBe(1);
		expect(prefetchQueuePeek(q)).toBe(1);
		prefetchQueueClear(q);
		expect(prefetchQueueLength(q)).toBe(0);
	});
});

/**
 * Export-time decoder release: a stream not read for `idleFrames` export
 * frames is closed. Reopening only costs a keyframe seek, never pixels.
 */
export function selectIdleStreamKeys({
	lastUsedFrame,
	currentFrame,
	idleFrames,
	busyKeys,
}: {
	lastUsedFrame: ReadonlyMap<string, number>;
	currentFrame: number;
	idleFrames: number;
	/** Keys with a decode in flight; never released. */
	busyKeys?: ReadonlySet<string>;
}): string[] {
	const idle: string[] = [];
	for (const [key, lastUsed] of lastUsedFrame) {
		if (busyKeys?.has(key)) continue;
		if (currentFrame - lastUsed > idleFrames) idle.push(key);
	}
	return idle;
}

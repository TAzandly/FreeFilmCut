export function shouldEmitExportProgress({
	frameIndex,
	frameCount,
	lastEmitMs,
	lastEmitRatio,
	nowMs,
	minIntervalMs = 100,
	minRatioStep = 0.01,
}: {
	frameIndex: number;
	frameCount: number;
	lastEmitMs: number;
	lastEmitRatio: number;
	nowMs: number;
	minIntervalMs?: number;
	minRatioStep?: number;
}): boolean {
	if (frameCount <= 0) return true;
	if (frameIndex <= 0) return true;
	if (frameIndex >= frameCount - 1) return true;
	const ratio = frameIndex / frameCount;
	if (nowMs - lastEmitMs >= minIntervalMs) return true;
	if (ratio - lastEmitRatio >= minRatioStep) return true;
	return false;
}
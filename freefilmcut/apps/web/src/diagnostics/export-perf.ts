/**
 * Per-export profiler: per-frame phases and a one-shot summary dump.
 *
 * Toggle at runtime from the devtools console:
 *   window.__exportPerf = true
 *
 * Also dumps when `window.__renderPerf` is enabled (same as render-perf).
 */

export const EXPORT_PHASES = [
	"resolve",
	"composite",
	"capture",
	"encodeWait",
] as const;

export type ExportPhaseName =
	| (typeof EXPORT_PHASES)[number]
	| (string & {});

export type ExportPhaseStats = {
	count: number;
	meanMs: number;
	p95Ms: number;
	maxMs: number;
};

export type ExportSlowFrame = {
	frameIndex: number;
	totalMs: number;
};

export type ExportPerfSummary = {
	totalMs: number;
	frameCount: number;
	cancelled: boolean;
	hardwareEncode: boolean;
	phases: Record<string, ExportPhaseStats>;
	slowestFrames: ExportSlowFrame[];
};

declare global {
	interface Window {
		__exportPerf?: boolean;
	}
}

function phaseStats(samples: number[]): ExportPhaseStats {
	if (samples.length === 0) {
		return { count: 0, meanMs: 0, p95Ms: 0, maxMs: 0 };
	}
	const sorted = [...samples].sort((a, b) => a - b);
	const p = (q: number) =>
		sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
	const sum = sorted.reduce((acc, v) => acc + v, 0);
	return {
		count: sorted.length,
		meanMs: sum / sorted.length,
		p95Ms: p(0.95),
		maxMs: sorted[sorted.length - 1],
	};
}

type FrameRecord = {
	frameIndex: number;
	phases: Map<string, number>;
};

export class ExportProfiler {
	private readonly hardwareEncode: boolean;
	private exportStartMs = 0;
	private phaseSamples = new Map<string, number[]>();
	private currentFrame: FrameRecord | null = null;
	private frameTotals: ExportSlowFrame[] = [];

	constructor({ hardwareEncode }: { hardwareEncode: boolean }) {
		this.hardwareEncode = hardwareEncode;
	}

	beginExport(): void {
		this.exportStartMs = performance.now();
		this.phaseSamples.clear();
		this.frameTotals = [];
		this.currentFrame = null;
	}

	beginFrame(frameIndex: number): void {
		this.currentFrame = { frameIndex, phases: new Map() };
	}

	markPhase(name: ExportPhaseName, durationMs: number): void {
		if (!this.currentFrame) return;
		const prev = this.currentFrame.phases.get(name) ?? 0;
		this.currentFrame.phases.set(name, prev + durationMs);
		let samples = this.phaseSamples.get(name);
		if (!samples) {
			samples = [];
			this.phaseSamples.set(name, samples);
		}
		samples.push(durationMs);
	}

	endFrame(): void {
		if (!this.currentFrame) return;
		let totalMs = 0;
		for (const ms of this.currentFrame.phases.values()) {
			totalMs += ms;
		}
		this.frameTotals.push({
			frameIndex: this.currentFrame.frameIndex,
			totalMs,
		});
		this.currentFrame = null;
	}

	endExport({
		frameCount,
		cancelled,
	}: {
		frameCount: number;
		cancelled: boolean;
	}): ExportPerfSummary {
		if (this.currentFrame) {
			this.endFrame();
		}
		const totalMs = performance.now() - this.exportStartMs;
		const phases: Record<string, ExportPhaseStats> = {};
		for (const [name, samples] of this.phaseSamples) {
			phases[name] = phaseStats(samples);
		}
		const slowestFrames = [...this.frameTotals]
			.sort((a, b) => b.totalMs - a.totalMs)
			.slice(0, 10);
		return {
			totalMs,
			frameCount,
			cancelled,
			hardwareEncode: this.hardwareEncode,
			phases,
			slowestFrames,
		};
	}
}

export function formatExportPerfSummary(summary: ExportPerfSummary): string {
	const lines: string[] = [
		`[export perf] ${summary.frameCount} frames, ${summary.totalMs.toFixed(1)}ms total${
			summary.cancelled ? " (cancelled)" : ""
		}, hw-encode: ${summary.hardwareEncode ? "yes" : "no"}`,
	];
	const phaseRows = Object.entries(summary.phases).sort(
		([, a], [, b]) => b.meanMs - a.meanMs,
	);
	for (const [name, stats] of phaseRows) {
		lines.push(
			`  ${name}: count=${stats.count} mean=${stats.meanMs.toFixed(2)}ms p95=${stats.p95Ms.toFixed(2)}ms max=${stats.maxMs.toFixed(2)}ms`,
		);
	}
	if (summary.slowestFrames.length > 0) {
		lines.push("  slowest frames:");
		for (const row of summary.slowestFrames) {
			lines.push(
				`    #${row.frameIndex}: ${row.totalMs.toFixed(2)}ms`,
			);
		}
	}
	return lines.join("\n");
}

export function isExportPerfDumpEnabled(): boolean {
	return (
		typeof window !== "undefined" &&
		(window.__exportPerf === true || window.__renderPerf === true)
	);
}

export function dumpExportPerfSummary(summary: ExportPerfSummary): string {
	const text = formatExportPerfSummary(summary);
	if (isExportPerfDumpEnabled()) {
		console.info(text);
	}
	return text;
}
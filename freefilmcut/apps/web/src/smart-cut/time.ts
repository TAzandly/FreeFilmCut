import { roundMediaTime, TICKS_PER_SECOND } from "@/wasm";

export function localSecToTimelineTicks({
	localSec,
	elementStartTime,
}: {
	localSec: number;
	elementStartTime: number;
}): number {
	return roundMediaTime({
		time: elementStartTime + localSec * TICKS_PER_SECOND,
	});
}

export function timelineTicksToLocalSec({
	timelineTicks,
	elementStartTime,
}: {
	timelineTicks: number;
	elementStartTime: number;
}): number {
	return (timelineTicks - elementStartTime) / TICKS_PER_SECOND;
}
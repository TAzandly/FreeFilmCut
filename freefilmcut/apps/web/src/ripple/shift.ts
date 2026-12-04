import type { TimelineElement } from "@/timeline/types";
import { roundMediaTime } from "@/wasm";

export function rippleShiftElements<TElement extends TimelineElement>({
	elements,
	afterTime,
	shiftAmount,
}: {
	elements: TElement[];
	afterTime: number;
	shiftAmount: number;
}): TElement[] {
	const after = roundMediaTime({ time: afterTime });
	const shift = roundMediaTime({ time: shiftAmount });
	return elements.map((element) =>
		element.startTime >= after
			? ({
					...element,
					startTime: roundMediaTime({
						time: element.startTime - shift,
					}),
				} as TElement)
			: element,
	);
}

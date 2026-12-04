import type { TextAlign } from "@/text/align";

export type TextSlot = {
	id: string;
	label?: string;
	content: string;
	textAlign?: TextAlign;
};

export function normalizeTextSlots({
	content,
	textSlots,
}: {
	content?: string | null;
	textSlots?: TextSlot[] | null;
}): TextSlot[] {
	if (Array.isArray(textSlots) && textSlots.length > 0) {
		return textSlots.map((slot, index) => {
			const normalized: TextSlot = {
				id: slot.id || `slot${index}`,
				content: typeof slot.content === "string" ? slot.content : "",
			};
			if (slot.label !== undefined) {
				normalized.label = slot.label;
			}
			if (slot.textAlign !== undefined) {
				normalized.textAlign = slot.textAlign;
			}
			return normalized;
		});
	}
	return [
		{
			id: "slot0",
			content: typeof content === "string" ? content : "",
		},
	];
}

export function updateTextSlotContent({
	slots,
	slotId,
	content,
}: {
	slots: TextSlot[];
	slotId: string;
	content: string;
}): TextSlot[] {
	return slots.map((slot) =>
		slot.id === slotId ? { ...slot, content } : slot,
	);
}

export function primaryTextContent({
	content,
	textSlots,
}: {
	content?: string | null;
	textSlots?: TextSlot[] | null;
}): string {
	const slots = normalizeTextSlots({ content, textSlots });
	return slots[0]?.content ?? (typeof content === "string" ? content : "");
}

export function slotsFromTemplateTexts(
	texts: Array<{ id: string; content: string; textAlign?: TextAlign }>,
): TextSlot[] {
	return texts.map((t, i) => {
		const slot: TextSlot = {
			id: t.id || `slot${i}`,
			label: `第 ${i + 1} 段文本`,
			content: t.content,
		};
		if (t.textAlign !== undefined) slot.textAlign = t.textAlign;
		return slot;
	});
}
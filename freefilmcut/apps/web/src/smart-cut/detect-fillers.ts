import { isFillerText } from "@/smart-cut/fillers";
import type { SmartCutWord } from "@/smart-cut/types";

export function detectFillers({ words }: { words: SmartCutWord[] }): SmartCutWord[] {
	return words.map((word) => {
		if (!isFillerText(word.text)) {
			return word;
		}
		return { ...word, isFiller: true, suggested: true };
	});
}
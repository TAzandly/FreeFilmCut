const FILLER_LEXICON = new Set([
	"呃",
	"嗯",
	"啊",
	"那个",
	"就是",
	"然后",
	"um",
	"uh",
	"uhh",
	"erm",
]);

export function normalizeFillerText(text: string): string {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, "");
}

export function isFillerText(text: string): boolean {
	return FILLER_LEXICON.has(normalizeFillerText(text));
}
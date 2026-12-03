export type SmartCutWord = {
	id: string;
	text: string;
	start: number;
	end: number;
	isFiller?: boolean;
	suggested?: boolean;
};

export type SmartCutToken =
	| ({ kind: "word" } & SmartCutWord)
	| {
			kind: "pause";
			id: string;
			start: number;
			end: number;
			suggested?: boolean;
	  }
	| {
			kind: "repeat";
			id: string;
			start: number;
			end: number;
			wordIds: string[];
			suggested?: boolean;
	  };

export type SmartCutParagraph = {
	id: string;
	tokenIds: string[];
};

export type SmartCutRange = { start: number; end: number };
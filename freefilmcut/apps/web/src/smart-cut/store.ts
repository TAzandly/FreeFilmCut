import { create } from "zustand";
import { splitParagraphs } from "@/smart-cut/build-transcript";
import type { SmartCutToken, SmartCutParagraph } from "./types";
import type { TranscriptionSegment } from "@/transcription/types";

type Target = { trackId: string; elementId: string; mediaId: string; trimKey: string };

type SmartCutState = {
	isOpen: boolean;
	target: Target | null;
	status: "idle" | "loading" | "ready" | "error";
	error: string | null;
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
	/** ASR segments from the same path as Captions panel; drives paragraph breaks. */
	segments: TranscriptionSegment[] | null;
	selectedIds: Set<string>;
	searchQuery: string;
	/** Text track created by Auto captions; replaced on re-sync / delete rebuild. */
	captionTrackId: string | null;
	openFor: (target: Target) => void;
	close: () => void;
	setAnalysis: (args: {
		tokens: SmartCutToken[];
		segments?: TranscriptionSegment[] | null;
		/** Ignored — paragraphs are rebuilt from tokens + segments. */
		paragraphs?: SmartCutParagraph[];
	}) => void;
	setStatus: (status: SmartCutState["status"], error?: string | null) => void;
	setSelectedIds: (ids: Set<string>) => void;
	setSearchQuery: (q: string) => void;
	updateTargetElementId: (elementId: string) => void;
	setCaptionTrackId: (captionTrackId: string | null) => void;
};

export const useSmartCutStore = create<SmartCutState>((set) => ({
	isOpen: false,
	target: null,
	status: "idle",
	error: null,
	tokens: [],
	paragraphs: [],
	segments: null,
	selectedIds: new Set(),
	searchQuery: "",
	captionTrackId: null,
	openFor: (target) =>
		set({
			isOpen: true,
			target,
			status: "loading",
			error: null,
			tokens: [],
			paragraphs: [],
			segments: null,
			selectedIds: new Set(),
			searchQuery: "",
			captionTrackId: null,
		}),
	close: () =>
		set({
			isOpen: false,
			target: null,
			status: "idle",
			error: null,
			tokens: [],
			paragraphs: [],
			segments: null,
			selectedIds: new Set(),
			searchQuery: "",
			captionTrackId: null,
		}),
	setAnalysis: ({ tokens, segments = null }) =>
		set({
			tokens,
			segments,
			paragraphs: splitParagraphs({ tokens, segments }),
			status: "ready",
			error: null,
		}),
	setStatus: (status, error = null) => set({ status, error }),
	setSelectedIds: (selectedIds) => set({ selectedIds: new Set(selectedIds) }),
	setSearchQuery: (searchQuery) => set({ searchQuery }),
	updateTargetElementId: (elementId) =>
		set((state) =>
			state.target
				? { target: { ...state.target, elementId } }
				: state,
		),
	setCaptionTrackId: (captionTrackId) => set({ captionTrackId }),
}));

import { create } from "zustand";
import type { SmartCutToken, SmartCutParagraph } from "./types";

type Target = { trackId: string; elementId: string; mediaId: string; trimKey: string };

type SmartCutState = {
	isOpen: boolean;
	target: Target | null;
	status: "idle" | "loading" | "ready" | "error";
	error: string | null;
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
	selectedIds: Set<string>;
	searchQuery: string;
	openFor: (target: Target) => void;
	close: () => void;
	setAnalysis: (args: {
		tokens: SmartCutToken[];
		paragraphs: SmartCutParagraph[];
	}) => void;
	setStatus: (status: SmartCutState["status"], error?: string | null) => void;
	setSelectedIds: (ids: Set<string>) => void;
	setSearchQuery: (q: string) => void;
	updateTargetElementId: (elementId: string) => void;
};

export const useSmartCutStore = create<SmartCutState>((set) => ({
	isOpen: false,
	target: null,
	status: "idle",
	error: null,
	tokens: [],
	paragraphs: [],
	selectedIds: new Set(),
	searchQuery: "",
	openFor: (target) =>
		set({
			isOpen: true,
			target,
			status: "loading",
			error: null,
			tokens: [],
			paragraphs: [],
			selectedIds: new Set(),
			searchQuery: "",
		}),
	close: () =>
		set({
			isOpen: false,
			target: null,
			status: "idle",
			error: null,
			tokens: [],
			paragraphs: [],
			selectedIds: new Set(),
			searchQuery: "",
		}),
	setAnalysis: ({ tokens, paragraphs }) =>
		set({ tokens, paragraphs, status: "ready", error: null }),
	setStatus: (status, error = null) => set({ status, error }),
	setSelectedIds: (selectedIds) => set({ selectedIds: new Set(selectedIds) }),
	setSearchQuery: (searchQuery) => set({ searchQuery }),
	updateTargetElementId: (elementId) =>
		set((state) =>
			state.target
				? { target: { ...state.target, elementId } }
				: state,
		),
}));
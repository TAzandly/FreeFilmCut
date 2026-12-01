import { create } from "zustand";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";

type CatalogStoreState = {
	entries: PackCatalogEntry[];
	/** True after local + builtin index pass finished (may still be filling posters). */
	ready: boolean;
	upsertEntry: (entry: PackCatalogEntry) => void;
	upsertEntries: (entries: PackCatalogEntry[]) => void;
	removeEntry: (packId: string) => void;
	getEntry: (packId: string) => PackCatalogEntry | undefined;
	setReady: (ready: boolean) => void;
	replacePosterUrl: (args: {
		packId: string;
		posterUrl: string | null;
		hoverUrl?: string | null;
	}) => void;
};

function revokeIfBlob(url: string | null | undefined) {
	if (url && url.startsWith("blob:")) {
		try {
			URL.revokeObjectURL(url);
		} catch {
			/* ignore */
		}
	}
}

export const usePackCatalogStore = create<CatalogStoreState>((set, get) => ({
	entries: [],
	ready: false,

	upsertEntry: (entry) => {
		set((state) => {
			const prev = state.entries.find((e) => e.id === entry.id);
			if (prev) {
				if (prev.posterUrl && prev.posterUrl !== entry.posterUrl) {
					revokeIfBlob(prev.posterUrl);
				}
				if (prev.hoverUrl && prev.hoverUrl !== entry.hoverUrl) {
					revokeIfBlob(prev.hoverUrl);
				}
			}
			const without = state.entries.filter(
				(e) =>
					e.id !== entry.id &&
					!(
						entry.sourceFileName &&
						e.sourceFileName &&
						e.sourceFileName.toLowerCase() ===
							entry.sourceFileName.toLowerCase() &&
						e.origin === entry.origin
					),
			);
			return { entries: [...without, entry] };
		});
	},

	upsertEntries: (entries) => {
		for (const entry of entries) {
			get().upsertEntry(entry);
		}
	},

	removeEntry: (packId) => {
		set((state) => {
			const victim = state.entries.find((e) => e.id === packId);
			if (victim) {
				revokeIfBlob(victim.posterUrl);
				revokeIfBlob(victim.hoverUrl);
			}
			return {
				entries: state.entries.filter((e) => e.id !== packId),
			};
		});
	},

	getEntry: (packId) => get().entries.find((e) => e.id === packId),

	setReady: (ready) => set({ ready }),

	replacePosterUrl: ({ packId, posterUrl, hoverUrl }) => {
		set((state) => ({
			entries: state.entries.map((entry) => {
				if (entry.id !== packId) return entry;
				if (entry.posterUrl && entry.posterUrl !== posterUrl) {
					revokeIfBlob(entry.posterUrl);
				}
				const nextHover =
					hoverUrl === undefined ? entry.hoverUrl : hoverUrl;
				if (
					hoverUrl !== undefined &&
					entry.hoverUrl &&
					entry.hoverUrl !== hoverUrl
				) {
					revokeIfBlob(entry.hoverUrl);
				}
				return {
					...entry,
					posterUrl,
					hoverUrl: nextHover,
				};
			}),
		}));
	},
}));

export function getPackCatalogSnapshot(): PackCatalogEntry[] {
	return usePackCatalogStore.getState().entries;
}

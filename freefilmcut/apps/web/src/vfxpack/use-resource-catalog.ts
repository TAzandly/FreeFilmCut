"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { listResourceCatalog } from "@/vfxpack/catalog-sources";
import type { PrimaryVfxPackType } from "@/vfxpack/types";

const PAGE_SIZE = 60;

export function useResourceCatalog({
	types,
	query = "",
}: {
	types?: PrimaryVfxPackType | PrimaryVfxPackType[] | null;
	query?: string;
}) {
	const entries = usePackCatalogStore((s) => s.entries);
	const ready = usePackCatalogStore((s) => s.ready);
	const [items, setItems] = useState<PackCatalogEntry[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>("0");
	const [isLoading, setIsLoading] = useState(false);
	const requestGen = useRef(0);

	const typeKey = useMemo(() => {
		if (!types) return "";
		return Array.isArray(types) ? types.join(",") : types;
	}, [types]);

	const reload = useCallback(async () => {
		const gen = ++requestGen.current;
		setIsLoading(true);
		try {
			const page = await listResourceCatalog({
				type: types ?? null,
				query,
				cursor: "0",
				limit: PAGE_SIZE,
			});
			if (gen !== requestGen.current) return;
			setItems(page.items);
			setNextCursor(page.nextCursor);
		} finally {
			if (gen === requestGen.current) setIsLoading(false);
		}
	}, [types, query]);

	useEffect(() => {
		void reload();
	}, [reload, entries, ready, typeKey]);

	const loadMore = useCallback(async () => {
		if (!nextCursor || isLoading) return;
		const gen = requestGen.current;
		setIsLoading(true);
		try {
			const page = await listResourceCatalog({
				type: types ?? null,
				query,
				cursor: nextCursor,
				limit: PAGE_SIZE,
			});
			if (gen !== requestGen.current) return;
			setItems((prev) => {
				const seen = new Set(prev.map((p) => p.id));
				const merged = [...prev];
				for (const item of page.items) {
					if (seen.has(item.id)) continue;
					merged.push(item);
				}
				return merged;
			});
			setNextCursor(page.nextCursor);
		} finally {
			if (gen === requestGen.current) setIsLoading(false);
		}
	}, [nextCursor, isLoading, types, query]);

	return {
		items,
		hasMore: nextCursor != null,
		isLoading,
		loadMore,
		reload,
		ready,
	};
}

"use client";

import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { List, type RowComponentProps } from "react-window";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { cn } from "@/utils/ui";

const DEFAULT_MIN_CELL = 96;
const DEFAULT_GAP = 8;
const DEFAULT_ROW_EXTRA = 28; // label under card
const OVERSCAN = 4;

export type VirtualGridItem = {
	id: string;
	updatedAt?: number;
};

export function LazyCatalogThumb({
	entry,
	className,
}: {
	entry: PackCatalogEntry;
	className?: string;
}) {
	const imgRef = useRef<HTMLImageElement>(null);
	const [hovering, setHovering] = useState(false);
	const [playId, setPlayId] = useState(0);
	const poster = entry.posterUrl;
	const hover = entry.hoverUrl;
	// Re-import keeps the same pack id; remount when catalog row is rewritten.
	const thumbGen = entry.updatedAt || 0;

	useEffect(() => {
		const img = imgRef.current;
		if (!img) return;
		if (hovering && hover) {
			img.src = "";
			img.src = hover;
			return;
		}
		if (poster) img.src = poster;
		else img.removeAttribute("src");
	}, [hovering, hover, poster, playId, thumbGen]);

	if (!poster) {
		return (
			<div
				className={cn(
					"bg-muted/40 text-muted-foreground flex size-full items-center justify-center text-[10px]",
					className,
				)}
			>
				—
			</div>
		);
	}

	return (
		// eslint-disable-next-line @next/next/no-img-element
		<img
			ref={imgRef}
			src={poster}
			alt=""
			loading="lazy"
			decoding="async"
			className={cn("size-full object-cover", className)}
			draggable={false}
			onMouseEnter={() => {
				if (!hover) return;
				setPlayId((v) => v + 1);
				setHovering(true);
			}}
			onMouseLeave={() => setHovering(false)}
		/>
	);
}

type GridRowProps<T extends VirtualGridItem> = {
	items: T[];
	columnCount: number;
	gap: number;
	renderItem: (entry: T) => ReactNode;
	onNearEnd?: () => void;
	rowCount: number;
};

function GridRow<T extends VirtualGridItem>({
	index,
	style,
	items,
	columnCount,
	gap,
	renderItem,
	onNearEnd,
	rowCount,
}: RowComponentProps<GridRowProps<T>>) {
	useEffect(() => {
		if (index >= rowCount - 2) onNearEnd?.();
	}, [index, rowCount, onNearEnd]);

	const start = index * columnCount;
	const slice = items.slice(start, start + columnCount);
	return (
		<div style={style} className="box-border px-0.5">
			<div
				className="grid h-full"
				style={{
					gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
					gap,
				}}
			>
					{slice.map((entry) => (
						<div
							key={`${entry.id}:${entry.updatedAt || 0}`}
							className="min-w-0"
						>
							{renderItem(entry)}
						</div>
					))}
			</div>
		</div>
	);
}

function GridRowComponent<T extends VirtualGridItem>(
	props: RowComponentProps<GridRowProps<T>>,
) {
	return GridRow(props);
}

export function VirtualResourceGrid<T extends VirtualGridItem>({
	items,
	renderItem,
	hasMore,
	onLoadMore,
	minCellWidth = DEFAULT_MIN_CELL,
	gap = DEFAULT_GAP,
	rowExtra = DEFAULT_ROW_EXTRA,
	className,
	empty,
}: {
	items: T[];
	renderItem: (entry: T) => ReactNode;
	hasMore?: boolean;
	onLoadMore?: () => void;
	minCellWidth?: number;
	gap?: number;
	rowExtra?: number;
	className?: string;
	empty?: ReactNode;
}) {
	const hostRef = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(320);
	const [height, setHeight] = useState(400);

	useEffect(() => {
		const el = hostRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect;
			if (!box) return;
			setWidth(Math.max(1, Math.floor(box.width)));
			setHeight(Math.max(1, Math.floor(box.height)));
		});
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const columnCount = Math.max(
		1,
		Math.floor((width + gap) / (minCellWidth + gap)),
	);
	const rowCount = Math.max(1, Math.ceil(items.length / columnCount));
	const rowHeight = minCellWidth + gap + rowExtra;

	const loadMore = useCallback(() => {
		if (hasMore) onLoadMore?.();
	}, [hasMore, onLoadMore]);

	const rowProps = useMemo(
		() => ({
			items,
			columnCount,
			gap,
			renderItem,
			onNearEnd: loadMore,
			rowCount,
		}),
		[items, columnCount, gap, renderItem, loadMore, rowCount],
	);

	if (items.length === 0) {
		return (
			<div ref={hostRef} className={cn("min-h-[140px] w-full", className)}>
				{empty}
			</div>
		);
	}

	return (
		<div ref={hostRef} className={cn("h-full min-h-[200px] w-full", className)}>
			<List
				rowCount={rowCount}
				rowHeight={rowHeight}
				overscanCount={OVERSCAN}
				rowComponent={GridRowComponent}
				rowProps={rowProps}
				style={{ height, width: "100%" }}
			/>
		</div>
	);
}

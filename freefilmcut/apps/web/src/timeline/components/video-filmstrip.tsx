"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RetimeConfig } from "@/timeline";
import {
	filmstripCacheKey,
	peekFilmstripFrame,
	requestFilmstripFrame,
	subscribeFilmstripCache,
} from "@/media/filmstrip-cache";
import {
	filmstripTileSourceSec,
	visibleFilmstripTileRange,
} from "@/media/filmstrip-tiles";

function findScrollParent(node: HTMLElement | null): HTMLElement | null {
	let current: HTMLElement | null = node;
	while (current) {
		const style = getComputedStyle(current);
		const overflowX = style.overflowX;
		if (
			overflowX === "auto" ||
			overflowX === "scroll" ||
			overflowX === "overlay"
		) {
			return current;
		}
		current = current.parentElement;
	}
	return null;
}

export function VideoFilmstrip({
	mediaId,
	file,
	pixelsPerSecond,
	clipDurationSec,
	trimStartSec,
	retime,
	reversed = false,
	tileWidthPx,
	tileHeightPx,
}: {
	mediaId: string;
	file: File;
	pixelsPerSecond: number;
	clipDurationSec: number;
	trimStartSec: number;
	retime?: RetimeConfig;
	reversed?: boolean;
	tileWidthPx: number;
	tileHeightPx: number;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const scrollParentRef = useRef<HTMLElement | null>(null);
	const [tick, setTick] = useState(0);
	const [tiles, setTiles] = useState<
		Array<{ index: number; left: number; url: string | null }>
	>([]);

	const refreshVisible = useCallback(() => {
		const container = containerRef.current;
		if (!container) return;

		const containerRect = container.getBoundingClientRect();
		const clipWidthPx = containerRect.width;
		if (clipWidthPx <= 0 || tileWidthPx <= 0) {
			setTiles([]);
			return;
		}

		const scrollParent = scrollParentRef.current;
		let visibleLeftPx: number;
		let visibleRightPx: number;
		if (scrollParent) {
			const parentRect = scrollParent.getBoundingClientRect();
			visibleLeftPx = Math.max(0, parentRect.left - containerRect.left);
			visibleRightPx = Math.min(
				clipWidthPx,
				parentRect.right - containerRect.left,
			);
		} else {
			visibleLeftPx = Math.max(0, -containerRect.left);
			visibleRightPx = Math.min(
				clipWidthPx,
				window.innerWidth - containerRect.left,
			);
		}

		const { start, end } = visibleFilmstripTileRange({
			clipWidthPx,
			tileWidthPx,
			visibleLeftPx,
			visibleRightPx,
		});

		const next: Array<{ index: number; left: number; url: string | null }> =
			[];
		for (let i = start; i < end; i++) {
			const sourceSec = filmstripTileSourceSec({
				tileIndex: i,
				tileWidthPx,
				pixelsPerSecond,
				clipDurationSec,
				trimStartSec,
				retime,
				reversed,
			});
			const key = filmstripCacheKey({ mediaId, sourceSec });
			const url = peekFilmstripFrame(key);
			next.push({ index: i, left: i * tileWidthPx, url });
			if (!url) {
				void requestFilmstripFrame({ mediaId, file, sourceSec });
			}
		}
		setTiles(next);
	}, [
		mediaId,
		file,
		pixelsPerSecond,
		clipDurationSec,
		trimStartSec,
		retime,
		reversed,
		tileWidthPx,
		tick,
	]);

	useEffect(() => {
		return subscribeFilmstripCache(() => {
			setTick((n) => n + 1);
		});
	}, []);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		scrollParentRef.current = findScrollParent(container);

		refreshVisible();

		const onScrollOrResize = () => {
			refreshVisible();
		};
		const scrollParent = scrollParentRef.current;
		scrollParent?.addEventListener("scroll", onScrollOrResize, {
			passive: true,
		});
		window.addEventListener("resize", onScrollOrResize);
		const ro = new ResizeObserver(onScrollOrResize);
		ro.observe(container);

		return () => {
			scrollParent?.removeEventListener("scroll", onScrollOrResize);
			window.removeEventListener("resize", onScrollOrResize);
			ro.disconnect();
		};
	}, [refreshVisible]);

	return (
		<div
			ref={containerRef}
			className="absolute inset-0 overflow-hidden pointer-events-none"
			aria-hidden
		>
			{tiles.map((tile) =>
				tile.url ? (
					// eslint-disable-next-line @next/next/no-img-element -- dynamic data-URL filmstrip tiles
					<img
						key={tile.index}
						src={tile.url}
						alt=""
						draggable={false}
						style={{
							position: "absolute",
							left: tile.left,
							top: 0,
							width: tileWidthPx,
							height: tileHeightPx,
							objectFit: "cover",
						}}
					/>
				) : null,
			)}
		</div>
	);
}

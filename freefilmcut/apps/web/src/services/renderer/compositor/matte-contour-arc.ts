/**
 * Moore-neighborhood contour trace → per-edge-pixel arc length (px).
 * Used so dashed stroke can `fract(arcLen / period)` along the silhouette path.
 */

export type MatteContourArcField = {
	/** Row-major; value = arc length in pixels, 0 = not an edge seed. */
	data: Float32Array;
	width: number;
	height: number;
};

const THRESHOLD = 128;

/** 8-connected directions, clockwise from east. */
const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1] as const;
const DIR_Y = [0, 1, 1, 1, 0, -1, -1, -1] as const;

function pixIndex(x: number, y: number, width: number): number {
	return y * width + x;
}

function isFg({
	pixels,
	x,
	y,
	width,
	height,
}: {
	pixels: Uint8Array | Uint8ClampedArray;
	x: number;
	y: number;
	width: number;
	height: number;
}): boolean {
	if (x < 0 || y < 0 || x >= width || y >= height) return false;
	return pixels[pixIndex(x, y, width) * 4]! >= THRESHOLD;
}

function isBoundaryPixel({
	pixels,
	x,
	y,
	width,
	height,
}: {
	pixels: Uint8Array | Uint8ClampedArray;
	x: number;
	y: number;
	width: number;
	height: number;
}): boolean {
	if (!isFg({ pixels, x, y, width, height })) return false;
	for (let i = 0; i < 8; i++) {
		if (
			!isFg({
				pixels,
				x: x + DIR_X[i]!,
				y: y + DIR_Y[i]!,
				width,
				height,
			})
		) {
			return true;
		}
	}
	return false;
}

/**
 * Build an arc-length field from a binary-ish RGBA matte buffer (row-major).
 * Each visited boundary pixel stores distance traveled along its contour.
 */
export function buildMatteContourArcField({
	pixels,
	width,
	height,
}: {
	pixels: Uint8Array | Uint8ClampedArray;
	width: number;
	height: number;
}): MatteContourArcField {
	const w = Math.max(1, Math.floor(width));
	const h = Math.max(1, Math.floor(height));
	const data = new Float32Array(w * h);
	const visited = new Uint8Array(w * h);

	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const startIdx = pixIndex(x, y, w);
			if (
				visited[startIdx] ||
				!isBoundaryPixel({ pixels, x, y, width: w, height: h })
			) {
				continue;
			}

			let entryDir = 0;
			for (let i = 0; i < 8; i++) {
				if (
					!isFg({
						pixels,
						x: x + DIR_X[i]!,
						y: y + DIR_Y[i]!,
						width: w,
						height: h,
					})
				) {
					entryDir = i;
					break;
				}
			}

			let cx = x;
			let cy = y;
			let dir = entryDir;
			let arc = 0;
			let guard = w * h * 2 + 8;
			let closed = false;

			while (guard-- > 0) {
				const idx = pixIndex(cx, cy, w);
				if (!visited[idx]) {
					visited[idx] = 1;
					data[idx] = arc;
				}

				// Prefer left-turn: start just after the reverse of entry dir.
				const back = (dir + 4) % 8;
				let nextDir = -1;
				for (let step = 0; step < 8; step++) {
					const d = (back + 1 + step) % 8;
					const nx = cx + DIR_X[d]!;
					const ny = cy + DIR_Y[d]!;
					if (
						isBoundaryPixel({
							pixels,
							x: nx,
							y: ny,
							width: w,
							height: h,
						})
					) {
						nextDir = d;
						break;
					}
				}
				if (nextDir < 0) break;

				const nx = cx + DIR_X[nextDir]!;
				const ny = cy + DIR_Y[nextDir]!;
				const stepLen =
					DIR_X[nextDir] !== 0 && DIR_Y[nextDir] !== 0
						? Math.SQRT2
						: 1;
				arc += stepLen;
				cx = nx;
				cy = ny;
				dir = nextDir;

				if (cx === x && cy === y) {
					closed = true;
					break;
				}
			}

			// Tiny open spur: still keep whatever arc we wrote.
			void closed;
		}
	}

	return { data, width: w, height: h };
}

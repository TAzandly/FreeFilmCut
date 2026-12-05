import type { LoadedVfxPack } from "@/vfxpack/types";

function normalizeZipPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function stripPackPrefix(path: string): string {
	const normalized = normalizeZipPath(path);
	if (normalized === "pack" || normalized.startsWith("pack/")) {
		return normalized.slice("pack/".length);
	}
	return normalized;
}

function guessMediaMime(path: string): string {
	const lower = path.toLowerCase();
	if (lower.endsWith(".png")) return "image/png";
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
	if (lower.endsWith(".webp")) return "image/webp";
	if (lower.endsWith(".gif")) return "image/gif";
	if (lower.endsWith(".bmp")) return "image/bmp";
	if (lower.endsWith(".ttf") || lower.endsWith(".otf")) return "font/ttf";
	if (lower.endsWith(".woff")) return "font/woff";
	if (lower.endsWith(".mp4")) return "video/mp4";
	if (lower.endsWith(".webm")) return "video/webm";
	if (lower.endsWith(".mov")) return "video/quicktime";
	return "application/octet-stream";
}

function candidateKeys(texPath: string): string[] {
	const raw = normalizeZipPath(String(texPath || "").trim());
	if (!raw) return [];
	const clean = stripPackPrefix(raw);
	const leaf = clean.split("/").pop() || clean;
	const keys = [raw, clean, `pack/${clean}`, leaf, `textures/${leaf}`];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const k of keys) {
		if (!k || seen.has(k)) continue;
		seen.add(k);
		out.push(k);
	}
	return out;
}

function findBytes(
	pack: Pick<LoadedVfxPack, "files">,
	texPath: string,
): { key: string; bytes: Uint8Array } | null {
	for (const key of candidateKeys(texPath)) {
		const bytes = pack.files.get(key);
		if (bytes && bytes.byteLength > 0) return { key, bytes };
	}
	const want = stripPackPrefix(texPath).split("/").pop() || "";
	if (!want) return null;
	for (const [key, bytes] of pack.files) {
		const leaf = key.split("/").pop() || "";
		if (leaf === want && bytes && bytes.byteLength > 0) {
			return { key, bytes };
		}
	}
	return null;
}

function findObjectUrl(
	pack: Pick<LoadedVfxPack, "objectUrls">,
	texPath: string,
): string | null {
	for (const key of candidateKeys(texPath)) {
		const url = pack.objectUrls.get(key);
		if (url) return url;
	}
	const want = stripPackPrefix(texPath).split("/").pop() || "";
	if (!want) return null;
	for (const [key, url] of pack.objectUrls) {
		const leaf = key.split("/").pop() || "";
		if (leaf === want && url) return url;
	}
	return null;
}

/**
 * Resolve a pack-relative texture/media path to a loadable URL.
 * Prefers existing objectUrls; otherwise creates a blob URL from pack.files
 * and stores it under the cleaned key.
 */
export function resolvePackMediaUrl(
	pack: Pick<LoadedVfxPack, "files" | "objectUrls">,
	texPath: string,
	opts?: { mime?: string; preferFreshFromFiles?: boolean },
): string {
	if (!texPath) return "";
	if (
		texPath.startsWith("http") ||
		texPath.startsWith("blob:") ||
		texPath.startsWith("data:") ||
		texPath.startsWith("rt:")
	) {
		return texPath;
	}

	if (!opts?.preferFreshFromFiles) {
		const existing = findObjectUrl(pack, texPath);
		if (existing) return existing;
	}

	const hit = findBytes(pack, texPath);
	if (hit) {
		const storeKey = stripPackPrefix(hit.key) || hit.key;
		const mime = opts?.mime || guessMediaMime(storeKey);
		const copy = hit.bytes.slice();
		const url = URL.createObjectURL(new Blob([copy], { type: mime }));
		pack.objectUrls.set(storeKey, url);
		return url;
	}

	if (opts?.preferFreshFromFiles) {
		const existing = findObjectUrl(pack, texPath);
		if (existing) return existing;
	}

	return "";
}

/**
 * Copy media bytes from source → dest and mint dest-owned blob URLs.
 * Avoids sharing blob: URLs that a catalog invalidate may revoke.
 */
export function graftPackMediaAssets({
	source,
	dest,
}: {
	source: Pick<LoadedVfxPack, "files" | "objectUrls">;
	dest: Pick<LoadedVfxPack, "files" | "objectUrls">;
}): void {
	for (const [k, bytes] of source.files) {
		const rel = stripPackPrefix(k);
		if (!rel || rel.endsWith("/")) continue;
		if (!dest.files.has(rel)) dest.files.set(rel, bytes);
	}
	for (const [k, bytes] of dest.files) {
		const lower = k.toLowerCase();
		if (!/\.(png|jpe?g|webp|gif|bmp|ttf|otf|woff|mp4|webm|mov)$/i.test(lower)) {
			continue;
		}
		if (dest.objectUrls.has(k)) continue;
		const fromSrc =
			source.objectUrls.get(k) ||
			source.objectUrls.get(`pack/${k}`) ||
			null;
		// Prefer fresh blob from bytes so dest outlives source URL revoke.
		if (bytes && bytes.byteLength > 0) {
			const mime = guessMediaMime(k);
			const copy = bytes.slice();
			dest.objectUrls.set(
				k,
				URL.createObjectURL(new Blob([copy], { type: mime })),
			);
			continue;
		}
		if (fromSrc) dest.objectUrls.set(k, fromSrc);
	}
	// Source may have objectUrls without files (legacy); copy missing keys.
	for (const [k, url] of source.objectUrls) {
		const rel = stripPackPrefix(k);
		if (!rel || dest.objectUrls.has(rel)) continue;
		if (!dest.files.has(rel)) dest.objectUrls.set(rel, url);
	}
}

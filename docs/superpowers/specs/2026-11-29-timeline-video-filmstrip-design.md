# Timeline video filmstrip (lazy tiles)

## Goal

Replace the timeline’s single-frame CSS tile repeat for **video** clips with a **time-aligned filmstrip**: each visible tile shows the frame at that clip’s media time. Images stay single-frame tiled.

## Decisions (approved)

| Topic | Choice |
|-------|--------|
| Sampling | Lazy per visible tile (viewport) |
| Loading placeholder | Muted grey + existing `thumbnailUrl` repeat underneath |
| Approach | Mediabunny seek + in-memory LRU; mirror waveform viewport pattern |
| Persist | Memory only (no IndexedDB / import-time sprite) |

## Current behavior

`TiledMediaContent` (`timeline-element.tsx`) uses `mediaAsset.thumbnailUrl` once and `background-repeat: repeat-x`. Import path (`readVideoFile`) samples ~1s via `VideoSampleSink.getSample(1)`.

## UI

- **Video:** base layer = today’s thumbnail repeat; overlay = filmstrip tiles.
- **Tile size:** `width = trackHeight × (16/9)`, height = track height (same `THUMBNAIL_ASPECT_RATIO` as today).
- **Only viewport tiles** (clip ∩ scroll parent / window); on scroll / zoom / resize, recompute and fetch missing tiles.
- **Image:** unchanged single-frame repeat.

## Time mapping

For tile index `i` (left edge of clip = 0):

- `x = (i + 0.5) * tileWidth`
- `clipLocalSec = x / pixelsPerSecond`
- `sourceSec = getMappedSourceTime({ localTimeSec: clipLocalSec, trimStart, duration, retime, reversed, … })` — same helper as playback / `AudioWaveform` (`@/retime`).

Clamp `sourceSec` into the decodable source range. Trim / retime / reverse must move tile contents, not only the clip box.

## Decode + cache

- **API:** mediabunny `Input` + `VideoSampleSink.getSample(sourceSec)` on the asset `File` (same stack as import thumbnail).
- **Cache key:** `${mediaId}:${quantizedSourceSec}` (quantize ~1/30s or nearest keyframe-friendly step).
- **Value:** `ImageBitmap` or `blob:` URL; revoke / close on eviction.
- **LRU:** bounded (order of 64–128 entries global, or per-media soft cap); drop tiles that leave the viewport when under pressure.
- **Inflight coalescing:** duplicate keys share one promise.
- **Concurrency:** small queue (1–2) so seeks don’t stampede the main thread.
- **Failure:** leave that tile transparent so the base thumbnail shows through.
- **Undecodable codecs:** keep base thumbnail only (same as today’s import toast path).

## Module layout

| Piece | Responsibility |
|-------|----------------|
| `media/filmstrip-cache.ts` | Open sink per media, `getFrame(mediaId, file, sourceSec)`, LRU + coalesce |
| `timeline/components/video-filmstrip.tsx` | Visible tile math, subscribe to cache, render `<img>` / canvas tiles |
| `timeline-element.tsx` `TiledMediaContent` | Video → filmstrip; image unchanged; pass `pixelsPerSecond`, trim/retime/reverse |

Optional: tiny pure helpers (tile count, sourceSec for index) unit-tested without DOM.

## Non-goals (v1)

- Disk / IndexedDB persistence
- Pre-extract full-clip sprites on import
- Web Worker decode pipeline
- Changing image clip tiling
- Perfect keyframe-accurate scrub (nearest sample is enough)

## Success criteria

1. Long video clip shows **different** frames along its length when zoomed enough for multiple tiles.
2. Changing **trim** / **retime** / **reverse** updates which source times tiles request.
3. Scroll / zoom does not freeze the UI; tiles fill in progressively over the placeholder.
4. Image clips and audio waveforms behave as today.

## Risks

- Seek cost on large files → concurrency limit + LRU + placeholder.
- `getSample` may return nearest keyframe → acceptable for timeline chrome.
- Many clips on screen → share one cache; prefer visible clips in the queue.

# Smart-cut auto captions

**Date:** 2026-12-04  
**Status:** Approved

## Goal

Add an「自动字幕」button beside the smart-cut search box. Clicking syncs the current口播 transcript onto a dedicated subtitle track. Re-click replaces that track. Deleting words/pauses in smart-cut also updates that track’s cue text and order.

## Behavior

1. **Button** — Right of search input; disabled while status ≠ `ready` or no word tokens.
2. **Sync** — Build caption cues from remaining `word` tokens (same packing rules as `buildCaptionChunks`). Map virtual-local times through the contiguous media chain to timeline absolute times. Insert via existing subtitle builder.
3. **Replace** — Store `captionTrackId` in smart-cut store. On sync, if that track still exists, remove it first, then insert a fresh text track.
4. **Delete linkage** — After a smart-cut delete, if `captionTrackId` is set and the track exists, rebuild cues from remapped word tokens and replace that track’s contents (remove track + re-insert, update stored id). Unrelated subtitle tracks untouched.
5. **Close** — Clearing smart-cut state clears `captionTrackId` (track itself remains on the timeline).

## Out of scope

- Captions panel Generate transcript
- Auto-opening captions UI
- Custom caption styles

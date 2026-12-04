# Smart-cut auto captions Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Sync smart-cut transcript to a replaceable subtitle track; keep it updated on delete.

**Architecture:** Pure helpers build caption cues from word tokens; sync module removes prior `captionTrackId` then inserts; store holds the id; panel button + delete handler call sync.

**Tech Stack:** Zustand store, existing `insertCaptionChunksAsTextTrack` / `RemoveTrackCommand`, media-chain time mapping.

---

### Task 1: tokens → caption chunks + tests
- [ ] `smart-cut/captions-from-tokens.ts` + unit tests

### Task 2: syncCaptions helper
- [ ] `smart-cut/sync-captions.ts` — chain map, remove old track, insert, return trackId

### Task 3: store + panel button
- [ ] `captionTrackId` on store; button beside search

### Task 4: delete → re-sync
- [ ] After delete in transcript-view, rebuild linked captions if track id set

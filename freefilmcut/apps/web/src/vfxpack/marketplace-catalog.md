# Marketplace catalog (stub)

`marketplaceCatalogSource` in `catalog-sources.ts` is the plug-in point for the future asset store.

## Contract

Implement `CatalogSource`:

- `list({ type, query, cursor, limit })` — server-paginated rows as `PackCatalogEntry` with `origin: "market"`.
- `ensurePoster(entry)` — return a CDN/thumbnail URL (no zip download).
- `openPackBytes(entry)` — download the `.vfxpack` blob for `ensureHydratedPack`.

Register the source beside `localUserPackSource` in `listCatalogSources` / `listResourceCatalog`. UI panels already use `useResourceCatalog` + `VirtualResourceGrid`, so they do not need a rewrite for infinite scroll.

## Versioning

`PackCatalogEntry.version` / `updatedAt` support incremental updates: replace the entry, clear hydrate LRU for that id, refresh poster cache.

# Generated Data Contracts

`node tools/build/validate-data-contracts.mjs` validates generated data after `npm run build` and before the public artifact is assembled.

Current checked contracts:

- `data/race-desk/registry.v1.json`: hand-reviewed race identity and source bindings; see [Race Desk context](../race-desk/context.md). Missing optional mappings are reported, not build failures.
- `.build/rendered/blog-module/blog-index-data.json`: compact blog index `v: 2`, capped at 192 KiB. Split the index before reaching the cap; schema and per-field limits still apply.
- `.build/blog-source-cache.json`: local incremental metadata cache for article builds and tooling.
- `.build/rendered/blog-module/home-latest.json`: homepage latest-articles payload, at most 4 posts: `[0]` is the cover story, `[1..3]` fill the journal. Optional `deck` (≤240 chars) and `lede` (≤320 chars) are whole sentences from the article's opening paragraph, used by the cover instead of the truncated `excerpt`.
- `standings/standings-cache.json`: Jolpica standings snapshot.
- `standings/rounds/<season>-<round>.json`: immutable per-round standings snapshot (same shape as the cache plus `raceName`); `season`/`round` in both standings payloads must match the file name.
- `standings/dirty-air-cache.json`: dirty-air cache `version: 1` (build input, not published).
- `standings/dirty-air/index.json` + `standings/dirty-air/<session_key>.json`: the published split of the dirty-air cache: session metadata, then one file per session loaded on selection.
- `standings/debrief-cache.json`: Friday debrief cache `version: 2`.
- `.build/assets/asset-manifest.json` and `.build/rendered/sitemap.xml`.

`data/blog-legacy-posts.json` is the authored archive metadata input for the 202 source-less articles. It records their editorial metadata and reviewed order for tied publication times. Keep it frozen except for a reviewed metadata correction or an intentional change to the source-less archive. The build combines it with source-backed article metadata to produce the index and cache.

When a versioned generated format changes, update the validator and record the migration here:

- `blog-index-data` `v: 2`: compact rows are `[id, title, authorIndex, date, thumbnailWidth, thumbnailHeight, excerpt, readingTime, categoryIndexes]`. `categoryIndexes[0]` is the primary category (the one that carries the colour signal); the rest follow in taxonomy order. Top-level `h` and `s` are run-length flag strings (comma-separated runs of a `0`/`1` marker plus a base36 length, covering every row): `h` = the `-card.webp` thumbnail exists; `s` = the folder has a `source.txt` the author tools can edit (source-less legacy articles are read-only there). `s` is optional for older payloads.
- `dirty-air-cache` `version: 1`: sessions contain normalized rows, proximity counts, and timeline segments.
- `debrief-cache` `version: 2`: rounds contain driver and team-level Friday debrief arrays.

# Deploying F1 Stories

GitHub Pages serves one artifact at [f1-stories.gr](https://f1-stories.gr/). The [source lock](../../config/ecosystem-sources.json) specifies the version, path and Node.js major for each application. Both `releaseReady` and `enabled` are set.

## What goes into a release

| Application | Public path | Build | Node.js |
| --- | --- | --- | --- |
| Main site, articles, THE GRID and Race Desk | `/` | `build:public` | 22 |
| Telemetry | `/telemetry/` | `build:f1stories` | 22 |
| Ghost Car | `/ghostcar/` | `build:f1stories` | 22 |
| TYRES | `/tyres/` | `build:f1stories` | 24 |
| BetCast | `/betcast/` | `build:f1stories` | 22 |

The [main build](static-publishing-model.md#build-flow) writes `dist/` and keeps the fallback pages. The [assembler](../../tools/deploy/assemble.mjs) replaces the recognized Ghost Car and TYRES stubs with their application builds. The `/f1telemetry/` entry forwards the query and fragment to `/telemetry/`.

Main owns the root sitemap, robots file and 404 page. Each indexable application page has a canonical URL under its product path and appears once in the sitemap. TYRES embeds and error pages use `noindex`.

## Build and verify

Use a clean checkout with full history. The blog uses the first commit that added each article to resolve publication order within a day. Release builds reject dirty or mismatched sources. Main and the pinned applications build in separate directories. The build records revisions and runtime versions in `deployment-manifest.json`.

With Node.js 22 on the path, supply the directory containing the Node.js 24 binary for TYRES. Its image renderer also needs Chromium and the browser's system libraries.

```sh
npm ci
npm run build:ecosystem -- --node-bin 24=/path/to/node24/bin
npm run test:integration
```

When updating a pin, use the full SHA of a merged revision and verify that its tree matches the reviewed changes. Run [Ecosystem acceptance](../../.github/workflows/aggregate-dry-run.yml) on the proposed pins. It exercises the assembled site without publishing it.

## When Pages runs

[Site Maintenance](../../.github/workflows/publish-blog.yml) handles pushes to `main` and scheduled standings updates. [Publish Article](../../.github/workflows/auto-publish-author-pr.yml) calls [Deploy Pages](../../.github/workflows/deploy-pages.yml) directly after an automatic merge. The Intelligence workflow requests a deployment after publishing a changed encrypted snapshot. The [CI guide](../ci/README.md) describes the release checks and cache reuse.

Telemetry, Ghost Car and BetCast read public APIs in the browser. TYRES uses pinned code with fresh data from its configured `main` branch. The build records the data commit and digest, runs `weekend:update` and checks that the snapshot was generated during the build. TYRES labels forecasts older than 24 hours as stale.

Deploy Pages schedules a daily run at 06:41 UTC. Extra Thursday–Monday slots at 00:41, 12:41 and 18:41 UTC follow the [race calendar](../../config/f1-calendar-2027.json). The window starts 15 days before practice one and ends 24 hours after the race starts. For other years the [scheduler](../../tools/deploy/race-window.mjs) uses Jolpica dates from 17 days before race day through the following day. If the lookup fails, the extra run can proceed. Scheduled builds skip a refresh when the public manifest shows fresh TYRES data from the last three hours for the same main commit, or when aggregation is disabled.

## Shared origin

All applications share browser storage and host cookies. Only `f1stories-theme` is intentionally shared. Namespace other keys by product, keep credentials out of storage and keep the author tools out of application frames. Assembly preserves the [main site's CSP](security-headers.md) and leaves analytics and consent scripts out of the other applications. Build jobs have no Pages write privileges. The deployment job publishes the validated artifact.

## Release checks and rollback

1. Compare the public deployment manifest with the reviewed revisions. Check each application root, its assets, canonical URL, sharing metadata and sitemap entry.
2. Open a TYRES race and embed, Telemetry's interactive page, an article with a BetCast embed, an author page and THE GRID. Check data loading and the query and fragment on a legacy Telemetry link.
3. To restore a previous release, revert the affected source or pin change and run Deploy Pages. To publish only Main, set `enabled` to `false` in the source lock through review and deploy. Check the fallback pages and keep DNS, HTTPS and the child Pages settings unchanged.

Old github.io sites have separate deployments. The [redirect builder](../../tools/deploy/redirects.mjs) prepares client-side compatibility pages that preserve query and fragment. Publishing them requires a separate review in each repository.

The [original cutover record](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/architecture/deployment-architecture.md) contains the hosting alternatives, first release pins and dated rehearsal results.

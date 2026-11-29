# F1 Stories Documentation

Maintainer guides, contracts, and operational runbooks for `f1-stories.gr`.

## Architecture & Platform

- [Static publishing model](architecture/static-publishing-model.md) — source vs. generated files, `dist/` artifact, and publishing workflow
- [Deployment architecture](architecture/deployment-architecture.md) — GitHub Pages deployment and sibling application assembly
- [Data contracts](architecture/data-contracts.md) — generated JSON indexes and schema contracts
- [CSS architecture](architecture/css-architecture.md) — stylesheet layers and editorial cascade
- [Design tokens](design-tokens.md) ([JSON manifest](../config/design-tokens.json)) — canonical visual tokens verified by `npm run check:tokens`
- [Security headers](architecture/security-headers.md) — CSP profiles and header verification
- [CI guide](ci/README.md) — GitHub Actions workflow routing and quality gates

## Publishing & Editorial

- [Article media policy](publishing/article-media-policy.md) — image formats, responsive variants, and budgets
- [Article URL policy](search/article-url-policy.md) — permanent article URLs and retired duplicate handling
- [Article corrections](publishing/article-corrections.md) — editorial correction workflow
- [Article telemetry figures](publishing/article-telemetry-figures.md) — embedded telemetry SVG figures
- [Editorial review](publishing/editorial-review.md) — editorial-review PR rules and gates
- [Entity hubs](publishing/entity-hubs.md) — driver/team/circuit hub eligibility and generation
- [BetCast widget contract](publishing/betcast-widget-contract.md) — BetCast embed contract
- [RSS feed](publishing/rss-feed.md) — feed generation and publication date rules
- [Sitemap `lastmod`](publishing/sitemap-lastmod.md) — sitemap update policy
- [Social cards](social-cards/README.md) — Open Graph / social card pipeline
- [Editorial research notebook](editorial-research-notebook/README.md) — author research catalog
- [Release checklist](publishing/release-checklist.md) — pre-release verification checklist

## Race Desk

- [Architecture](race-desk/architecture.md) — Grand Prix hubs and cross-app navigation
- [Context contract](race-desk/context.md) — canonical race/session/driver context model
- [URL context](race-desk/url-context.md) — URL parameter parsing and preservation
- [Tool links](race-desk/links.md) — deep links to Telemetry, GhostCar, TYRES, and THE GRID
- [Editorial associations](race-desk/editorial.md) — linking articles to Grand Prix hubs
- [Timeline](race-desk/timeline.md) — race timeline captures and rendering
- [Pace & stints](race-desk/pace.md) — pace captures and stint tables
- [OpenF1 identity (R-06)](race-desk/r06-openf1-identity.md) — OpenF1 session identity evidence

## Audience & Intelligence

- [Audience guide](audience/README.md) — collections, journeys, briefings, race gateways, newsletter readiness, and measurement
- [Intelligence guide](intelligence/README.md) — BigQuery models, encrypted snapshots, validation, and [operations runbook](intelligence/operations.md)

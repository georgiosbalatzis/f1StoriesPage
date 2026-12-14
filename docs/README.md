# Maintaining F1 Stories

To run the site locally, start with the [repository README](../README.md#run-locally). The guides below cover editorial work, site development and production operations.

## Publish and edit

| Task | Guide |
| --- | --- |
| Write or edit a story | [Author tools](architecture/static-publishing-model.md#author-flow), [editorial review](publishing/editorial-review.md), [corrections](publishing/article-corrections.md) |
| Research a story | [Research notebook](editorial-research-notebook/README.md) |
| Prepare images and embeds | [Article media](publishing/article-media-policy.md), [social cards](social-cards/README.md), [telemetry figures](publishing/article-telemetry-figures.md), [BetCast](publishing/betcast-widget-contract.md) |
| Link related coverage | [Entity hubs](publishing/entity-hubs.md), [Grand Prix articles](race-desk/editorial.md), [reading guides and briefings](audience/README.md) |
| Check discovery and sharing | [Permanent URLs](search/article-url-policy.md), [RSS](publishing/rss-feed.md), [sitemap dates](publishing/sitemap-lastmod.md) |

## Develop and release

- [Static publishing](architecture/static-publishing-model.md) explains where to edit files, what the build generates and how to test changes.
- [CSS architecture](architecture/css-architecture.md) and [design tokens](design-tokens.md) cover the page styles and [token manifest](../config/design-tokens.json).
- [Data contracts](architecture/data-contracts.md) describe the generated files that the build validates.
- [Race Desk](race-desk/architecture.md) covers navigation, race identity, session data and links between tools.
- [CI](ci/README.md), [deployment](architecture/deployment-architecture.md), [security headers](architecture/security-headers.md) and the [release checklist](publishing/release-checklist.md) cover checks, publishing and rollback.

## Audience and analytics

Use the [audience guide](audience/README.md) to review privacy, consent and editorial approvals.
The [Intelligence guide](intelligence/README.md) explains what the analytics measure. For a missed refresh or a stale dashboard, start with [operations](intelligence/operations.md).

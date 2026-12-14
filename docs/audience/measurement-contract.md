# Audience measurement

The [metrics contract](../intelligence/metrics-contract.md) defines the underlying GA4 event counts. This page summarizes what editors can—and cannot—infer from them.

## Core rules

- **Consented traffic only:** GA4 runs only after consent, so counts exclude visitors who decline or block analytics. A missing or low count is not proof of zero readership.
- **Event grain, not people:** Our BigQuery models count events (`page_view`, `internal_page_click`, `article_engaged`), not deduplicated visitors or reconstructed multi-page journeys. No visitor IDs are extracted or joined.
- **Clicks are intent, not loads:** An `internal_page_click` tells us a reader clicked a link, not that the destination finished loading or that they finished the article.
- **Reporting windows:** Daily snapshots cover the latest ≤28 mature days in `America/Los_Angeles` ending at `as_of − 2` (exports began `2026-10-19`). Acquisition models (`26`, `29`) cover ≤7 mature days; discovery models (`13`, `28`) rotate weekly and keep their own date bounds.
- **Small samples:** Rows under 30 events or observations stay visible with a low-sample flag rather than being hidden or treated as stable rankings.

## What is measurable today

| Editorial question | Available data | Key limitation |
| --- | --- | --- |
| Article & category readership | Models `10`, `11`, `20` (`page_view` events) | Event counts only; no unique-reader denominator |
| Article engagement | Models `12`, `27` (`article_engaged` at ≥30s visible + 50% scroll) | Threshold proxy, not read completion or GA4 engaged sessions |
| Internal discovery (article → article) | Models `13`, `28` (`internal_page_click`) | Clicks only; no placement impressions or CTR |
| Collections, journeys, briefings & race gateways | Existing `page_view` and `internal_page_click` events | No per-collection, per-journey or per-gateway split; no completion tracking |
| Race-weekend activity | Model `20` daily totals over race-window dates | Site-wide daily totals, not race-attributed sessions |
| Traffic sources & attribution | Model `26` (session acquisition) & `29` (coverage) | 7-day mature window; keep first-user (`24`), collected (`25`) and session (`26`) scopes separate |
| Core Web Vitals | Models `30`, `33` (`wv6.2.3-rum1` observations) | Consented main-site pages only; keep coverage classes separate |
| Returning readers, subscribers, tool engagement | Not collected | Child apps live outside the main GA4 property; newsletter signup is disabled |

Before adding new events or dimensions, review [privacy-data-flow.md](privacy-data-flow.md) and [readiness-gates.md](readiness-gates.md).

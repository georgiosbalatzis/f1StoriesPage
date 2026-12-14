# Reading guides and audience features

Choose the format by where the reader will see it. Each guide explains how to edit the manifest, check eligibility, approve the content and withdraw it.

| Format | Where it appears | Source |
| --- | --- | --- |
| [Collection](collections.md) | A page with 3–12 articles on one subject | [Collections](../../data/audience/collections.v1.json) |
| [Reading journey](journeys.md) | A sequence of 2–6 stories inside the articles themselves | [Journeys](../../data/audience/reading-journeys.v1.json) |
| [Race weekend guide](race-gateways.md) | Links to coverage and tools on a Grand Prix page | [Race gateways](../../data/audience/race-gateways.v1.json) |
| [Weekly briefing](briefings.md) | A dated web edition and an archive entry | [Briefings](../../data/audience/briefings.v1.json) |

## Publication

A manifest can contain drafts. Check the review status and content digest before publishing. A change to reviewed content requires a fresh approval. Build with `npm run build:public` and inspect the pages in `dist/`.

Publishing a briefing sends no email. Newsletter signup and delivery are disabled. The [newsletter guide](newsletter.md) covers the local mock provider and consent flow. The [activation checklist](newsletter-activation-checklist.md) records the evidence needed before signup can open.

## Measurement

A click tells us that someone followed a link. It cannot confirm that the destination loaded or identify a returning reader. The [measurement contract](measurement-contract.md) describes the available counts, their limits and which questions remain unanswered.

Before adding a feature or collecting data, review the [data flows](privacy-data-flow.md) and [release criteria](readiness-gates.md). For claims about readership, check the [analytics evidence](../intelligence/README.md) for the relevant time window and population.

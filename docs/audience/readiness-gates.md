# Reviewing audience features

Publication requires editorial approval. Claims about audience impact require separate evidence. Use the [measurement contract](measurement-contract.md) to identify the relevant population and the [privacy review](privacy-data-flow.md) to record changes in collection, storage or access.

## Before release

- Name the editorial and operational owners. Agree on a withdrawal procedure and record any unresolved risks.
- Validate the manifest and review the built output. A missing approval, stale digest or ineligible member must keep the affected item out of public pages. Check that removing an item removes its links as well.
- Use the relevant guide to check links, dates, ordering and publication rules. Keep unapproved content out of the public artifact, sitemap and feed.

| Feature | Release decision | Evidence limits |
| --- | --- | --- |
| [Collections](collections.md) | Review the theme, article order and member eligibility. Reserve retired slugs. | Clicks show intent. They cannot establish completion. |
| [Reading journeys](journeys.md) | Read the transitions in each article and check for overlapping journeys. | Existing events cannot attribute a click to a particular placement. |
| [Race weekend guides](race-gateways.md) | Verify each target against the Race Desk registry and the article evidence. Check date-sensitive copy. | A click to a tool cannot confirm its use. |
| [Briefings](briefings.md) | Review the complete edition, dates and both exports. Retiring an edition must remove its page and archive entry. | Web publication gives no evidence of email delivery. |
| [Newsletter](newsletter.md) | Signup is disabled. Resolve the [activation checklist](newsletter-activation-checklist.md) and review delivery separately. | Contact submissions and analytics consent cannot authorize email. |

## Before reporting results

Record the source, unit, reporting timezone, mature dates and missing coverage. The [snapshot models](../intelligence/dashboard-snapshots.md#data) can cover different time windows. Check the [validation evidence](../intelligence/data-quality.md#production-evidence) for the actual metric and period. Never treat missing data as zero. Agree on impact thresholds after establishing the baseline. The Web Vitals minimum of 30 observations is a sample warning only.

## Features under consideration

| Proposal | Decisions before implementation |
| --- | --- |
| Reader questions | Assign moderation, abuse reporting, appeals, retention and removal. Obtain permission for public use and verify submission outcomes separately. |
| Local reading list | Define storage scope, shared-device visibility, expiry and deletion. Review synchronization and measurement separately. |
| Returning readership | Check whether a private aggregate GA4 report can answer the question. Document its definition and limitations before sharing results. |
| Notifications | Establish audience, frequency, opt-in and revocation, provider responsibilities and compatibility with existing worker cleanup. |

Assign responsibility for privacy review, processor agreements, any necessary impact assessment and protections for small groups. Record the decision in the [review template](privacy-data-flow.md#review-record-for-a-proposed-flow).

The [November 2026 planning record](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/audience/readiness-gates.md#L1-L314) lists the original approval sequence, detailed acceptance criteria and open decisions. It does not grant permission to collect data.

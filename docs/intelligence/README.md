# Intelligence

The private dashboard at `/dashboard/` displays aggregate reports from the GA4 BigQuery daily export. A scheduled workflow runs the selected SQL models, encrypts the JSON payload with AES-256-GCM, and commits `site/dashboard/data/snapshot.json` for GitHub Pages. The browser decrypts the file locally using the owner's key.

## Guides

| Task | Guide |
| --- | --- |
| Investigate a stale dashboard, missed refresh or failed job | [Operations and recovery](operations.md) |
| Check schedules, BigQuery cost caps, encryption or setup | [Encrypted snapshots](dashboard-snapshots.md) |
| Validate a decrypted snapshot locally | [Local validation](snapshot-validation.md) and [data quality](data-quality.md) |
| Dry-run SQL models against BigQuery | [BigQuery validation](bigquery-validation.md) |

## What the numbers mean

The [event inventory](event-inventory.md) lists which pages send events, the [metrics contract](metrics-contract.md) defines units and privacy bounds, and the [audience measurement guide](../audience/measurement-contract.md) summarizes which editorial questions the available events can answer.

| Models | Coverage |
| --- | --- |
| [Editorial (10–15)](editorial-model.md) | Article page views, categories, publication age, engagement and discovery clicks |
| [Audience (20–29)](audience-model.md) | Daily activity, session acquisition, internal navigation and consent coverage |
| [Performance (30–33)](performance-model.md) | Web Vitals observations and p75 percentiles under the [RUM event contract](rum-pilot/README.md) |

# Intelligence

The dashboard displays aggregate reports from the GA4 daily export. A scheduled workflow runs the selected BigQuery models, encrypts the results and publishes the encrypted file through GitHub Pages. The browser decrypts it locally.

## Working with the dashboard

| Task | Start here |
| --- | --- |
| Investigate missing data, a stale page or a failed refresh | [Operations and recovery](operations.md) |
| Check the refresh schedule, billing limits, key setup or rotation | [Encrypted snapshots](dashboard-snapshots.md) |
| Reconcile totals or check coverage | [Data quality](data-quality.md) and [local validation](snapshot-validation.md) |
| Prepare an editorial review | [Offline inputs, insights and action queue](editorial-intelligence.md) |

## What the numbers mean

The [event inventory](event-inventory.md) records which pages send events. The [metrics contract](metrics-contract.md) defines units, reporting windows and privacy limits. The [audience guide](../audience/measurement-contract.md) explains which readership questions those events can answer.

| Models | Coverage |
| --- | --- |
| [Editorial, 10–15](editorial-model.md) | Article identity, categories, publication age, engagement and discovery |
| [Audience, 20–29](audience-model.md) | Activity, acquisition, navigation and consent coverage |
| [Performance, 30–33](performance-model.md) | Web Vitals observations and percentiles under the [RUM event contract](rum-pilot/README.md) |

The [BigQuery validation record](bigquery-validation.md) documents execution of all 20 models for 19–22 October 2026. Production reconciliation remains unverified. A healthy refresh confirms pipeline operation. Check the [evidence matrix](snapshot-validation.md#evidence-matrix) before drawing conclusions from a report.

## Evidence labels

The inventory uses **[R]** for the repository at `5572beb7` and its pinned applications, **[L]** for public HTML or JSON observed on 26 October 2026, and **[U]** for unverified settings or behavior. The observations did not run JavaScript or send analytics events.

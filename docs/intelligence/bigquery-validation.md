# BigQuery validation

Use `tools/intelligence/editorial-model.mjs` to render SQL models and generate free dry-run commands against the GA4 BigQuery export (`f1-stories-analytics.analytics_485678890`, location `EU`).

## Free metadata and dry-run checks

1. Check dataset location, daily tables and schema (metadata API calls, no query billing):

```sh
bq show --format=prettyjson f1-stories-analytics:analytics_485678890
bq ls --max_results=50 f1-stories-analytics:analytics_485678890
bq show --schema --format=prettyjson f1-stories-analytics:analytics_485678890.events_YYYYMMDD
```

2. Dry-run individual models or the full suite before running any billable query:

```sh
# Dry-run one model
node tools/intelligence/editorial-model.mjs dry-run-command 10-article-pageviews \
  --project=f1-stories-analytics --property=485678890

# Dry-run every model (including model 32 at day and week grain)
node tools/intelligence/editorial-model.mjs dry-run-command all \
  --project=f1-stories-analytics --property=485678890
node tools/intelligence/editorial-model.mjs dry-run-command 32-cwv-trend \
  --project=f1-stories-analytics --property=485678890 --period=week
```

3. Render a model's SQL locally for inspection:

```sh
node tools/intelligence/editorial-model.mjs render 20-daily-activity \
  --project=f1-stories-analytics --property=485678890 > /tmp/m20.sql
```

## Diagnostic SQL helpers

Manual BigQuery SQL scripts under `docs/intelligence/sql/`:

| File | Purpose |
| --- | --- |
| `00-dataset-location.sql` | Confirm export dataset location (`EU`) |
| `01-export-tables.sql` | Check daily `events_YYYYMMDD` table presence and gaps (metadata only) |
| `02-event-inventory.sql` | Inspect observed event names, parameters and host/path classifications |
| `03-web-vital-integrity.sql` | Check `wv6.2.3-rum1` revision/ID integrity and duplicate observations |

Keep manual queries capped with `--maximum_bytes_billed` (100 MiB for ≤7-day checks, 400 MiB for full 28-day windows) and always dry-run first.

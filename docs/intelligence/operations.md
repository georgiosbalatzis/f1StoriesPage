# Intelligence operations

Runbook for monitoring and recovering the daily encrypted analytics snapshot pipeline:
- [health-check.mjs](../../tools/intelligence/health-check.mjs) — assesses workflow runs, artifacts, repository copy and public Pages copy
- [Intelligence Health](../../.github/workflows/intelligence-health.yml) — runs at 11:00 and 17:00 `Europe/Athens` on `main` (and manual `workflow_dispatch`, defaulting to `dry-run: true`)
- [Intelligence Snapshot](../../.github/workflows/intelligence-snapshot.yml) — refreshes the encrypted snapshot
- [Deploy Pages](../../.github/workflows/deploy-pages.yml) — publishes the built site and snapshot

The watchdog never decrypts snapshots or queries BigQuery. For payload-level reconciliation, see [local validation](snapshot-validation.md).

## Checking health

1. Open **Actions → Intelligence Health** and read the **F1 Stories Intelligence Health** job summary (`Overall`, `UNKNOWN` components, and the component table).
2. Check **Incident synchronization** in the `incidents` job (`COMPLETE`, `DRY_RUN`, `UNKNOWN`, or `NOT_REQUESTED`).
3. Filter repository Issues by label `intelligence-health` for active incidents.

| State | Meaning |
| --- | --- |
| `HEALTHY` | Available evidence passed component checks |
| `DEGRADED` | Attention needed (schedule delay, cost warning, publish lag) — exits `0` |
| `CRITICAL` | Confirmed failure or breached threshold — exits `1` |
| `UNKNOWN` | Missing or expired evidence; never treated as recovery — exits `0` |

## Assessed components and incident categories

| Component | Incident category | What it checks |
| --- | --- | --- |
| `schedule` | `schedule-missing` | Trigger delivered since expected 03:00 Athens schedule (or covering manual `refresh`); grace <8h, `DEGRADED` at 8h or >12h late, `CRITICAL` at 12h missing |
| `refresh` | `refresh-failed` | Latest refresh execution outcome (`success` or intentional `plan_skipped` with covering snapshot) |
| `repeated` | `repeated-failures` | Two distinct consecutive failed refresh runs |
| `bigquery` | `bigquery-failed` | WIF authentication, daily `events_YYYYMMDD` table availability, dry-run, capped query execution and result validation |
| `costGuard` | `cost-preflight` | Per-query ≤400 MiB and daily ≤1600 MiB caps, plus complete byte telemetry |
| `snapshot` | `snapshot-stale` | Envelope format (`f1s-dashboard-snapshot` v1, `AES-256-GCM`), mature window (`asOf − 2`), and plausible timestamps |
| `publication` | `publication-failed` | Upload and commit of `site/dashboard/data/snapshot.json` on `main` (`DEGRADED` if lagging, `CRITICAL` >1h) |
| `pages` | `pages-failed` | Pages deploy job and SHA-256 parity between repo and live `/dashboard/data/snapshot.json` (`DEGRADED` >1h, `CRITICAL` >3h or digest mismatch) |
| `freshness` | `snapshot-stale` | Public snapshot age (>48h `CRITICAL`) and reporting-day lag vs. expected schedule |
| `discovery` | `discovery-overdue` | Weekly discovery pair (`13`, `28`) age (rotates every 7d, allowed carry ≤13d, `CRITICAL` >13d) and 1-day RUM (`30`, `33`) carry on discovery days |

## Schedules and run-summary artifacts

- **Refresh triggers:** 03:00 primary plus 04:17, 06:37 and 08:23 backups (`Europe/Athens`). Once a reporting day (`America/Los_Angeles`) is published, later backups exit cleanly at `plan_skipped` before Google authentication or BigQuery calls.
- **Run summary:** each refresh uploads `intelligence-operation-<run_id>-<run_attempt>` (`intelligence-operation.json`, 21-day retention) with stage (`plan_skipped`, `configuration`, `authentication`, `export_tables`, `dry_run`, `preflight`, `query`, `result_validation`, `encryption`, `ok`), outcome, model dates and billed bytes—never rows, SQL or secrets.

## Recovery procedures

Before dispatching a manual refresh, inspect the failing run's `intelligence-operation.json` and check whether a newer snapshot already committed on `main`. Always prefer `mode: dry-run` first to verify auth and SQL without billing.

### Missing GA4 daily export (`export_tables` / `bigquery-failed`)
1. Check which `events_YYYYMMDD` tables are missing in `f1-stories-analytics.analytics_485678890` (`EU`).
2. **Isolated zero-event days:** GA4 omits `events_YYYYMMDD` on days with zero exported events. Isolated HTTP 404 days (and up to 2 consecutive unallowlisted trailing HTTP 404 days) are automatically excluded (`_TABLE_SUFFIX NOT IN (...)`), logged as warnings, recorded in `coverage.missing_days` (never zero-filled), and shown in the `/dashboard/` coverage notice. If a table exports later, the next refresh includes it automatically.
3. **Export outages (fail-closed):** non-404 errors (`401`/`403`/`500`), **≥3 consecutive unallowlisted trailing HTTP 404 days**, or zero covered days in any model window abort the refresh at `export_tables`. Inspect GA4 Admin → BigQuery Links and GCP Billing before overriding; never read `events_intraday_*` or substitute zeros.
4. **Known permanent multi-day gaps:** if a confirmed permanent gap would otherwise trigger the trailing-day guard, add entries to [known-gaps.json](../../tools/intelligence/known-gaps.json) via PR with `date` (`YYYY-MM-DD`), matching `table` (`events_YYYYMMDD`), `reason`, `verified_by`, and `added`. If an allowlisted table later appears, the pipeline uses it automatically and logs a stale-entry warning.

### Schedule delay or missing trigger (`schedule-missing`)
- Wait within the 8h grace window if a run is queued; otherwise dispatch **Intelligence Snapshot** manually (`mode: refresh`, branch `main`).

### Expired or invalid WIF (`authentication` / `bigquery-failed`)
- Verify `INTELLIGENCE_WIF_PROVIDER`, `INTELLIGENCE_SERVICE_ACCOUNT`, and the `intelligence-snapshots` environment policy against [owner setup](dashboard-snapshots.md#one-time-owner-setup). Verify with `mode: dry-run` before running `refresh`.

### Missing or rotated snapshot key (`configuration`)
- Check secret `DASHBOARD_SNAPSHOT_KEY` in environment `intelligence-snapshots` (32 random bytes, base64). Rotation takes effect on the next new reporting day; old envelopes in Git history still require the old key.

### BigQuery schema change or cost cap (`dry_run`, `query`, `cost-preflight`)
- Inspect the failing model and byte estimate in logs. Do not raise the 400 MiB / 1600 MiB caps blindly—check whether table counts or SQL changed unexpectedly.

### Failed publication or Pages lag (`publication-failed`, `pages-failed`, `snapshot-stale`)
- If `refresh` succeeded and uploaded an envelope but `publish` failed, fix the commit/branch conflict and re-run only the failed job—do not re-bill BigQuery.
- If `main` has the latest `site/dashboard/data/snapshot.json` but live Pages is behind, dispatch **Deploy Pages** on `main`.

### Corrupted snapshot or discovery overdue (`discovery-overdue`)
- Re-deploy from the last valid `site/dashboard/data/snapshot.json` on `main`, or trigger a clean `refresh` on the next reporting day. Discovery models (`13`, `28`) rotate automatically once every 7 days and require a valid previous snapshot opened with the current key to carry between rotations.

## Disabling monitoring or refreshes

- Disable workflow schedules via `gh workflow disable intelligence-health.yml` or `gh workflow disable intelligence-snapshot.yml`, or set `ENABLED = false` in [snapshot.mjs](../../tools/intelligence/snapshot.mjs).

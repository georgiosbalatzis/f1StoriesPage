# Daily encrypted snapshots

GitHub Pages serves an encrypted analytics file (`site/dashboard/data/snapshot.json`), and `/dashboard/` decrypts it in the browser with Web Crypto. The [snapshot workflow](../../.github/workflows/intelligence-snapshot.yml) authenticates to Google Cloud via Workload Identity Federation (no service-account key file).

## Pipeline overview

```
03:00 primary + 04:17 / 06:37 / 08:23 backups (Europe/Athens)   .github/workflows/intelligence-snapshot.yml
  refresh  (contents: read, id-token: write; environment: intelligence-snapshots; main only)
    plan      check ENABLED, config, and whether today's reporting day is already published
    auth      GitHub OIDC → Workload Identity Federation → short-lived token (1800s)
    refresh   verify daily tables → 7 dry-runs → cost preflight → 7 capped queries → validate → AES-256-GCM
    upload    encrypted envelope artifact only (1-day retention)
  publish  (contents: write; content-publishing concurrency group)
    install   accept valid envelope for a newer as_of day → site/dashboard/data/snapshot.json
    commit    commit only that file on main
  deploy   (actions: write) dispatch deploy-pages.yml when snapshot changed
browser  /dashboard/ fetches /dashboard/data/snapshot.json, user enters key, Web Crypto decrypts in memory
```

## Data and rotation

- **Source:** `f1-stories-analytics.analytics_485678890` (`EU`), daily `events_YYYYMMDD` tables only (exports started `2026-10-19`).
- **Windows (`America/Los_Angeles`):** primary models cover up to **28 mature days** ending at `as_of_day − 2`; session acquisition (`26`, `29`) covers up to **7 mature days**.
- **Models (7 queries per refresh):**
  - Daily (5): `10-article-pageviews`, `11-category-pageviews`, `20-daily-activity`, `26-acquisition-session`, `29-audience-coverage`
  - Rotating pair (2): on normal days `30-cwv-summary` and `33-rum-coverage` run while discovery (`13`, `28`) is carried from the previous snapshot; every 7 days `13-article-discovery` and `28-internal-navigation` run while yesterday's RUM (`30`, `33`) is carried by one day.
- **Thresholds:** `@min_events = @min_observations = 30`; low-sample rows remain visible and flagged rather than dropped.
- **Fail-closed:** non-404 BigQuery errors, ≥3 consecutive unallowlisted trailing missing daily tables (suspected export outage), zero covered days in any model window, incomplete query results, or window mismatches abort the refresh without touching the published snapshot. Isolated HTTP 404 days (e.g., zero-event days) and entries in `tools/intelligence/known-gaps.json` are excluded from SQL and recorded in `coverage.missing_days` (never zero-filled).
- **Idempotency:** BigQuery job IDs are deterministic (`f1s_snapshot_<as_of>_<model>_<sha256>`), so reruns reuse existing job results (HTTP 409) instead of re-billing.

## Cost controls

- Mandatory dry-run of all 7 queries before executing any billable query.
- Conservative byte estimate per query: `max(processed bytes, 10 MiB × scanned daily tables)`.
- **Per-query cap:** 400 MiB (`maximumBytesBilled = 419430400`), enforced both in preflight and by BigQuery.
- **Daily cap:** 1600 MiB combined across all 7 queries (a full 28-day refresh plans ~1560 MiB ≈ 47 GiB/month).
- Manual workflow dispatches default to `mode: dry-run` (free).
- Note: these caps govern only this workflow's BigQuery queries, not storage or other GCP usage; keep a Google Cloud billing alert on the €10/month budget.

## Encryption

- **Key:** `DASHBOARD_SNAPSHOT_KEY` — 32 random bytes in base64 (`openssl rand -base64 32`), stored in the `intelligence-snapshots` GitHub environment and the owner's password manager.
- **Envelope:** `{ "header": "<JSON>", "iv": "<12B base64>", "data": "<ciphertext||16B tag base64>" }`.
  - `header` (`{format: "f1s-dashboard-snapshot", v: 1, alg: "AES-256-GCM", generatedAt, asOf, start, end, keyCheck}`) is authenticated as GCM AAD with a fresh random nonce per seal.
  - `keyCheck` is the first 16 bytes of `SHA-256("f1s-dashboard-snapshot-key-check-v1\0" || key)` so the UI can distinguish a wrong key from a damaged file.
  - Only dates and `generatedAt` are public; all counts, titles and p75 metrics stay encrypted.
- **Key rotation:** update `DASHBOARD_SNAPSHOT_KEY`. The next new reporting day seals with the new key. Earlier envelopes in Git history remain decryptable only with the key that sealed them.

## Dashboard (`/dashboard/`)

- Served with `noindex, nofollow`, strict CSP (`default-src 'none'`, self scripts/styles/fetch only), and no analytics or consent scripts.
- Imports the entered key as a non-extractable `CryptoKey` in memory only (no Web Storage, cookies, IndexedDB or Cache API; enforced by `static-source-guard.mjs`).
- Renders exclusively with `textContent` and DOM APIs (no HTML sinks), showing Athens update time, 48h staleness warning, daily page views, top articles/categories, acquisition, discovery clicks, and Web Vitals per coverage class.

## One-time owner setup

1. **Generate key and create `main`-only GitHub environment `intelligence-snapshots`:**
   ```sh
   openssl rand -base64 32   # save in password manager
   gh api -X PUT repos/georgiosbalatzis/f1StoriesPage/environments/intelligence-snapshots \
     -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/georgiosbalatzis/f1StoriesPage/environments/intelligence-snapshots/deployment-branch-policies \
     -f name=main -f type=branch
   gh secret set DASHBOARD_SNAPSHOT_KEY --env intelligence-snapshots --repo georgiosbalatzis/f1StoriesPage
   ```

2. **Create read-only service account and Workload Identity Federation provider:**
   ```sh
   PROJECT=f1-stories-analytics
   PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
   SA="intelligence-snapshot@$PROJECT.iam.gserviceaccount.com"

   gcloud iam service-accounts create intelligence-snapshot --project="$PROJECT" \
     --display-name="F1 Stories dashboard snapshot (read-only)"
   gcloud iam workload-identity-pools create github --project="$PROJECT" --location=global --display-name="GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc f1-stories --project="$PROJECT" --location=global \
     --workload-identity-pool=github --issuer-uri=https://token.actions.githubusercontent.com \
     --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository' \
     --attribute-condition="assertion.repository == 'georgiosbalatzis/f1StoriesPage' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == 'georgiosbalatzis/f1StoriesPage/.github/workflows/intelligence-snapshot.yml@refs/heads/main' && assertion.environment == 'intelligence-snapshots' && assertion.event_name in ['schedule', 'workflow_dispatch']"
   gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT" --role=roles/iam.workloadIdentityUser \
     --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/georgiosbalatzis/f1StoriesPage"
   ```

3. **Grant minimal BigQuery roles (`bigquery.jobUser` on project + `bigquery.dataViewer` on the export dataset only):**
   ```sh
   gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/bigquery.jobUser
   ```
   ```sql
   GRANT `roles/bigquery.dataViewer` ON SCHEMA `f1-stories-analytics`.analytics_485678890
   TO "serviceAccount:intelligence-snapshot@f1-stories-analytics.iam.gserviceaccount.com";
   ```

4. **Set environment variables and test with a free dry-run:**
   ```sh
   gh variable set INTELLIGENCE_WIF_PROVIDER --env intelligence-snapshots --repo georgiosbalatzis/f1StoriesPage \
     --body "projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/f1-stories"
   gh variable set INTELLIGENCE_SERVICE_ACCOUNT --env intelligence-snapshots --repo georgiosbalatzis/f1StoriesPage --body "$SA"
   ```
   Run **Actions → Intelligence Snapshot → `dry-run`** on `main` to verify auth and byte estimates before enabling `refresh`.

## Disable or roll back

- Stop refreshes: set `ENABLED = false` in `tools/intelligence/snapshot.mjs` or run `gh workflow disable intelligence-snapshot.yml`.
- Revoke access: remove the WIF binding and BigQuery grants.
- Withdraw data: delete `site/dashboard/data/snapshot.json` (the dashboard falls back to its empty state) and rotate the key.

See [operations.md](operations.md) for monitoring and recovery, and [snapshot-validation.md](snapshot-validation.md) for local verification.

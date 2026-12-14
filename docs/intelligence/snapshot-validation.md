# Validate a snapshot locally

Use `tools/intelligence/validate-snapshot.mjs` to decrypt `site/dashboard/data/snapshot.json` in memory and run the reconciliation checks in [data-quality.md](data-quality.md). Everything runs offline; keep the key and unredacted output local.

## Run locally

```sh
bash --noprofile --norc <<'EOF'
set +x +v -o pipefail
trap 'unset local_snapshot_key' EXIT
IFS= read -r -s -p 'Snapshot key: ' local_snapshot_key </dev/tty || exit 2
printf '\n' >/dev/tty

DASHBOARD_SNAPSHOT_KEY="$local_snapshot_key" node tools/intelligence/validate-snapshot.mjs --redact
EOF
```

Pass a custom snapshot path as the first positional argument if checking a downloaded artifact. Add `--json` for machine-readable diagnostics.

- Exit `0`: no `FAIL` checks (still review `WARNING` and `NOT_VERIFIED` items locally).
- Exit `1`: at least one reconciliation or contract check failed.
- Exit `2`: file unreadable, wrong key, or damaged envelope.

## Model comparison rules

When cross-checking figures manually, compare only matching units, consent populations, and date bounds (check `modelWindows` for carried models):

| Models | What reconciles | Notes |
| --- | --- | --- |
| `10` / `11` / `20` | Sum of article `page_view` events (`10`) equals category sum (`11`) and stays ≤ site `page_view` events (`20`) | Same ≤28-day mature window on primary HTTPS host (`analytics_storage='Yes'`) |
| `26` / `29` / `20` | Session acquisition counts (`26`) match `29` `site_events` and reconcile with `20` over the **7-day** acquisition window | Never compare 7-day acquisition against 28-day totals, or mix first-user (`24`), event (`25`) and session (`26`) scopes |
| `13` / `28` | Article-destination `internal_page_click` events (`13`) stay ≤ total internal clicks (`28`) | Weekly rotated pair; both models carry their own window dates |
| `30` / `33` | Observation counts by coverage class agree; rating counts sum to observations | `wv6.2.3-rum1`, latest revision per observation; keep coverage classes separate; CLS is unitless, other metrics are in ms |

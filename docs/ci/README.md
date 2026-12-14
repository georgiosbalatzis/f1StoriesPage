# CI/CD map

How checks reach a release, why each one exists, and what was deliberately not changed. Reproduce timings with `tools/ci/`.

## Flow

```
PR ──► Site Quality ─┬─ modules   build:public → contracts, standings, security, deployment, author,
                     │            publishing regressions, intelligence + dashboard*, consent/RUM*, Race Desk navigation*
                     ├─ artifact  build:public → build:check, lint, formatting, static checks, budgets, media,
                     │            release media*, runtime audit*,
                     │            blog URL contracts, countdown QA, GP hubs*
                     ├─ browser   build:public* → Edition*, tablet CLS*
                     └─ gates     "Quality gates": success only if all three suite jobs succeeded
   └─(deployment/Race Desk data and code/setup/build-pages/workflow paths)─► Ecosystem acceptance (assembled rehearsal, reports only)

Quality gates success on author/* ──► Publish Article ─► guard + merge ─► Deploy Pages
Dependabot PR ──► Site Quality ─► manual review and merge ─► push main
push main ──► Site Maintenance ─► classify release checks ─► Deploy Pages
schedules ──► Deploy Pages (TYRES) │ Site Maintenance (standings) │ Intelligence Snapshot ─► Deploy Pages
             Intelligence Health │ Security Headers

build-pages: restore/save image caches → aggregate build (5 apps, Node 22 + 24, Chromium) → build:check, static, media,
release media/domain, runtime audit, keyless dashboard envelope validation (staleness warns) → deploy smoke (test:integration -- --deploy, except article fast path; ecosystem acceptance runs the full suite) → upload
Deploy Pages: [gate] → build current main with full history → deploy
```

`*` = full route only; PRs that change nothing outside `content/articles/**` skip it
(`tools/build/classify-quality.mjs`, fail-closed: dispatch, missing history, empty or mixed diffs run everything).

## 2027 race schedule

The [checked-in timetable](../../config/f1-calendar-2027.json) records official
UTC session times and venue time zones. Update its affected round if Formula 1
changes or cancels an event. Site Maintenance checks the calendar at 00:19,
06:19, 12:19 and 18:19 UTC. It starts looking for the Friday debrief two hours
after FP2 or Sprint Qualifying ends, and checks sprint standings two hours after
Grand Prix qualifying on sprint weekends. It checks race standings, immutable
round snapshots and dirty-air data from four hours after the race start, and
retries missing views during the next two days. The checks are subject to GitHub
delivery time and upstream data availability.

The sprint refresh updates the live standings table without writing a Grand Prix
round snapshot. The standings job publishes only when its saved data changes.
Pages uses the calendar for extra forecast builds and skips a scheduled build
if the public manifest already proves a recent TYRES refresh for current main.
The manual standings and Pages entries remain available between events.

## Classification

| Class | Checks | Protects |
| --- | --- | --- |
| **A** mandatory PR | classify, `build:public`, static guard, size budgets, media QA, blog URL contracts, countdown QA, Race Desk contracts, standings, security policy, deployment negative cases, publishing/workflow regressions, author tool, research prototype (mocked), intelligence + dashboard (synthetic keys), countdown/visual-focus/tablet-CLS units | Article build and URL contracts, CSP/security policy, workflow privileges, encrypted dashboard privacy, deploy refusal paths |
| **B** conditional PR | full route: release media/domain, runtime audit, Race Desk navigation, GP hubs, Edition, consent/RUM, tablet CLS browser. Ecosystem acceptance on deployment/Race Desk data and code/setup/build-pages/workflow paths | Code changes to public runtime, consent, navigation; assembled five-app integrity before merge |
| **C** release | `build-pages` (aggregate build, static/media/domain/audit gates, smoke, navigation, fast GP identity, upload), Deploy Pages deploy, Site Maintenance routing/commit, author PR guard + merge | The exact artifact that ships: source pins, canonical/sitemap/domain files, assembled navigation, CSP refusals, 404s |
| **D** scheduled | Deploy Pages TYRES refresh (daily at 06:41 UTC, with extra Thu–Mon builds near a race), standings (2027 session timetable, legacy Athens slots for other years), Intelligence Snapshot (03:00) and Health (11:00/17:00), Security Headers (Mon) | Data freshness, live header drift, analytics pipeline health |
| **E** manual / diagnostic | Ecosystem acceptance dispatch, Deploy Pages dispatch, TYRES pin update dispatch, Security Headers `--strict`, `npm run verify` extras (`qa:visual`, `perf:lighthouse`, `perf:images`, `perf:article-media`, `qa:author-images`), `qa:embeds`, `qa:audio-player`, `qa:embed-dialog`, `dashboard-browser.mjs --screenshots`, perf profilers (`global-runtime-profile`, `global-cues-profile`, `standings-performance`, `standings-dirty-air-performance`, `rum-performance`, `shared-nav-cues-qa`, `grid-round-pin-qa`) | Investigation; not merge gates |
| **F** removed | PR-title-gated I-06D screenshot capture/upload (its extra dashboard session now always runs). Already gone before this program: "Rehearsal - publish without mtime restore (temporary)", "Scheduled Publish" | — |
| **F** removed 2026-11-02 | YouTube channel snapshot (`fetch-youtube.mjs`, `assets/youtube-latest.json`, `images/youtube/`, Saturday refresh): no page read it; owner retired it. Channel links and article video embeds remain | — |

## Intentional duplication

- Site Quality builds `dist/` in each suite job (up to three parallel builds). Each suite sees the
  built tree it saw in the old single job (identical test counts did not prove identical inputs).
- Race Desk navigation and fast GP identity checks run on deploy and in Ecosystem acceptance on the assembled artifact; the full GP visual and accessibility matrix runs in Site Quality on dist before merge.
- `test:deployment` runs in Site Quality and the dry run (1 s); the dry run can also be dispatched alone.
- The aggregate installs main twice (`setup` and the snapshot's `npm ci`, ~8 s each). The snapshot install is part of the
  hermetic release build.

## Considered and rejected

| Idea | Why not |
| --- | --- |
| npm download cache | `setup` incl. `npm ci` takes 14 s; the owner removed npm caching in #215 (817 MB of per-PR caches) |
| Node 24 only for aggregate callers | ~4 s per job; any missed caller fails the release toolchain |
| Skip scheduled deploys when main + TYRES SHAs match the live manifest | `weekend:update` fetches live schedules/forecasts and stamps `retrievedAt`; date-dependent main output |
| Release browser suites as parallel jobs | Modelled ~1.6 min gain over the image cache alone, for new smoke sections, exact-SHA checkouts and artifact hand-offs across three privileged workflows |
| Path-based skipping of suites | Most suites read all of `dist/` or cross modules; only ~30 s of narrow suites qualify |
| Running browser suites concurrently in one job | Fixed-window "nothing changed" assertions can pass falsely under CPU contention |

## Results (2026-11-02, real GitHub runs)

| Category | Before | After | Runs |
| --- | --- | --- | --- |
| Site Quality, full route | median 10.8 min (n=13); same-day 9.4 min ([41427402391](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41427402391)) | **4.6 min** ([41429759908](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41429759908)), 4.9 min ([41430539870](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41430539870)) | n=2 after: small sample |
| Site Quality, article-only | median 5.5 min (n=9 author PRs) | **3.6 min** ([41432822595](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41432822595), sandbox #413) | n=1 after |
| Site Quality job-minutes, full route | ~9.3 (one job) | ~15.0 (4 jobs: 2.9 + 4.4 + 4.2 + 3.4) | compute rises; not billed (public repo) |
| Aggregate main `build:public` (deploy) | 134 s cold ([41420752093](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41420752093)) | 58 s ([41432730312](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41432730312)), 57 s dry run | stale-cache prefix hit; fresh cache now saved |
| Deploy build job | 17.4 min (checkpoint, same gates) | 16.5 min | browser gates dominate (smoke 461–469 s) |
| Ecosystem acceptance "Build the pinned aggregate" | median 4.68 min (n=20) | 3.4 min ([41429832795](https://github.com/georgiosbalatzis/f1StoriesPage/actions/runs/41429832795)) | n=1 after |
| Scheduled TYRES deploys | 28/week | 22/week | owner cadence |

The Deploy Pages and Site Maintenance medians in the baseline predate #402, which added Race Desk navigation and GP hub gates
(~3.7 min) to `build-pages`. Compare deploys only with runs that include them.

## Branch rules

Ruleset "Force Protection": deletion and non-fast-forward blocked; no required status checks. Owner approved requiring
**Quality gates** with the GitHub Actions integration as a bypass actor, but GitHub refuses that bypass on a
personal-account repository (HTTP 422, "Actor GitHub Actions integration must be part of the ruleset source or owner
organization"). Without it the rule would reject `commit-and-push` for the standings data and encrypted
Intelligence snapshots, so the ruleset is unchanged. Open owner decision.

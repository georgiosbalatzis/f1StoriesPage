# F1 Stories

F1 Stories is a Greek-language Formula 1 publishing site at [f1-stories.gr](https://f1-stories.gr), covering news, analysis and history. This repository contains the main site, its editorial and build tools, and the static publishing pipeline. Separate sibling repositories provide applications that are assembled into the same deployed site.

## What's on the site

- Articles, the blog archive and editorial discovery pages.
- THE GRID standings and Race Desk Grand Prix pages.
- Browser-based author tools for creating and maintaining articles.
- An Intelligence dashboard backed by an encrypted snapshot.

The deployment also includes these sibling applications. Their source repositories and exact commit pins are recorded in [sources.json](config/ecosystem-sources.json); TYRES additionally refreshes data from its configured `main` data path during assembly.

| Application | Site path | Source repository |
| --- | --- | --- |
| Telemetry | `/telemetry/` | [f1-telemetry-dashboard](https://github.com/georgiosbalatzis/f1-telemetry-dashboard) |
| GhostCar | `/ghostcar/` | [ghostcar](https://github.com/georgiosbalatzis/ghostcar) |
| TYRES | `/tyres/` | [Tyres](https://github.com/georgiosbalatzis/Tyres) |
| BetCast | `/betcast/` | [BetCastVisualisation](https://github.com/georgiosbalatzis/BetCastVisualisation) |

## Quick start

Use Node.js 22, the version used for the main site in CI; `package.json` requires Node 22 or newer.

```bash
npm ci
npm run preview
```

Preview builds and checks assets, then serves the build overlay at `http://127.0.0.1:4173/` by default. To run the author tools, use another terminal:

```bash
node tools/author/serve-tools.mjs
```

The author server defaults to `http://127.0.0.1:4179/` and prints the tool URLs. The production artifact is the filtered `dist/` build.

## Common tasks

| Command | Purpose |
| --- | --- |
| `npm run clean` | Remove gitignored local build outputs (`.build/` and `dist/`). |
| `npm run build` | Generate shared HTML, blog output and browser assets. |
| `npm run build:public` | Build and validate the main site's public `dist/` artifact. |
| `npm run build:blog` | Rebuild blog output and stamp article HTML. |
| `npm run build:blog:force` | Force a full blog rebuild. |
| `npm run build:assets` | Generate and stamp browser assets. |
| `npm run build:image-variants` | Generate article image variants. |
| `npm run test:blog` | Run blog and widget tests and golden-output checks. |
| `npm run test:author` | Run author tool tests. |
| `npm run test:standings` | Run standings core tests. |
| `npm run test:build` | Run build tests. |
| `npm run test:deployment` | Run deployment tests. |
| `npm run build:check` | Check that the build left the source tree unchanged. |
| `npm run quality:static` | Run static source, CSS, rendering-sink and design-token guards. |
| `npm run perf:budget` | Check asset size budgets. |
| `npm run verify` | Run the broader local build, test, browser and performance gate. |
| `npm run build:ecosystem -- --node-bin 24=<bin-directory>` | Build the assembled site with sibling applications. |
| `npm run test:integration` | Smoke-test an assembled site. |

With Node 22, the ecosystem build also needs a Node 24 installation for TYRES; point `<bin-directory>` to its binaries. Release builds require clean sources. `verify` needs Chrome; `test:integration` needs Chromium or Chrome. Set `CHROME_PATH` if needed.

## Publishing an article

1. Start the author server and use `generate.html` to create an article, or `housekeeping.html` to edit an existing one. The latter only edits articles with a `source.txt` file.
2. Add a fine-grained GitHub token in the tool and publish. Ordinary publishes use an `author/...` branch; editorial-review publishes and material corrections use `editorial/review/...`.
3. **Site Quality** checks the PR. After it succeeds, **Publish Article** verifies and merges trusted author-branch PRs. Editorial-review PRs require human review and manual merge.
4. **Deploy Pages** builds and publishes the merged sources. For local work, `npm run build:blog` renders article HTML, indexes and discovery pages, author pages, sitemap and feed under `.build/rendered/`.

See the [publishing model](docs/architecture/static-publishing-model.md) and [article media policy](docs/publishing/article-media-policy.md) for details.

## Build and deploy

A main-site `build:public` runs Pages and newsletter guards, expands shared HTML, builds the blog and assets, validates data contracts, then assembles and validates a filtered `dist/`. The build leaves tracked source files unchanged. The artifact and preview resolve public files in this order: compiled assets in `.build/assets/`, rendered output in `.build/rendered/`, article inputs in `content/articles/` for article routes, then authored files in `site/`.

On each push to `main`, **Site Maintenance** selects the release checks and calls **Deploy Pages**. **Publish Article** calls it directly after automatic article merges. Dependabot PRs are merged manually after review. The deploy workflow checks out current `main` with full history, builds and uploads `dist/`, and deploys it to GitHub Pages. Scheduled standings maintenance calls the same workflow after committing a changed external snapshot. **Deploy Pages** also has scheduled and manual entry points.

Aggregation is enabled in [sources.json](config/ecosystem-sources.json): the Pages action builds the pinned sibling applications, assembles them with the main site and runs artifact and release checks. **Ecosystem acceptance** exercises the assembled site on relevant PRs. **Publish Article** handles the trusted author PR flow; **Intelligence Snapshot**, **Intelligence Health**, and **Security Headers** handle their respective operational checks and updates. Run **TYRES pin update** manually to promote a newer TYRES revision.

## Repository layout

| Directory | Contents |
| --- | --- |
| `.github/` | Actions, workflows and dependency configuration. |
| `config/` | Ecosystem pins, design tokens, performance/rendering budgets and editorial config. |
| `content/` | Article source documents, media and source-less legacy HTML (`articles/`). |
| `data/` | Site data, including frozen legacy article metadata (`blog-legacy-posts.json`), manifests, BetCast snapshots (`betcast-snapshots/`) and provider captures. |
| `docs/` | Maintainer guides and operational documentation. |
| `experiments/` | Editorial growth experiments. |
| `site/` | Main-site HTML pages, partials, styles, scripts, fonts, images, blog runtime and discovery shells (`blog-module/`), THE GRID (`standings/`), Race Desk assets (`race-desk/`), author tools (`generate.html`, `housekeeping.html`), Intelligence dashboard (`dashboard/`) and fallback pages (`f1telemetry/`, `ghostcar/`, `tyres/`). |
| `tools/` | Build, blog, authoring, Race Desk, standings, intelligence, deployment and quality tools. |

## Quality gates

**Site Quality** runs on PRs to `main`, with a narrower route for content-only changes. Its checks include:

- Public artifact build, Pages and newsletter guards, data contracts and artifact validation.
- Read-only build checks for all changes, plus static source, rendering and design-token guards.
- Asset size budgets and editorial media checks.
- Blog, author, standings, security and deployment tests, with additional module tests where applicable.
- Browser and presentation checks, including Race Desk and layout checks for applicable changes.

On a clean checkout, run `npm run build:check` after building. To verify a working tree with local changes, use `npm run build:check -- --snapshot /tmp/f1s-source.json` before the build and `npm run build:check -- --compare /tmp/f1s-source.json` afterward.

**Ecosystem acceptance** also builds and checks the assembled site for relevant changes. See the [CI guide](docs/ci/README.md) for routing and details.

## Further documentation

- [Documentation index](docs/README.md)
- [Static publishing model](docs/architecture/static-publishing-model.md)
- [CI guide](docs/ci/README.md)
- [Deployment architecture](docs/architecture/deployment-architecture.md)
- [Article media policy](docs/publishing/article-media-policy.md)
- [Article URL policy](docs/search/article-url-policy.md)
- [Release checklist](docs/publishing/release-checklist.md)
- [Intelligence operations](docs/intelligence/operations.md)

# F1 Stories

[F1 Stories](https://f1-stories.gr/) covers Formula 1 in Greek, from race weekend analysis to stories from the sport's past.

[![F1 Stories homepage featuring Keke Rosberg's win in Adelaide](docs/screenshots/home.jpg)](https://f1-stories.gr/)

[Read the Rosberg story](https://f1-stories.gr/blog-module/blog-entries/20261212W/article.html) · [Browse the archive](https://f1-stories.gr/blog-module/blog/) · [Explore THE GRID](https://f1-stories.gr/standings/)

## Articles and race data

Each article has a permanent address. Editors can change a headline without breaking links to the story. When two stories go up on the same day, the [homepage uses Git history](tools/blog/publish-order.js) to put the most recently published one first.

[THE GRID](site/standings/) uses Jolpica and OpenF1 data to show how the championship unfolded. For example, you can read the [2026 Japanese Grand Prix results](https://f1-stories.gr/race-desk/gp/2026-japanese-gp/) and see [the standings after Suzuka](https://f1-stories.gr/standings/?season=2026&round=3). That link stays on round three as the season moves on.

[<img src="docs/screenshots/article.jpg" width="49%" alt="Greek article about the 1985 Australian Grand Prix">](https://f1-stories.gr/blog-module/blog-entries/20261212W/article.html) [<img src="docs/screenshots/grid.jpg" width="49%" alt="THE GRID showing the drivers' championship after round 23">](https://f1-stories.gr/standings/)

## Run locally

Use a current Node.js 22 release to match CI. The development tools require at least 22.19 on that line.

```sh
npm ci
npm run preview
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/) once the build finishes. To create or edit an article, run `node tools/author/serve-tools.mjs` in another terminal and follow the [author guide](docs/architecture/static-publishing-model.md#author-flow).

Run `npm run check` for linting, formatting and static checks. `npm test` builds the site and runs the main test suites, including browser tests that need Chrome.

## How the site is built

The [blog builder](tools/blog/) reads [article files](content/articles/) and renders the stories, archive, RSS feed and sitemap. The [site directory](site/) holds the HTML templates, styles and browser JavaScript. GitHub Actions builds the static site and deploys it to GitHub Pages.

Run `npm run build:public` to build and validate the main site in `dist/`. For a focused test run, use `npm run test:blog` or `npm run test:standings`. The [publishing guide](docs/architecture/static-publishing-model.md#quality-commands) lists the other checks.

The full deployment also includes [Telemetry](https://github.com/georgiosbalatzis/f1-telemetry-dashboard), [GhostCar](https://github.com/georgiosbalatzis/ghostcar), [TYRES](https://github.com/georgiosbalatzis/Tyres) and [BetCast](https://github.com/georgiosbalatzis/BetCastVisualisation). The [combined build](docs/architecture/deployment-architecture.md) uses [pinned revisions](config/ecosystem-sources.json) and needs Node.js 24 for TYRES.

[Contributing](CONTRIBUTING.md) · [Documentation index](docs/README.md) · [CI guide](docs/ci/README.md) · [Release checklist](docs/publishing/release-checklist.md)

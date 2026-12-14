# Contributing to F1 Stories

For a story or correction, start with the [author tools](docs/architecture/static-publishing-model.md#author-flow). For a change to the site or build, use a branch from `main`.

## Work locally

Clone with full history. The blog uses the first commit that added each article to order stories published on the same day. Use a recent Node.js 22 release (22.19 or later on that line) and install Chrome for browser tests.

```sh
npm ci
npm run preview
```

Open [the local site](http://127.0.0.1:4173/). Edit page templates, styles and browser scripts in [site/](site/), build scripts and checks in [tools/](tools/). Leave `.build/` and `dist/` out of commits.

## Check the change

Run `npm run check` for lint, formatting and static checks. Build with `npm run build:public` before running the focused suites below. Rebuild after changing browser code or templates so the tests see the latest pages.

| If you changed | Run |
| --- | --- |
| Article rendering, feeds or discovery | `npm run test:blog` |
| Generate or Housekeeping | `npm run test:author` |
| THE GRID, shared links or embeds | `npm run test:standings` and `npm run test:race-desk:browser` |
| Race Desk data or navigation | `npm run test:race-desk` and `npm run test:race-desk:browser` |
| Build scripts or artifact contents | `npm run test:build` |
| Layout or responsive styles | `npm run qa:visual` |

For changes across several areas, `npm test` builds the site and runs the main suites. Run the separate browser or visual checks above where relevant. See the [CI guide](docs/ci/README.md) for what runs on GitHub.

## Open a pull request

- Pick a short branch name such as `fix/standings-share-link`. Describe the change in the commit subject, for example `Keep the selected round in shared standings links`.
- Target `main`. Give the reviewer a page or command to try and say what should happen. For a bug fix, include a regression test when practical. For a visual change, show the affected viewport.
- Check **Site Quality** and any other workflows triggered by the change. Review the [release checklist](docs/publishing/release-checklist.md) for changes to public pages.

## Publishing articles

A published folder under `content/articles/` determines the article URL. Keep its name when editing. For an article with `source.txt`, edit that source and review the generated page locally. Some older articles have only archived HTML. See [file ownership](docs/architecture/static-publishing-model.md#file-ownership) before changing one.

Leave `author/*` and `editorial/review/*` branches to the author tools. Eligible author PRs can merge automatically after Site Quality passes. [Editorial review](docs/publishing/editorial-review.md) and [material corrections](docs/publishing/article-corrections.md) require human review. Keep scheduled data refreshes separate from code changes.

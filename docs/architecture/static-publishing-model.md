# Static publishing

Edit site and article sources, build tools and reviewed data snapshots in Git. Run `npm run build:public` to preview the main site. The build renders HTML, XML and public data into `.build/rendered/`, compiles browser assets into `.build/assets/` and validates the output in `dist/`.

The [Pages build](deployment-architecture.md) combines this output with the other applications. Everything in `dist/` is public, including the author tools `generate.html` and `housekeeping.html`. Git ignores this directory.

## File Ownership

### Source Files

| What to change | Where to edit |
| --- | --- |
| Site pages and shared markup | [Page shells](../../site/) and [partials](../../site/partials/) |
| Browser scripts and styles | [Scripts](../../site/scripts/), [stylesheets](../../site/styles/), `site/home.css` and `site/theme-overrides.css` |
| THE GRID | [Standings](../../site/standings/) |
| Article layout and rendering | [Template and runtime](../../site/blog-module/blog/) and [blog builder](../../tools/blog/) |
| Author tools | `site/generate.html`, `site/housekeeping.html`, [scripts](../../site/scripts/author/) and [styles](../../site/styles/author/) |
| Build and checks | [Build scripts](../../tools/build/), [quality checks](../../tools/qa/), [workflows](../../.github/workflows/) and `package.json` |

### Article Content

Article folders live under `content/articles/<entry-id>/`.

Tracked article content can include:

- exported `.txt` or `.docx` source used by the blog processor
- the archived `article.html` for the 202 source-less legacy articles
- optimized article media, primarily AVIF/WebP
- small data files used by a specific article, such as CSV input for tables

Raw JPG, JPEG, PNG, and GIF article originals are not default source assets. The current policy is zero tracked raw article images unless a review explicitly updates the media baseline. See `docs/publishing/article-media-policy.md`.

### Build Outputs And Data Snapshots

Authored shells retain their include and content markers. The build expands and stamps them under `.build/rendered/`. It also renders article HTML, image variants for new articles, discovery and author pages, Race Desk hubs, blog indexes, sitemap and feed there. Each blog build recreates the rendered article tree from current sources and raw worker outputs keyed by their build inputs. `.build/blog-source-cache.json` supplies the resulting editorial metadata to downstream tools.

`data/blog-legacy-posts.json` is the authored, frozen archive metadata for the source-less articles. It supplies their metadata and preserves the reviewed order for articles imported at the same time. Edit it only for an intentional archive metadata correction or a reviewed change to the set of source-less articles. Their tracked HTML supplies the article bodies.

Standings caches and round snapshots under `site/standings/` are committed inputs refreshed from the standings providers. The encrypted Intelligence snapshot is a separate data input. Generated data contracts are documented in `docs/architecture/data-contracts.md` and checked by `node tools/build/validate-data-contracts.mjs`.

The editorial shell is shared by the home, blog archive, standings, and article routes through `site/styles/editorial.css`, the self-hosted `site/styles/home-fonts.css`, and route stylesheets. `tools/build/article-editorial.mjs` migrates archived article shells through the normal asset stamping step without reparsing or replacing article bodies. New posts inherit the same shell from `site/blog-module/blog/template.html`. Every normal asset stamp refreshes the marker-wrapped article stylesheet URLs from the current manifest, so shared style changes propagate without a content rebuild. The public artifact explicitly includes the archive, article and standings editorial stylesheets and font subsets.

### Local Or Ignored Files

Keep dependencies, local caches, extracted drafts, test reports, source maps and private editorial state out of the public artifact. The build checks the files it copies to `dist/`. Leave both `dist/` and `.build/` out of Git.

## Author Flow

Use `generate.html` for new article creation and `housekeeping.html` for edit/delete workflows. Serve the repo locally instead of opening files with `file://`, because the tools and site use absolute paths.

```bash
node tools/author/serve-tools.mjs
```

The local author flow is:

1. Open the generated local author URL.
2. Create or edit the article.
   - `generate.html` is a five-step flow (Βασικά → Κείμενο → Εικόνες → Προεπισκόπηση → Έλεγχος & PR). The review step lists every advisory warning before the PR; a same-day folder collision is an explicit choice between a new `-N` version and a replacement (which asks again).
   - `housekeeping.html` groups the archive into maintenance lanes computed from `blog-index-data.json` (title hygiene, missing internal tags, repeated titles, non-standard folder names, open `author/*` PRs) plus an "all articles" lane. Only folders with `source.txt` (the index `s` flag) are editable; source-less legacy articles are listed read-only. Quick fixes rewrite only `source.txt`. An edit never renames the folder, since it is the article's permanent URL (`docs/search/article-url-policy.md`): author and date are read-only for every article, and the save refuses a changed value. Also, an article with a PR opened in the current session stays locked until reload so two PRs never rewrite the same file.
3. Add a fine-grained GitHub token when publishing.
4. Publish from the tool. The tool creates an `author/...` branch and opens a pull request through the GitHub API.
5. `Site Quality` builds and validates the pull request with read-only permissions.
6. After the quality run succeeds, `Publish Article` verifies that the PR is a trusted author-tool change and merges it to `main`.
7. `Publish Article` calls the reusable Pages deployment as its final job. Pages checks out current `main` with full history, builds the site and deploys the validated combined artifact.

The expected Actions history for one author-tool publish is therefore two top-level runs: `Site Quality` and `Publish Article`. The Pages build and deployment are jobs inside `Publish Article`, not a second downstream workflow run. Non-author pull requests keep the normal manual review and merge flow.

### Editing the Edition Index

`config/editorial/editorial-selection.json` retains its existing keys:

```json
{
  "lead": "20260924W",
  "secondary": ["20260923G", "20260920W"],
  "deepReads": ["20260605G", "20260604T"]
}
```

- Values are article folder ids. On the Edition Index `lead` leads the latest publication week when it belongs to that week; otherwise the index uses the newest story and prints a warning. Clear `lead` to return to newest-first. Homepage cover selection remains its existing newest-story behavior; it does not read this key.
- `secondary` and `deepReads` are preserved but **inactive in the Edition Index**. The retired Journal front used three secondary slots and two deep-read slots (with newest unused Analysis stories as fallback). Those visual sections are retired; neither key affects the homepage or the technical spread.
- `homeTech` retains the homepage technical-spread behavior described below.
- Run `npm run build:blog` (or any full build) to re-render the static discovery pages.
- Writer discovery keeps `/authors/` and the existing `?author=` filters. Dedicated `/blog-module/blog/author/<slug>/` pages are deferred to a later feature.
- ΝΕΟ covers publication day plus six Athens calendar days; exactly seven-day-old and future stories are excluded. Builds mark relative to the newest published day and the browser removes stale labels. Without JavaScript, unchanged output can retain expired labels until the next build/deploy.

### Choosing the homepage's technical spread

The dark "TECHNICAL DEEP DIVE." spread on the homepage shows one Technical story. Choose it in the same file:

```json
{ "homeTech": "20261006F" }
```

- The value is one article folder id. A pick stays until someone changes it: clear it (`""`) to return to the newest Technical story.
- With no valid pick, the spread shows the newest Technical story that is not the homepage cover. The homepage Journal then skips whichever story the spread shows, so no story appears twice.
- The pick must be a published (built) article whose primary category is Technical and that is not the cover. A pick that is unknown, the wrong category or the cover prints a build warning and the spread falls back to the newest Technical story.
- Same-day stories keep the order the build already gives them (`publish-order.js`), so the fallback is stable between builds.
- The spread's data panel follows the story: it shows Friday's numbers for the team named in the title or tags (Mercedes, Ferrari, …), or for the fastest team when none is named.

### Artwork with printed type

If a Technical story's lead image is artwork with lettering of its own (a promotional graphic) or a diagram, add this to the story's front matter:

```
homeImage: graphic
```

The spread then starts the image after the "TECHNICAL" mast on desktop and drops the photograph shade, colour filter and hover zoom. At every width, the graphic keeps its proportions and the caption sits below it. Below 992px, the layout stacks and the data panel also starts below the graphic, so printed artwork stays visible. Leave it out for photographs, which keep the crossing. It describes the image only; it does not choose the story.

After changing an existing article's flag, `npm run build:public` rebuilds that article. The incremental build checks the input digest stored as `digest` in `.build/article-builds/<id>/post.json`.

For manual local article work:

```bash
npm run build:blog
```

Use a full force rebuild only when the normal incremental path is not enough:

```bash
npm run build:blog:force
```

If article markup changes intentionally, update and review the golden fixtures:

```bash
node tools/blog/__tests__/run-golden.js --update
npm run test:blog
```

## Build Flow

The normal full build is:

```bash
npm run build
```

It expands shared HTML, rebuilds the blog, builds icons and Bootstrap, minifies browser assets, and stamps HTML references.

The publishable artifact build is:

```bash
npm run build:public
```

That command runs:

1. `node tools/build/pages-source-guard.mjs`
2. Clear the rendered directory, then run `node tools/build/refresh-nav-snapshot.mjs`, `npm run build:blog`, `npm run build:assets` (the blog build expands shared HTML and builds from local inputs)
3. `node tools/build/validate-data-contracts.mjs`
4. `node tools/build/public-artifact.mjs`
5. `node tools/build/validate-public-artifact.mjs`

`public-artifact.mjs` assembles `dist/` from allowlisted public files and referenced article/media assets. `validate-public-artifact.mjs` rejects private files, source files, stale references, missing required files, broken metadata URLs, bad sitemap links, missing security policy output, and representative route failures.

The public artifact assembler and `npm run preview` use the same per-file lookup order: `.build/assets/`, `.build/rendered/`, `content/articles/` for article routes, then `site/`. Preview builds and checks assets before starting the local server.

## Deploy flow

[Site Quality](../../.github/workflows/quality.yml) validates PRs. [Site Maintenance](../../.github/workflows/publish-blog.yml) routes pushes to `main` to Deploy Pages. Trusted author merges call Deploy Pages directly. Editorial review and material corrections require a manual merge.

Pages publishes the assembled site. See [deployment](deployment-architecture.md) for assembly, scheduling and rollback, and the [CI guide](../ci/README.md) for checks by change type.

## Quality Commands

Use the smallest command that covers the change while iterating, then use the full gate before release-level changes.

| Command | Protects |
| --- | --- |
| `node tools/build/pages-source-guard.mjs` | Pages deployment and author-tool source boundary checks. |
| `npm run build` | Shared HTML, blog output, minified assets, stamped refs. |
| `npm run build:public` | Full public artifact assembly and artifact validation. |
| `node tools/build/validate-data-contracts.mjs` | Generated JSON/cache schema and version expectations. |
| `npm run build:check` | Read-only source verification against HEAD or a pre-build local snapshot. |
| `npm run check` | Runs ESLint, Prettier and the static source checks used by Site Quality. |
| `npm run lint` | Checks browser and Node.js code in `site/` and `tools/`, including tests. |
| `npm run format:check` | Checks formatting in the ESLint config, CI utilities and race scheduling scripts. |
| `npm run format` | Applies Prettier to the same files. |
| `npm test` | Builds the public site, then runs the blog, standings, author, build, Race Desk, Intelligence, deployment and security suites. Requires Chrome. |
| `npm run quality:static` | Static source rules and raw HTML rendering sink policy. |
| `npm run audit:runtime` | Runtime dependency and browser-surface audit checks. |
| `npm run test:blog` | Blog golden output and article-rendering regression coverage. |
| `npm run test:author` | Author helper modules and publishing helpers. |
| `npm run test:standings` | Standings core module behavior. |
| `npm run perf:budget` | Critical CSS/JS size budget. |
| `node tools/qa/article-media-guard.mjs` | Repository-side article media budget and raw image policy. |
| `node tools/qa/public-image-guard.mjs` | Public image delivery budget. |
| `npm run test:consent` | Consent banner and analytics behavior. |
| `npm run qa:visual` | Critical-route visual, accessibility, focus, contrast, and 404 smoke checks. |
| `node tools/qa/lighthouse-guard.mjs` | Lighthouse performance/accessibility/SEO budgets over the built artifact. |
| `npm run verify` | Full release gate. |

For clean-checkout confidence, run the full gate from a fresh clone or temporary worktree:

```bash
npm ci
npm run verify
```

For local changes, run `npm run build:check -- --snapshot /tmp/f1s-source.json` before building and `npm run build:check -- --compare /tmp/f1s-source.json` afterward. Use `npm run build:check` after building in a clean checkout.

## Review Rules

- Review source files for intent.
- Review the built artifact or golden output for expected public changes.
- Regenerate minified files, stamped hashes, generated blog indexes and caches from their inputs.
- Keep `.build/`, `dist/` and `perf/visual-qa/` out of Git.
- Do not add raw article images without updating the article media baseline and explaining the exception.
- Do not bypass `build:public` for deploy validation.
- When a generated data format changes, update `tools/build/validate-data-contracts.mjs` and `docs/architecture/data-contracts.md` in the same change.
- When public artifact ownership changes, update `tools/build/public-artifact.mjs`, `tools/build/validate-public-artifact.mjs`, and this guide.

## Why the build leaves the source tree unchanged

The author tools submit article inputs through GitHub. The build renders current articles under `.build/` and reads legacy HTML directly when it is the only source. Committing generated output would make editorial reviews include unrelated changes to indexes, shared templates and asset hashes.

The [publishing decisions](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/architecture/static-publishing-model.md#decision-records) describe the move to read-only builds and the reasons for using a static site.

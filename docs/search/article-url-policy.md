# Permanent article URLs

Keep existing addresses and continue assigning folder IDs to new articles. Descriptive URLs remain deferred. Any change requires the [owner's written approval](#approval-before-any-migration).

## Current policy

Every article has one public address, derived from its folder id:

```
https://f1-stories.gr/blog-module/blog-entries/<folder id>/article.html
```

- **Identity is the folder id**: date plus author code (`20260222T`, `20260610-2J`, older `20250505GF`, bare
  `20220101`). It is never derived from the title. The publication date is parsed from it (`shared.js` `parseDate`).
- **Encoding:** the id is percent-encoded in URLs and raw on disk. The one non-ASCII id, `20260227Τ` (Greek capital
  Tau U+03A4) → `20260227%CE%A4`, is now a retired duplicate (item 1 below); Latin `20260227T` is a different, absent folder.
- **Retired URLs** (the duplicate below, and `20260822G`, which an author change renamed to `20260822J` in #144 before
  the housekeeping fix) keep their URL as a hand-over page and appear in no listing, sitemap, feed or index
  (`tools/blog/retired.js`; checked by `validate-public-artifact.mjs` and the contract test).
- **One address everywhere:** canonical, `og:url`, Article/NewsArticle `mainEntityOfPage`, the last BreadcrumbList item,
  the sitemap `loc`, the RSS `link` and `guid`, NEXT UP, prev/next, section, archive, author and hub links, the blog
  index search and the homepage. Root-relative or absolute; never relative.
- **The RSS GUID is the canonical URL** (`isPermaLink="true"`), so a title or excerpt edit never re-announces a story.
- **Tests:** `tools/blog/__tests__/article-url-contract.test.js` (fixtures with Greek ids, then the built site).
  `validate-public-artifact.mjs` independently checks canonical = output route, `og:url`, JSON-LD, breadcrumb and
  sitemap presence on every build.

## Why addresses stay stable

The folder ID survives edits to the title. A historical migration would also have to preserve links in articles, external references, RSS readers and embedded media. GitHub Pages serves the compatibility pages as HTML, so a client-side handoff cannot supply a permanent HTTP redirect.

Two retired IDs still need special handling. The Greek capital tau in `20260227Τ` differs from the Latin T. Its URL points to `20260222T`. The old `20260822G` address points to `20260822J`. See the [retired article map](../../config/editorial/retired-articles.json) and the [original audit and redirect tests](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/search/article-url-policy.md#L37-L152).

## Future slug rules (specified, not activated)

Implemented as pure checks in `tools/blog/url-policy.js` (used by no build step) and tested in
`tools/blog/__tests__/url-policy.test.js`.

- **Format:** lowercase ASCII words joined by single hyphens, `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 3–80 characters, at
  least one letter, never starting with eight digits (never mistaken for a folder id). Matches the entity hub slugs.
- **Transliteration, not Unicode.** A Greek slug is percent-encoded when copied (six bytes per letter), exists in NFC
  and NFD forms, and folds case differently on macOS and Linux file systems: the same failure class as the raw/encoded
  split above. An ASCII slug is the same string in the URL, on disk and in the sitemap. The author tool may *suggest*
  an ELOT 743 transliteration; the editor approves it.
- **Identity:** folder id plus stored slug. A title edit never changes the slug. Greek and Latin spellings are
  different slugs and identities (`liouis-chamilton` ≠ `lewis-hamilton`).
- **Unique and never reassigned:** checked against all current slugs and the history of every slug ever published,
  deleted articles included. The same headline on another date takes `-2`, `-3`.
- **Frozen at publication.** A correction before first publication is free; after it, a slug change is a migration of
  one article and needs approval.
- **Republication** keeps id and slug; a new story gets new ones.
- **Reserved first segments:** `telemetry`, `f1telemetry`, `ghostcar`, `tyres`, `betcast`, `authors`, `standings`,
  `privacy`, `blog`, `blog-module`, `entities`, `section`, `archive`, `page`, `stories`, `assets`, `images`, `scripts`,
  `styles`, `feed`, `sitemap`, `search`, `index`, `404` and the remaining live routes (a test keeps the list in step
  with the artifact).
- **Field name.** `home-latest.json` already uses `slug` for the folder id (and the homepage validator reads it), so
  the new source field needs another name or that field renamed first.

| Headline | Approved slug |
| --- | --- |
| Formula 1 | `formula-1` |
| Ferrari SF-26 | `ferrari-sf-26` |
| Λιούις Χάμιλτον | `liouis-chamilton` |
| Lewis Hamilton | `lewis-hamilton` |
| Grand Prix Σιγκαπούρης | `grand-prix-sigkapouris` |
| 2026 Power Unit | `2026-power-unit` |
| Ο Βερστάπεν «κλέβει» τη νίκη! | `o-verstapen-klevei-ti-niki` |
| Hamilton's last lap | `hamiltons-last-lap` |
| the same headline on a second date | `<slug>-2` |
| historical folder `20260227Τ` | no slug; keeps `/blog-module/blog-entries/20260227%CE%A4/article.html` |

## Compatibility requirements

- Immutable identity; every historical URL stays reachable.
- Canonical, `og:url`, JSON-LD, breadcrumb, sitemap (percent-encoded, exactly once, never a redirected URL), RSS link,
  related, prev/next, author, hub and search-index links name the same address.
- Internal navigation always links the canonical, never a redirect.
- Redirects, where real ones exist: one hop to a served page; no self-redirects, chains or loops; a redirected URL is
  never also served as a page. Stub pages are described as stubs, not as redirects.
- `datePublished`, `article:published_time` and the sitemap `lastmod` do not change with the URL (today they come
  from the folder name).

### RSS GUID stability

A GUID is the URL the item was first published with, forever. A new article's GUID is its first canonical URL. A
migrated article keeps its legacy GUID and marks it `isPermaLink="false"` while its `link` moves. The feed holds 30
items, so a GUID change re-announces up to 30 stories.

## Prerequisites

For new articles, first unify URL generation across [all producers](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/search/article-url-policy.md#readiness-matrix). Add a unique, immutable slug field distinct from the existing `home-latest.json` field. Update authoring, absolute asset URLs, validation, analytics and the artifact builder. Capture a Search Console baseline.

For historical articles, also require server-side permanent redirects, a reviewed mapping, preserved feed GUIDs, canonical and coverage exports and a rollback plan.

## Search Console observation checkpoint

Record the following before revisiting either decision.

- indexed and not-indexed article URLs, with reasons;
- "Duplicate, Google chose different canonical than user", and whether the retired `20260227Τ` is reported as a
  redirect consolidated onto `20260222T`;
- impressions and clicks for article pages, by URL;
- crawl errors for `/blog-module/blog-entries/` paths.

Revisit this document with that data. Without it the status stays KEEP / DEFER.

## Rollback

Stop assigning slugs to new articles and continue serving every URL already published. A historical migration also requires removing the redirect rules and restoring the original canonicals without leaving two indexable copies.

## Approval before any migration

Obtain written owner approval in a separate PR. Include the affected article set, checkpoint evidence, proposed URL rules, compatibility plan and rollback steps. For existing articles, also include the redirect map and hosting changes. Until approval, the contract tests require the existing folder-based addresses.

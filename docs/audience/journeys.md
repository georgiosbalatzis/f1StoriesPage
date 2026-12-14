# Reading journeys

A journey connects articles that readers should read in order. Each member shows its position and explains the next step. Editors choose the order independently of NEXT UP and the chronological navigation.

## Source and schema

Source of truth: [`data/audience/reading-journeys.v1.json`](../../data/audience/reading-journeys.v1.json), build input only
(`data/audience/` is never copied to `dist/`).

```json
{
  "version": 1,
  "journeys": [{
    "slug": "ascii-kebab-case",
    "status": "draft | published | retired",
    "title": "Greek title (≤90)",
    "description": "why read these in this order (≤200)",
    "steps": [
      { "position": 1, "articleId": "20250424-2G", "transition": "why the next step follows (≤240)" },
      { "position": 2, "articleId": "20250506G" }
    ],
    "revised": "YYYY-MM-DD",
    "review": { "status": "pending" },
    "retired": { "date": "YYYY-MM-DD", "reason": "…" }
  }]
}
```

- Strict keys at every level; strings without surrounding whitespace or control characters.
- `slug` ASCII kebab case (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, ≤60), unique across every record, retired ones included (a
  retired slug is never reused).
- `retired` is present if and only if `status` is `retired`.
- `steps`: 2–6; `position` runs 1..n in array order; `articleId` is a canonical article id (path-safe), unique within the
  journey. Every step except the last has a `transition`; the last has none. Six is the ceiling because the component lists
  the whole series at the end of an article; a longer series should be split.
- An article may belong to **at most one `published` journey** (drafts may overlap). Two published journeys sharing an
  article stop the build: the editor resolves the overlap before publishing; nothing is chosen by file order.
- Approved review: `{ "status": "approved", "kind": "human", "by", "date" ≥ revised, "contentSha256" }`, the SHA-256 of the
  compact JSON of `slug, title, description, steps (position, articleId, transition), revised`. Any wording or order change
  needs a new review. Print it with `npm run journeys:validate -- --digest <slug>`.

## Approval procedure

1. An editor adds or edits a journey as `draft` / `pending`, bumps `revised`, opens a PR. CI validates the structure.
2. The reviewer reads the member articles in order and checks each transition sentence against the articles.
3. To publish, the reviewer records **their own** approval: `status: "published"` and an approved `review` with their name,
   the real date and the printed digest. Approvals require a named human reviewer; no approval is inherited from a collection, hub or
   article review.
4. Run `npm run build:blog`, then `npm run journeys:validate -- --strict`. Review the journey in the member pages under
   `.build/rendered/blog-module/blog-entries/`. The PR carries the journey source changes, and deployment rebuilds the member pages.
5. Merge and deployment follow the normal reviewed process.

## Publication eligibility (fail closed)

Structural errors stop the build (schema, duplicates, unknown or retired article ids — the message names the surviving
article, never substituted — invalid dates, partial approvals, transition rules, overlapping published journeys).

Otherwise a journey appears only when, on the build's Athens publication day: it is `published`; approved by a named human,
dated no later than today; the digest matches; `revised` is not in the future; and **every** member is a published,
indexable, self-canonical article. If any member fails, the whole journey is withheld everywhere; a series never shrinks
silently. Scheduled deployments omit a withheld journey; CI fails the PR that broke a published one.

## In the article

One component, placed at the end of the article text, before the author/share band (`rr-pitwall`), only on member articles
of an eligible journey:

- label «Ανάγνωση με σειρά · Μέρος N από M» (editorial position, not reader progress);
- the journey title (h2) and description;
- the whole series as an ordered list: the other parts are links, the current one is marked `aria-current="step"`;
- «Επόμενο: …» with the authored transition, or «Τέλος της σειράς.» on the last part.

It reuses the article text column, typography and both themes; no CSS, JavaScript, images, storage or cookies were added,
and the article template is unchanged. A reader landing on a middle part from search sees the whole series and its position.
The sector bar stops at the component (`data-article-end`).

## Build integration

`build:blog` selects journeys with the same publication day as hubs and collections and, after the article pages, NEXT UP,
topic links and the prev/next band are written, inserts or replaces the component in each member's `article.html` between
`<!-- f1s:journey:begin -->` and `<!-- f1s:journey:end -->`. The same pass walks every `article.html` on disk and strips a
stale component, so a withdrawn journey disappears on the next build. Files are written only when they change. With no
eligible journey the public artifact is byte-identical to the base.

Markers and the pit wall are located with the shared HTML tokenizer: only real marker comments count, so marker or
pit-wall strings inside scripts, textareas, attributes or other comments are left alone, and an unpaired real marker
stops the build. Every real region is stripped wherever it sits (zero or several pit walls, whitespace around it); a new
component is inserted only directly before a page's single pit wall. Every separator sits inside the markers: removing
the region restores the page byte for byte.

`validate-public-artifact` checks the actual `dist/`, after stamping, with the same locator: the component appears exactly
once on each eligible member and nowhere else; inside it, n
list entries, n−1 links in authored order (whole URLs), one current step in the right place, the right wording; the
region is byte-identical to the renderer's output for the approved selection; every member is a published, direct,
indexable article.

Commands: `npm run test:journeys`, `npm run journeys:validate [-- --strict | --digest <slug>]`.

## Removal and rollback

- **Withdraw a journey:** `status: "retired"` with a `retired` block (keep the record; it reserves the slug). The next build
  removes the component from every member.
- **A member must go:** if it is unpublished or noindexed, the journey is withheld until an editor edits it and a reviewer
  re-approves. If the article is retired (listed in the retired-articles map), the build stops with a structural error
  naming the surviving article, so the editor must edit the journey in the same change.

## Measurement

No event, parameter, dimension, model, query, identifier or storage is added ([measurement contract](measurement-contract.md)).

| Question | Existing source | Label |
| --- | --- | --- |
| Clicks from a journey to the next part ([KPI 3](measurement-contract.md#3-article-to-article-discovery)) | Journey links are plain anchors: the existing consented `internal_page_click` records them as `link_section=page`, article source → article destination, not separable from other article→article clicks | `PROXY_ONLY` (aggregate); per journey `NOT_VERIFIED` |
| Sequence progression, completion, readers who finish a series ([KPI 5](measurement-contract.md#5-reading-paths)) | None; clicks are intent, not loads; no visitor joins or stored progress | `NOT_MEASURABLE` |
| Performance guardrail ([KPI 15](measurement-contract.md#15-core-web-vitals-guardrails)) | Article RUM, no per-journey split | `PROXY_ONLY` |

Feature acceptance (approved, accessible, correct) is separate from any claim of audience impact.

## Draft examples

See the [original editorial proposals](https://github.com/georgiosbalatzis/f1StoriesPage/blob/b0e3f845eb272b2a7960cb79aaf38b88a0317086/docs/audience/journeys.md#L134-L171) for examples and review notes. Check the manifest for current status.

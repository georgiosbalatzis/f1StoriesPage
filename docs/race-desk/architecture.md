# Race Desk

Race Desk connects THE GRID, Telemetry, Ghost Car and TYRES. The main site also builds Grand Prix pages from a reviewed registry.

## Working on a Grand Prix page

- Check the [race and session registry](context.md) and [OpenF1 identity evidence](openf1-identity.md) before associating provider data with a race.
- Use the [link adapters](links.md) to build tool links. The [URL guide](url-context.md) explains what happens when the destination cannot preserve a selection.
- Review [article associations](editorial.md) and [weekend reading guides](../audience/race-gateways.md) separately.
- Check [race timelines](timeline.md) and [pace and stints](pace.md) for source requirements and rules for missing observations.

## Hierarchy in the standalone build

```text
F1 STORIES
├── Editorial (articles, authors, YouTube)
├── RACE DESK                      umbrella: "F1 STORIES / RACE DESK"
│   ├── THE GRID.                  /standings/ (this repo)
│   ├── TELEMETRY.                 georgiosbalatzis.github.io/f1-telemetry-dashboard/
│   ├── GHOST CAR.                 georgiosbalatzis.github.io/ghostcar/
│   └── TYRES.                     georgiosbalatzis.github.io/Tyres/
└── BETCAST.                       sibling product, not part of Race Desk
```

| Level | Name | Where it appears |
|---|---|---|
| Global section | `Δεδομένα` | Global masthead nav. |
| Umbrella | `F1 STORIES / RACE DESK` | Kicker above each product title. Never a heading. |
| Products | `THE GRID.` `TELEMETRY.` `GHOST CAR.` `TYRES.` | The product's H1, with the full stop in signal red. |
| Product sections | e.g. Οδηγοί, Κατασκευαστές, Ρυθμός ελαστικών | THE GRID's own report tabs. Functional Greek labels, not brands. |

## Rules

- **Global nav is stable.** It stays `Αρχική · Άρθρα · YouTube · Βαθμολογία · Δεδομένα · Συντάκτες · BetCast`. Race Desk, its products, and the product switcher never go in the masthead.
- **Race Desk nav is local.** It only appears inside a Race Desk product, as `<nav aria-label="Race Desk">` with exactly four links in this order: THE GRID, TELEMETRY, GHOST CAR, TYRES. The current product carries `aria-current="page"`, and only one item is current.
- **BetCast is outside Race Desk on purpose.** It is a separate product with its own global nav entry. Do not add it to the switcher.
- **"Data Hub" and "Data Desk" are retired.** Use "Race Desk" for the family and the product name for a specific tool. Lowercase *δεδομένα* in prose is fine.
- **Product names stay in English.** Surrounding copy is Greek. Do not translate THE GRID, TELEMETRY or GHOST CAR.
- **Brand does not have to match the URL.** THE GRID lives at `/standings/`, and `?tab=` deep links keep working. Do not rename routes for branding.
- **SEO keeps the descriptive terms.** Titles pair the product with the search phrase, e.g. `THE GRID — Βαθμολογίες Πρωταθλήματος Formula 1 | F1 Stories`.

## Product destinations

The standalone main site links to the child applications on github.io. The [combined deployment](../architecture/deployment-architecture.md) serves them on the same origin. Use ordinary same-tab links.

| Product | Public path |
| --- | --- |
| THE GRID | `/standings/` |
| TELEMETRY | `/telemetry/` |
| GHOST CAR | `/ghostcar/` |
| TYRES | `/tyres/` |

## Switcher layout

See [the standings page](../../site/standings/index.html) and its [stylesheet](../../site/standings/standings-editorial.css).

- **Position.** The switcher shares the kicker's thin rule, above the H1. Desktop: kicker on the left, products on the right. Below 768px: the products wrap onto their own sub-rule.
- **Visual language.** Labels are Barlow Condensed 700 at 0.9375rem. Inactive labels use `--text-secondary`. The current product uses `--text-primary` plus a 3px signal bar on the rule, so the state does not depend on color alone. Focus is a 2px `--accent` outline. Each target is at least 44px tall. No pills, cards, logo or hamburger.
- **Hierarchy contrast.** Products are marked by a bar on the rule *above* them. THE GRID's report tabs (below the timing band) use an underline *below*, and on mobile they become a `<select>`. The two levels never look alike.
- **Other apps.** Telemetry, Ghost Car and TYRES reproduce the same three levels: kicker, product H1, and switcher with their own item current. Map the tokens to their `f1stories-theme` equivalents. Do not ship a shared package yet.
- **Page titles.** Every product uses `PRODUCT — what it is | F1 Stories`, e.g. `GHOST CAR — Σύγκριση γύρων Formula 1 | F1 Stories`.
- **Source, not "live".** A product's signal band names its data source (`Δεδομένα OpenF1`, `Προεπισκόπηση Pirelli`). Recorded sessions are never labelled live.

## Race Desk index (this repo)

`site/partials/race-desk-index.html` explains the family on the main site: the four products in switcher order, each with one line on what it shows and its data source. It is a `<section>` with a heading, not a second `aria-label="Race Desk"` nav. It sits under THE GRID on the homepage (h3) and at the foot of `/standings/` (h2, THE GRID `aria-current`), is hidden in standings embeds, and is styled in `styles/editorial.css` (`.desk-index`). `tools/build/__tests__/race-desk-index.test.mjs` pins the order, URLs and current item.

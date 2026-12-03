# Related-articles finder (Step 2)

Step 2 of `site/generate.html` provides a single optional **Βρες σχετικά άρθρα** button (`#archive-toggle`) that toggles a compact lookup drawer (`#research-notebook`) beside the writing area on wide desktops (`≥1380px`) and above it on smaller screens.

## Workflow

1. Click **Βρες σχετικά άρθρα** and enter keywords, a title, an author name, or an article ID.
2. On the first search, `site/scripts/author/research-assistant.js` lazily loads `/blog-module/blog-index-data.json` (compact v2 metadata) and caches it for the session. Nothing is fetched at page load or on opening the drawer.
3. Results are ranked by matched query words, then field weight (headline 6, specific tag 3, excerpt 2, author 1, with 4+ letter prefix matching for half weight and phrase bonuses), exact ID/headline first, ties newer-first then by ID. Generic tags (`F1`, `Racing`, `News`, `GP`, years) and stop words are ignored. Only published articles (`date <= today` in Athens) on the canonical `/blog-module/blog-entries/<encoded id>/article.html` route are returned.
4. Click **Αντιγραφή URL** to copy the canonical path, or **Αντιγραφή Markdown** to copy `[phrase](url)` using either the optional **Φράση συνδέσμου** field or the current text selection in `#gen-content`. The drawer never modifies the draft or touches IndexedDB / credentials.
5. Pressing `Escape` or **Κλείσιμο** closes the drawer and returns focus to **Βρες σχετικά άρθρα**.

## Source & tests

- `site/generate.html`
- `site/scripts/author/research-assistant.js`
- `site/styles/author/generate.css`
- `tools/author/__tests__/research-assistant.test.mjs`
- `tools/author/__tests__/research-browser.test.mjs`

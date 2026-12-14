import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolvePublicPath } from './asset-sources.mjs';
import { REPO_ROOT } from './artifact-paths.mjs';

export const resolveRepoFile = relPath => resolvePublicPath(REPO_ROOT, relPath);

export function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Match every way a ref to sourceRel might appear in an HTML attribute:
//   href="/styles.css"                    (root-absolute)
//   href="styles/shared-nav.css"          (relative with subpath)
//   href="standings.css"                  (bare basename, usually same-dir)
//   href="styles.css?v=anything"          (existing query string, any form)
// The minified replacement mirrors the same prefix form to keep the page
// happy regardless of its own location in the tree.
function buildPatternsFor(sourceRel) {
    const basename = path.basename(sourceRel);                  // e.g. styles.css
    const minBasename = path.basename(sourceRel).replace(/\.(css|js)$/, '.min.$1');
    const minRel = sourceRel.replace(/\.(css|js)$/, '.min.$1');
    const refs = [];
    const seen = new Set();

    function addRef(from, to) {
        const key = `${from}=>${to}`;
        if (seen.has(key)) return;
        refs.push({ from, to });
        seen.add(key);
    }

    // Root-absolute form: "/styles/shared-nav.css"
    addRef('/' + sourceRel, '/' + minRel);
    // Root-absolute minified form already present from a previous stamp.
    addRef('/' + minRel, '/' + minRel);

    // Relative-with-subpath form: "styles/shared-nav.css"
    if (sourceRel.includes('/')) {
        addRef(sourceRel, minRel);
        addRef(minRel, minRel);
    }

    // Bare basename (only if the source has no subpath, else ambiguous)
    if (!sourceRel.includes('/') || sourceRel.split('/').length === 2) {
        addRef(basename, minBasename);
        addRef(minBasename, minBasename);
    }

    return refs.map(ref => ({
        regex: new RegExp(
            `(href|src)=("|')(` + escapeRegex(ref.from) + `)(\\?[^"']*)?(\\2)`,
            'g'
        ),
        toRef: ref.to,
        source: sourceRel
    }));
}

export function buildPatternsFromManifest(manifest) {
    const out = [];
    for (const [sourceRel, info] of Object.entries(manifest)) {
        const patterns = buildPatternsFor(sourceRel);
        for (const p of patterns) {
            out.push({ ...p, hash: info.hash });
        }
    }
    // Sort longer `from` refs first so "/scripts/perf/web-vitals-beacon.js"
    // wins before a generic "web-vitals-beacon.js" rule ever runs.
    out.sort((a, b) => b.regex.source.length - a.regex.source.length);
    return out;
}

export function rewrite(html, patterns) {
    let result = html;
    const hits = [];
    for (const p of patterns) {
        result = result.replace(p.regex, (match, attr, q) => {
            const stamped = `${attr}=${q}${p.toRef}?v=${p.hash}${q}`;
            if (match !== stamped) {
                hits.push({ source: p.source, from: match, to: stamped });
            }
            return stamped;
        });
    }
    return { result, hits };
}

export function sha256Short(input) {
    const abs = resolveRepoFile(input);
    const buf = fs.existsSync(abs) ? fs.readFileSync(abs) : Buffer.from(input);
    return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

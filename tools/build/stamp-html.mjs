#!/usr/bin/env node
// stamp-html.mjs — rewrite tracked HTML files to reference .min.* assets
// with a content-hash query string from tools/build/asset-manifest.json.
//
// Idempotent: re-running produces identical output. Only the content hash
// changes when the underlying asset changes.
//
// Scope: explicit list of shell HTML files below. Asset stamping deliberately
// does NOT touch blog-module/blog-entries/**/article.html — those are
// committed content artifacts that will be regenerated on the next blog
// rebuild via the (already-stamped) blog-module/blog/template.html. The narrow
// exceptions are:
//   - An idempotent editorial shell migration for archived articles without source documents.
//   - Bootstrap CDN swap, so no live HTML keeps loading Bootstrap from jsDelivr.
//   - Article runtime asset refs (ARTICLE_RUNTIME_SOURCES), restamped on every run so
//     committed articles always carry the current ?v= hashes.
//   - The shared consent summary/settings control, so archived article pages
//     keep privacy copy and the cookie-settings entry point current.
//
// Usage:
//   node tools/build/stamp-html.mjs
//   node tools/build/stamp-html.mjs --dry   # print planned edits only
//   node tools/build/stamp-html.mjs --article-ids=20260913G,20260912W
//       Refresh only these articles; every article migration pass respects the scope.
//   node tools/build/stamp-html.mjs --articles-only
//       Only the article passes, no shell pages and no minified CSS needed: `npm run build:blog` runs this so the
//       pages it renders are in their committed (stamped) form, which entity evidence line numbers refer to.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { applyArticleEditorial } from './article-editorial.mjs';
import { removeRetiredComments } from './remove-retired-comments.mjs';
import { resolveArticleScope } from './article-scope.mjs';
import { injectSecurityMeta, PAGE_CSP_PROFILES } from './security-policy.mjs';
import { hubFiles } from '../race-desk/hub-files.mjs';
import { BLOG_INDEX_REL, renderedPath, repoSourcePath, resolvePublicPath } from './asset-sources.mjs';

const { replaceYouTubeIframes } = createRequire(import.meta.url)('../blog/youtube-facade.js');

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const GENERATED_ASSETS_ROOT = path.join(REPO_ROOT, '.build', 'assets');
const resolveRepoFile = relPath => resolvePublicPath(REPO_ROOT, relPath);
const resolveAsset = resolveRepoFile;

function writeRenderedHtml(relPath, html) {
    const output = renderedPath(REPO_ROOT, relPath);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, html, 'utf8');
}
const MANIFEST_PATH = (() => {
    const generated = path.join(GENERATED_ASSETS_ROOT, 'asset-manifest.json');
    return fs.existsSync(generated) ? generated : repoSourcePath(REPO_ROOT, 'scripts/build/asset-manifest.json');
})();
let articleScope = null;

// Redirect stubs to external tools: no theme-init, no deferred head scripts (they redirect before paint).
const REDIRECT_STUBS = new Set(['ghostcar/index.html', 'f1telemetry/index.html', 'tyres/index.html']);

// HTML files whose asset references we rewrite. Add to this list with care
// — stamping a file with external asset references is fine; stamping a
// content-committed article is NOT (see module header).
const TARGET_HTML = [
    'index.html',
    'ghostcar/index.html',
    'f1telemetry/index.html',
    'tyres/index.html',
    'authors/index.html',
    'standings/index.html',
    'blog-module/blog/index.html',
    'blog-module/blog/template.html',
    'housekeeping.html',
    'privacy/privacy.html',
    'privacy/terms.html',
    'generate.html',
    '404.html'
];

// Pages that get the inlined SVG sprite + FA CDN removal (Phase 3b). Only
// pages that actually use fa-* icons need this; 404.html has
// none, so it is excluded.
const SPRITE_TARGETS = new Set([
    'index.html',
    'standings/index.html',
    'blog-module/blog/index.html',
    'blog-module/blog/template.html',
    'authors/index.html',
    'housekeeping.html',
    'privacy/privacy.html',
    'privacy/terms.html',
    'generate.html'
]);

const SPRITE_SOURCE = 'images/icons/sprite.svg';
const SPRITE_BEGIN = '<!-- f1s:icon-sprite:begin -->';
const SPRITE_END   = '<!-- f1s:icon-sprite:end -->';

// HTML files that get the critical-CSS treatment (inlined critical block +
// async-preload for local stylesheets). Excluded: 404.html,
// which already inlines all its CSS and has no external refs.
const CRITICAL_TARGETS = new Set([
    'generate.html',
    'housekeeping.html'
]);

// Editorial routes load their complete stylesheets synchronously. Their old
// critical block described the retired dark/blue system and could briefly
// paint the wrong palette and generic typography before the new CSS arrived.
const EDITORIAL_TARGETS = new Set([
    'index.html',
    'standings/index.html',
    'blog-module/blog/index.html',
    'blog-module/blog/template.html',
    'authors/index.html'
]);

// Source path of the hand-crafted critical block (resolved against manifest).
const CRITICAL_SOURCE = 'styles/critical-common.css';
const ROUTE_CRITICAL_SOURCES = {
    'standings/index.html': 'styles/critical-standings.css'
};

// Marker comments around the injected <style> block. Idempotent: the block
// is replaced in place on every run so re-stamps produce stable output.
const CRITICAL_BEGIN = '<!-- f1s:critical-css:begin -->';
const CRITICAL_END   = '<!-- f1s:critical-css:end -->';

// Self-hosted font bundle (generated by download-fonts.mjs). Replaces every
// fonts.googleapis.com <link> reference and is inserted into the preload
// section for the primary weight.
const FONTS_SOURCE = 'styles/fonts.css';
const ROUTE_FONTS_SOURCES = {
    'index.html': 'styles/home-fonts.css',
    'blog-module/blog/index.html': 'styles/home-fonts.css',
    'blog-module/blog/template.html': 'styles/home-fonts.css',
    'authors/index.html': 'styles/home-fonts.css',
    'standings/index.html': 'styles/home-fonts.css'
};

// Phase 4: self-hosted Bootstrap subset. Replaces the Bootstrap CDN CSS with
// the minified local subset and drops Bootstrap's JS bundle after the repo
// audit confirmed no Bootstrap JS components are used.
const BOOTSTRAP_SOURCE = 'styles/vendor/bootstrap.slim.css';
const ARTICLE_HTML_ROOT = 'blog-module/blog-entries';
const ARTICLE_RUNTIME_SOURCES = new Set([
    'styles.css',
    'styles/fonts.css',
    'styles/home-fonts.css',
    'styles/editorial.css',
    'blog-module/blog/article-editorial.css',
    'styles/shared-nav.css',
    'styles/vendor/bootstrap.slim.css',
    'theme-overrides.css',
    'blog-module/blog-styles.css',
    'blog-module/blog/article-styles.css',
    'scripts/theme-init.js',
    'scripts/analytics.js',
    'scripts/cookie-consent.js',
    'scripts/shared-nav.js',
    'scripts/perf/error-beacon.js',
    'scripts/perf/web-vitals-beacon.js',
    'blog-module/blog/article-embeds.js',
    'blog-module/blog/article-script.js',
    'blog-module/blog-fixes.js',
    'scripts/sw-cleanup.js'
]);

// Primary font weight to preload per page template. Picked to match the
// dominant above-the-fold text (hero h1 + body). Path is relative to the
// repo root; stamp-html looks it up in assets/fonts/ literally.
const FONT_PRELOADS = {
    'index.html': [
        'assets/fonts/barlow-condensed-700.woff2',
        'assets/fonts/ibm-plex-sans-400-600-greek.woff2'
    ],
    'standings/index.html': ['assets/fonts/barlow-condensed-700.woff2', 'assets/fonts/ibm-plex-sans-400-600-greek.woff2'],
    'blog-module/blog/index.html': [
        'assets/fonts/barlow-condensed-700.woff2',
        'assets/fonts/ibm-plex-sans-400-600-greek.woff2'
    ],
    'authors/index.html': [
        'assets/fonts/barlow-condensed-700.woff2',
        'assets/fonts/ibm-plex-sans-400-600-greek.woff2'
    ],
    // The Race Report cover sets its edition bar and timing numerals in Barlow Condensed, as the homepage does.
    'blog-module/blog/template.html': [
        'assets/fonts/barlow-condensed-700.woff2',
        'assets/fonts/ibm-plex-sans-400-600-greek.woff2'
    ],
    'generate.html': [
        'assets/fonts/dm-sans-400.woff2',
        'assets/fonts/outfit-700.woff2'
    ],
    'housekeeping.html': [
        'assets/fonts/dm-sans-400.woff2',
        'assets/fonts/outfit-700.woff2'
    ]
};

// The Edition Index's generated section and archive pages (blog-module/blog/section, /archive; written by
// tools/blog/discovery.js) are the blog index's shell with another <main>: they stamp exactly as it does.
export const isCollectionDiscoveryPage = rel => /^blog-module\/blog\/collections\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?index\.html$/.test(rel);
export const isBriefingDiscoveryPage = rel => /^blog-module\/blog\/briefing\/(?:\d{4}-w\d{2}\/)?index\.html$/.test(rel);
function listDiscoveryPages() {
    const pages = [];
    const renderedBlog = renderedPath(REPO_ROOT, 'blog-module/blog');
    const blogRoot = fs.existsSync(renderedPath(REPO_ROOT, BLOG_INDEX_REL))
        ? renderedBlog
        : repoSourcePath(REPO_ROOT, 'blog-module/blog');
    function walk(dir) {
        if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(abs);
            else if (entry.isFile() && entry.name === 'index.html') {
                const rel = `blog-module/blog/${path.relative(blogRoot, abs).split(path.sep).join('/')}`;
                if ((!rel.startsWith('blog-module/blog/briefing/') || isBriefingDiscoveryPage(rel)) && (!rel.startsWith('blog-module/blog/collections/') || isCollectionDiscoveryPage(rel)) && (!rel.startsWith('blog-module/blog/entities/') || /^blog-module\/blog\/entities\/(?:drivers|teams|circuits|grands-prix)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:page\/(?:[2-9]|[1-9]\d+)\/)?index\.html$/.test(rel))) pages.push(rel);
            }
        }
    }
    ['section', 'archive', 'entities', 'collections', 'briefing'].forEach(root => walk(path.join(blogRoot, root)));
    return pages.sort();
}
// The static author pages (authors/<slug>/, written by tools/blog/authors-page.js) are the /authors/ shell.
const AUTHORS_ROOT = resolveRepoFile('authors');
const authorPages = fs.existsSync(AUTHORS_ROOT) ? fs.readdirSync(AUTHORS_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name) && fs.existsSync(path.join(AUTHORS_ROOT, entry.name, 'index.html')))
    .map(entry => `authors/${entry.name}/index.html`).sort() : [];
for (const rel of authorPages) {
    TARGET_HTML.push(rel);
    SPRITE_TARGETS.add(rel);
    EDITORIAL_TARGETS.add(rel);
    ROUTE_FONTS_SOURCES[rel] = ROUTE_FONTS_SOURCES['authors/index.html'];
    FONT_PRELOADS[rel] = FONT_PRELOADS['authors/index.html'];
}
for (const rel of hubFiles(REPO_ROOT).filter(file => fs.existsSync(resolveRepoFile(file)))) {
    TARGET_HTML.push(rel);
    SPRITE_TARGETS.add(rel);
    EDITORIAL_TARGETS.add(rel);
    ROUTE_FONTS_SOURCES[rel] = ROUTE_FONTS_SOURCES['authors/index.html'];
    FONT_PRELOADS[rel] = FONT_PRELOADS['authors/index.html'];
}
for (const rel of listDiscoveryPages()) {
    TARGET_HTML.push(rel);
    SPRITE_TARGETS.add(rel);
    EDITORIAL_TARGETS.add(rel);
    ROUTE_FONTS_SOURCES[rel] = ROUTE_FONTS_SOURCES['blog-module/blog/index.html'];
    FONT_PRELOADS[rel] = FONT_PRELOADS['blog-module/blog/index.html'];
}

// Marker comments around the font preload block. Idempotent replacement.
const FONTS_BEGIN = '<!-- f1s:fonts-preload:begin -->';
const FONTS_END   = '<!-- f1s:fonts-preload:end -->';

// Static chunks an entry module imports, preloaded next to the entry's own modulepreload so they
// download in parallel instead of after it parses. minify.mjs derives the list from the esbuild
// metafile; chunk names are content-hashed, so the hrefs carry no ?v= and match the import URLs.
const MODULE_PRELOADS = { 'standings/index.html': 'standings/standings.js' };
const MODULEPRELOAD_BEGIN = '<!-- f1s:modulepreload:begin -->';
const MODULEPRELOAD_END   = '<!-- f1s:modulepreload:end -->';

// Pre-render the drivers report line and round from the committed snapshot, exactly as
// standings.js writes them (REPORT_DETAILS.drivers.note), so the first render already has the
// final text: the report line re-wrapped when the data arrived and moved its source links.
function stampStandingsSnapshotText(html, relPath) {
    if (relPath !== 'standings/index.html') return html;
    const snapshot = JSON.parse(fs.readFileSync(resolveRepoFile('standings/standings-cache.json'), 'utf8'));
    const list = snapshot.driverStandings?.MRData?.StandingsTable?.StandingsLists?.[0];
    if (!list || !list.season) return html;
    const round = list.round ? String(list.round) : '';
    const status = `Βαθμολογία πρωταθλήματος · Jolpica F1 · Σεζόν ${list.season}${round ? ` · Γύρος ${round}` : ''}`;
    return html
        .replace(/(<span id="season-year">)[^<]*(<\/span>)/, `$1${list.season}$2`)
        .replace(/(<span id="round-num">)[^<]*(<\/span>)/, `$1${round}$2`)
        .replace(/(<span id="standings-report-meta-status">)[^<]*(<\/span>)/, `$1${status}$2`);
}

function stampModulePreloads(html, relPath, manifest) {
    const source = MODULE_PRELOADS[relPath];
    if (!source) return html;
    const entry = manifest[source];
    if (!entry || !Array.isArray(entry.staticImports)) {
        throw new Error(`manifest missing staticImports for ${source} — run build:assets:minify`);
    }
    const block = [
        MODULEPRELOAD_BEGIN,
        ...entry.staticImports.map(rel => `    <link rel="modulepreload" href="/${rel}">`),
        `    ${MODULEPRELOAD_END}`
    ].join('\n');
    const existing = new RegExp(escapeRegex(MODULEPRELOAD_BEGIN) + '[\\s\\S]*?' + escapeRegex(MODULEPRELOAD_END));
    if (existing.test(html)) return html.replace(existing, () => block);
    const anchor = new RegExp(`^([ \\t]*)<link rel="modulepreload" href="/${escapeRegex(entry.min)}[^"]*">\\n`, 'm');
    if (!anchor.test(html)) throw new Error(`${relPath}: no modulepreload for /${entry.min} to anchor chunk preloads`);
    return html.replace(anchor, (line, indent) => `${line}${indent}${block}\n`);
}

function loadManifest() {
    if (!fs.existsSync(MANIFEST_PATH)) {
        console.error(`✗ manifest missing: ${MANIFEST_PATH}\n  run: npm run build:assets`);
        process.exit(2);
    }
    const payload = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    return payload.files || {};
}

function escapeRegex(s) {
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

function buildPatternsFromManifest(manifest) {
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

function rewrite(html, patterns) {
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

// Load the minified critical CSS from disk so it can be inlined verbatim.
function loadCriticalCss(manifest) {
    const info = manifest[CRITICAL_SOURCE];
    if (!info) {
        throw new Error(`manifest missing entry for ${CRITICAL_SOURCE} — run build:assets:minify`);
    }
    const abs = resolveAsset(info.min);
    if (!fs.existsSync(abs)) {
        throw new Error(`critical CSS build missing at ${abs} — run build:assets:minify`);
    }
    return {
        css: fs.readFileSync(abs, 'utf8'),
        hash: info.hash,
        bytes: info.bytes
    };
}

function loadRouteCriticalCss(manifest, relPath, commonCritical) {
    const routeSource = ROUTE_CRITICAL_SOURCES[relPath];
    if (!routeSource) return commonCritical;

    const info = manifest[routeSource];
    if (!info) {
        throw new Error(`manifest missing entry for ${routeSource} — run build:assets:minify`);
    }
    const abs = resolveAsset(info.min);
    if (!fs.existsSync(abs)) {
        throw new Error(`route critical CSS build missing at ${abs} — run build:assets:minify`);
    }

    const routeCss = fs.readFileSync(abs, 'utf8');
    const css = `${commonCritical.css.trimEnd()}\n${routeCss.trimEnd()}`;
    return {
        css,
        hash: crypto.createHash('sha256').update(css).digest('hex').slice(0, 8),
        bytes: commonCritical.bytes + info.bytes
    };
}

// Replace the existing critical block (if any) or inject a new one right
// before the first <link rel="stylesheet"> inside <head>. Idempotent.
function injectCritical(html, critical) {
    const block =
        `${CRITICAL_BEGIN}\n` +
        `    <style id="f1s-critical" data-hash="${critical.hash}">${critical.css.trimEnd()}</style>\n` +
        `    ${CRITICAL_END}`;

    const existing = new RegExp(
        escapeRegex(CRITICAL_BEGIN) + '[\\s\\S]*?' + escapeRegex(CRITICAL_END),
        'g'
    );
    if (existing.test(html)) {
        const replaced = html.replace(existing, block);
        return { result: replaced, injected: false, replaced: true };
    }

    // Insert before first <link rel="stylesheet" ...> that points to a local
    // stylesheet (skips bootstrap CDN etc. by requiring no :// in href value,
    // but simplest: just anchor on the first local .min.css link — which
    // post-Phase-1 always exists on these pages).
    const anchor = /([ \t]*)<link rel="stylesheet" href="([^"]*\.min\.css)/;
    const m = html.match(anchor);
    if (!m) {
        return { result: html, injected: false, replaced: false };
    }
    const indent = m[1] || '    ';
    const insertion = `${indent}${block}\n`;
    const result = html.slice(0, m.index) + insertion + html.slice(m.index);
    return { result, injected: true, replaced: false };
}

function stripCritical(html) {
    const existing = new RegExp(
        `^[ \\t]*${escapeRegex(CRITICAL_BEGIN)}[\\s\\S]*?^[ \\t]*${escapeRegex(CRITICAL_END)}[ \\t]*\\r?\\n?`,
        'gm'
    );
    return html.replace(existing, '').replace(/^<link rel="stylesheet"/gm, '    <link rel="stylesheet"');
}

// Convert a local stylesheet link to the async-preload pattern. External
// hrefs (bootstrap CDN, google fonts, font-awesome CDN) are left alone.
// Skips links that are already in preload form or in <noscript>.
//
// Before:  <link rel="stylesheet" href="/styles.min.css?v=abc123">
// After:   <link rel="preload" as="style" href="/styles.min.css?v=abc123"
//              onload="this.onload=null;this.rel='stylesheet'">
//          <noscript><link rel="stylesheet" href="/styles.min.css?v=abc123"></noscript>
// Swap Google Fonts markup for self-hosted equivalents:
//  1. Drop preconnect links to fonts.googleapis.com + fonts.gstatic.com.
//  2. Replace each <link href="https://fonts.googleapis.com/css2?..."> with
//     a <link rel="stylesheet" href="/styles/fonts.min.css?v=<hash>">
//     (which the later asyncify pass converts to rel=preload).
//  3. Emit a marker-bracketed block of <link rel="preload" as="font">
//     pointing at the primary weights for this page template.
//
// Idempotent: running twice produces the same output.
function swapFonts(html, relPath, fontsInfo, manifest) {
    const swaps = { preconnectDropped: 0, googleLinksSwapped: 0, preloadsInjected: 0 };

    // 1. Drop preconnect to Google Fonts domains.
    html = html.replace(
        /^[ \t]*<link\s+rel="preconnect"\s+href="https:\/\/fonts\.(googleapis|gstatic)\.com"[^>]*>\n/gm,
        () => { swaps.preconnectDropped++; return ''; }
    );

    // 2. Replace Google Fonts <link>s (all three forms: plain stylesheet,
    //    rel=preload async form, and <noscript> fallback) with a single
    //    local fonts.min.css link. Dedupe: first occurrence becomes the
    //    local link, later ones are dropped.
    let emitted = false;
    const fontsLocalHref = `/${fontsInfo.min}?v=${fontsInfo.hash}`;

    const googleFontsLineRe = new RegExp(
        [
            // a) <link rel="stylesheet" href="https://fonts.googleapis.com/...">
            //    or the href-first variant.
            `^([ \\t]*)<link\\s+(?:href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+"\\s+rel="stylesheet"|rel="stylesheet"\\s+href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+")>\\n`,
            // b) <link rel="preload" href="https://fonts.googleapis.com/..." as="style" onload="...">
            `^([ \\t]*)<link\\s+rel="preload"\\s+href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+"\\s+as="style"[^>]*>\\n`,
            // c) <noscript><link href="https://fonts.googleapis.com/..." rel="stylesheet"></noscript>
            `^([ \\t]*)<noscript><link[^>]*https:\\/\\/fonts\\.googleapis\\.com\\/[^>]*><\\/noscript>\\n`
        ].join('|'),
        'gm'
    );

    html = html.replace(googleFontsLineRe, (_m, i1, i2, i3) => {
        swaps.googleLinksSwapped++;
        const indent = i1 || i2 || i3 || '    ';
        if (emitted) return '';
        emitted = true;
        return `${indent}<link rel="stylesheet" href="${fontsLocalHref}">\n`;
    });

    // 3. Inject/refresh preload block for primary font weights.
    const preloadList = FONT_PRELOADS[relPath] || [];
    if (preloadList.length) {
        const lines = [FONTS_BEGIN];
        for (const rel of preloadList) {
            const abs = resolveRepoFile(rel);
            if (!fs.existsSync(abs)) continue;
            const hash = sha256Short(rel);
            lines.push(`    <link rel="preload" as="font" type="font/woff2" href="/${rel}?v=${hash}" crossorigin>`);
        }
        lines.push(`    ${FONTS_END}`);
        const block = lines.join('\n');

        const existing = new RegExp(
            escapeRegex(FONTS_BEGIN) + '[\\s\\S]*?' + escapeRegex(FONTS_END),
            'g'
        );
        if (existing.test(html)) {
            html = html.replace(existing, block);
            swaps.preloadsInjected = preloadList.length;
        } else {
            // Insert right before the critical-CSS block (or before first
            // local .min.css link as fallback). Anchor to the leading-
            // whitespace + begin-marker so we can reuse its indent.
            const anchor = new RegExp(`^([ \\t]*)${escapeRegex(CRITICAL_BEGIN)}`, 'm');
            const mAnchor = html.match(anchor);
            if (mAnchor) {
                const indent = mAnchor[1] || '    ';
                html = html.replace(
                    anchor,
                    `${indent}${block}\n${indent}${CRITICAL_BEGIN}`
                );
            } else {
                const fallback = /([ \t]*)<link rel="stylesheet" href="[^"]*\.min\.css/;
                const m = html.match(fallback);
                if (m) {
                    const indent = m[1] || '    ';
                    html = html.slice(0, m.index) + `${indent}${block}\n` + html.slice(m.index);
                }
            }
            swaps.preloadsInjected = preloadList.length;
        }
    } else {
        const existing = new RegExp(
            '\\n?[ \\t]*' + escapeRegex(FONTS_BEGIN) + '[\\s\\S]*?' + escapeRegex(FONTS_END) + '\\n?',
            'g'
        );
        html = html.replace(existing, '\n');
        html = html.replace(/(<link rel="preload" as="font" type="font\/woff2" href="\/)(assets\/fonts\/[^"?]+\.woff2)(?:\?v=[a-f0-9]+)?(?=")/g,
            (match, prefix, rel) => fs.existsSync(resolveRepoFile(rel)) ? `${prefix}${rel}?v=${sha256Short(rel)}` : match);
    }

    return { result: html, swaps };
}

function bootstrapPreloadBlock(indent, href) {
    return `${indent}<link rel="stylesheet" href="${href}">\n`;
}

function swapBootstrapCdn(html, bootstrapInfo) {
    const swaps = { cssSwapped: 0, cssDropped: 0, jsDropped: 0, preconnectDropped: 0 };
    const localHref = `/${bootstrapInfo.min}?v=${bootstrapInfo.hash}`;
    let emitted = html.includes(localHref);

    const cssLineRe = new RegExp(
        [
            // Plain or preload CDN stylesheet line.
            `^([ \\t]*)<link\\s+[^>]*cdn\\.jsdelivr\\.net\\/npm\\/bootstrap@[^"]+\\/dist\\/css\\/bootstrap\\.min\\.css[^>]*>\\n?`,
            // Noscript fallback line for the same CDN stylesheet.
            `^([ \\t]*)<noscript><link[^>]*cdn\\.jsdelivr\\.net\\/npm\\/bootstrap@[^"]+\\/dist\\/css\\/bootstrap\\.min\\.css[^>]*><\\/noscript>\\n?`
        ].join('|'),
        'gm'
    );

    html = html.replace(cssLineRe, (_m, i1, i2) => {
        const indent = i1 || i2 || '    ';
        if (emitted) {
            swaps.cssDropped++;
            return '';
        }
        emitted = true;
        swaps.cssSwapped++;
        return bootstrapPreloadBlock(indent, localHref);
    });

    html = html.replace(
        /^[ \t]*<script\s+[^>]*cdn\.jsdelivr\.net\/npm\/bootstrap@[^"]+\/dist\/js\/bootstrap(?:\.bundle)?\.min\.js[^>]*><\/script>\n?/gm,
        () => {
            swaps.jsDropped++;
            return '';
        }
    );

    const hasJsdelivrResource = html
        .split('\n')
        .some(line => (
            line.includes('cdn.jsdelivr.net/')
            && !/<link\s+[^>]*rel="preconnect"[^>]*href="https:\/\/cdn\.jsdelivr\.net"[^>]*>/i.test(line)
        ));
    if (!hasJsdelivrResource) {
        html = html.replace(
            /^[ \t]*<link\s+[^>]*rel="preconnect"[^>]*href="https:\/\/cdn\.jsdelivr\.net"[^>]*>\n?/gm,
            () => {
                swaps.preconnectDropped++;
                return '';
            }
        );
    }

    return { result: html, swaps };
}

function listArticleHtml() {
    if (articleScope !== null) return articleScope;
    const rendered = renderedPath(REPO_ROOT, ARTICLE_HTML_ROOT);
    const roots = [rendered];
    if (!fs.existsSync(renderedPath(REPO_ROOT, BLOG_INDEX_REL))) roots.push(repoSourcePath(REPO_ROOT, ARTICLE_HTML_ROOT));
    const out = new Set();
    for (const root of roots) {
        if (!fs.existsSync(root)) continue;
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
            if (entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'article.html'))) {
                out.add(`${ARTICLE_HTML_ROOT}/${entry.name}/article.html`);
            }
        }
    }
    return [...out].sort();
}

function stampArticleBootstrap(bootstrapInfo, dry) {
    const totals = { files: 0, cssSwapped: 0, cssDropped: 0, jsDropped: 0, preconnectDropped: 0 };
    for (const rel of listArticleHtml()) {
        const abs = resolveRepoFile(rel);
        const original = fs.readFileSync(abs, 'utf8');
        const { result, swaps } = swapBootstrapCdn(original, bootstrapInfo);
        if (result === original) continue;

        totals.files++;
        totals.cssSwapped += swaps.cssSwapped;
        totals.cssDropped += swaps.cssDropped;
        totals.jsDropped += swaps.jsDropped;
        totals.preconnectDropped += swaps.preconnectDropped;
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }

    return totals;
}

// Every build restamps article runtime refs to the current hashes; only files whose hashes
// changed are rewritten. Skipping this left articles on stale ?v= after a shared asset changed.
function stampArticleRuntimeScripts(patterns, dry) {
    const articlePatterns = patterns.filter(pattern => ARTICLE_RUNTIME_SOURCES.has(pattern.source));
    const totals = { files: 0, hits: 0 };
    if (!articlePatterns.length) return totals;

    for (const rel of listArticleHtml()) {
        const abs = resolveRepoFile(rel);
        const original = fs.readFileSync(abs, 'utf8');
        const { result, hits } = rewrite(original, articlePatterns);
        if (result === original) continue;

        totals.files++;
        totals.hits += hits.length;
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }

    return totals;
}

function dropInlineThemeBoot(html) {
    return String(html || '').replace(
        /^[ \t]*(?:<!-- Theme FOUC prevention -->\s*)?<script>\s*\(function\s*\(\)\s*\{[\s\S]*?sessionStorage\.getItem\(['"]f1stories-theme['"]\)[\s\S]*?\}\)\(\);\s*<\/script>\s*/gm,
        ''
    );
}

function ensureThemeInitScript(html, themeInfo, relPath = '') {
    if (!themeInfo || !themeInfo.min || !themeInfo.hash) return html;
    if (REDIRECT_STUBS.has(relPath)) return html;
    if (/\/scripts\/theme-init(?:\.min)?\.js(?:\?v=[a-f0-9]+)?/i.test(html)) return html;

    const themeSrc = `/${themeInfo.min}?v=${themeInfo.hash}`;
    return String(html || '').replace(
        /(<script\s+(?:defer\s+)?src=["']\/scripts\/perf\/error-beacon(?:\.min)?\.js(?:\?v=[a-f0-9]+)?["']><\/script>)/i,
        `$1\n    <script src="${themeSrc}"></script>`
    );
}

// The CSP <meta> makes Chromium hold preload-scanner fetches until the parser passes it, so a
// parser-blocking script at the top of <head> delayed every stylesheet, font and preload by its own
// round trip. error-beacon only reports through gtag (deferred) and ignores resource errors, so it
// runs first in the defer queue; theme-init stays blocking but moves to the end of <head>, still
// before <body> exists, so the theme is set before first paint.
const THEME_INIT_TAG = /\n?[ \t]*<script src="\/scripts\/theme-init(?:\.min)?\.js(?:\?v=[a-f0-9]+)?"><\/script>/;

function placeHeadScripts(html, relPath = '') {
    if (REDIRECT_STUBS.has(relPath)) return html;
    let result = String(html || '').replace(
        /<script src=(["']\/scripts\/perf\/error-beacon(?:\.min)?\.js(?:\?v=[a-f0-9]+)?["'])><\/script>/i,
        '<script defer src=$1></script>'
    );
    const theme = result.match(THEME_INIT_TAG);
    if (!theme || !/<\/head>/i.test(result)) return result;
    result = result.replace(theme[0], '');
    return result.replace(/\n?[ \t]*<\/head>/i, `\n    ${theme[0].trim()}\n</head>`);
}

function stampArticleThemeInit(themeInfo, dry) {
    const totals = { files: 0 };
    for (const rel of listArticleHtml()) {
        const abs = resolveRepoFile(rel);
        const original = fs.readFileSync(abs, 'utf8');
        let result = dropInlineThemeBoot(original);
        result = placeHeadScripts(ensureThemeInitScript(result, themeInfo));
        if (result === original) continue;

        totals.files++;
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }
    return totals;
}

function stampArticleGtmDnsPrefetch(dry) {
    const totals = { files: 0, dropped: 0 };
    for (const rel of listArticleHtml()) {
        const abs = resolveRepoFile(rel);
        const original = fs.readFileSync(abs, 'utf8');
        const { result, dropped } = dropGtmDnsPrefetch(original);
        if (result === original) continue;

        totals.files++;
        totals.dropped += dropped;
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }

    return totals;
}

// article-embeds.js (BetCast/standings/telemetry adapters, ~12 KB min) is shipped only to articles that carry a
// managed embed; the markers mirror MANAGED_EMBED_SELECTOR in article-script.js. It precedes article-script so
// both deferred scripts run, in order, before DOMContentLoaded.
const MANAGED_EMBED_MARKUP = /<iframe\b[^>]*\bsrc=["'][^"']*(?:\/standings\/|\/telemetry\/|f1-telemetry-dashboard|BetCastVisualisation|\/betcast\/)|data-f1s-betcast-widget|class=["'][^"']*\bf1-telemetry-figure\b/i;

function ensureArticleEmbedsScript(html, embedsInfo) {
    if (!embedsInfo || !embedsInfo.min || !embedsInfo.hash) return html;
    if (!MANAGED_EMBED_MARKUP.test(html)) return html;
    if (/\/blog-module\/blog\/article-embeds(?:\.min)?\.js(?:\?v=[a-f0-9]+)?/i.test(html)) return html;
    return String(html || '').replace(
        /([ \t]*<script\s+defer\s+src=["']\/blog-module\/blog\/article-script(?:\.min)?\.js(?:\?v=[a-f0-9]+)?["']><\/script>)/i,
        `<script defer src="/${embedsInfo.min}?v=${embedsInfo.hash}"></script>\n$1`
    );
}

// The site no longer has a service worker. Articles swap the old registration script
// for the one that removes returning visitors' workers; it goes last so it never
// delays the article's own deferred scripts.
function ensureSwCleanupScript(html, swInfo) {
    if (!swInfo || !swInfo.min || !swInfo.hash) return html;
    const source = String(html || '').replace(/\n<script\s+defer\s+src=["']\/scripts\/sw-register(?:\.min)?\.js(?:\?v=[a-f0-9]+)?["']><\/script>/gi, '');
    if (/\/scripts\/sw-cleanup(?:\.min)?\.js(?:\?v=[a-f0-9]+)?/i.test(source)) return source;
    return source.replace(
        /(<script\s+defer\s+src=["']\/blog-module\/blog-fixes(?:\.min)?\.js(?:\?v=[a-f0-9]+)?["']><\/script>)/i,
        `$1\n<script defer src="/${swInfo.min}?v=${swInfo.hash}"></script>`
    );
}

// Keep the consent summary in committed article pages in sync with the
// shared banner. Source-less articles are not rendered from the template on
// every build, so their static copy needs the same small migration as their
// runtime asset references.
function normalizeArticleConsentCopy(html) {
    const canonical = '<p>Η επιλογή σου αποθηκεύεται τοπικά. Το Google Analytics ενεργοποιείται μόνο με αποδοχή. Δεν χρησιμοποιούμε δικά μας cookies διαφήμισης. <a href="/privacy/privacy.html">Πολιτική Απορρήτου</a></p>';
    return String(html || '').replace(
        /(<div id=["']cookie-consent["'][\s\S]*?<div class=["']cookie-content["'][^>]*>\s*)<p>[\s\S]*?<\/p>/i,
        `$1${canonical}`
    );
}

// Public navigation is Greek. Keep the theme control in the same language in
// the static HTML as well, rather than relying on a client-side translation
// after a crawler or a slow connection has already seen the old labels.
function normalizeThemeToggleCopy(html) {
    return String(html || '')
        .replace(/(<span\b[^>]*\bclass=(["'])[^"']*\btheme-toggle-label-dark\b[^"']*\2[^>]*>)[\s\S]*?(<\/span>)/gi, '$1Φωτεινό θέμα$3')
        .replace(/(<span\b[^>]*\bclass=(["'])[^"']*\btheme-toggle-label-light\b[^"']*\2[^>]*>)[\s\S]*?(<\/span>)/gi, '$1Σκούρο θέμα$3');
}

function ensureArticleCookieSettings(html) {
    const source = String(html || '');
    if (/data-cookie-settings/i.test(source)) return source;
    return source.replace(
        /(<div class=["']footer-links\s+mt-3["'][\s\S]*?<a\s+href=["']\/privacy\/terms\.html["'][^>]*>[\s\S]*?<\/a>)(\s*<\/div>)/i,
        '$1\n                    <span class="footer-separator">|</span>\n                    <button type="button" class="footer-link footer-link-button" data-cookie-settings>Ρυθμίσεις cookies</button>$2'
    );
}

function stripInlineHtml(value) {
    return String(value || '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractArticleMiniBarText(html, pattern, fallback = '') {
    const match = String(html || '').match(pattern);
    return stripInlineHtml(match ? match[1] : fallback);
}

function ensureArticleMiniBar(html) {
    // The hidden bar is inert so its share button can't take focus (aria-hidden-focus).
    const source = String(html || '').replace('id="article-mini-bar" aria-hidden="true">', 'id="article-mini-bar" aria-hidden="true" inert>');
    if (/class=["']article-mini-bar["']/.test(source)) return source;

    const title = extractArticleMiniBarText(source, /<h1\s+class=["']article-title["'][^>]*>([\s\S]*?)<\/h1>/i);
    if (!title) return source;

    const category = extractArticleMiniBarText(
        source,
        /<span\s+class=["']article-category-pill["'][^>]*>([\s\S]*?)<\/span>/i,
        'Blog'
    ) || 'Blog';

    const miniBar =
        '<div class="article-mini-bar" id="article-mini-bar" aria-hidden="true" inert>\n' +
        '    <div class="article-mini-bar__text">\n' +
        `        <span class="article-mini-bar__category">${category}</span>\n` +
        `        <span class="article-mini-bar__title">${title}</span>\n` +
        '    </div>\n' +
        '    <button class="article-mini-bar__share" id="article-mini-share" type="button" aria-label="Κοινοποίηση άρθρου">\n' +
        '        <svg class="icon" aria-hidden="true"><use href="#fa-share-nodes"/></svg>\n' +
        '    </button>\n' +
        '</div>';

    return source.replace(/<\/header>\s*/i, `</header>\n\n${miniBar}\n\n`);
}

function dropLegacyCsvTableScripts(html) {
    return String(html || '').replace(
        /\s*<script\b[^>]*>([\s\S]*?)<\/script>/gi,
        (match, body) => {
            const script = String(body || '');
            if (
                script.includes('view-toggle-btn[data-table=') &&
                script.includes('table-scroll-indicator') &&
                script.includes('DOMContentLoaded')
            ) {
                return '';
            }
            return match;
        }
    );
}

// The hero preload must request the file the hero <picture> renders: its AVIF
// source when it has one (matches article-render.js). Idempotent: an aligned
// preload carries type="image/avif" and no longer matches.
function alignArticleHeroPreload(html) {
    const avif = html.match(/<picture>\s*<source type="image\/avif" srcset="([^"]+)"(?: sizes="([^"]+)")?>(?=\s*<img\b[^>]*\bclass="article-header-img")/);
    if (!avif) return html;
    const candidates = avif[1].split(',').map(candidate => candidate.trim().split(/\s+/));
    const href = (candidates.find(([, width]) => width === '1600w') || candidates[candidates.length - 1])[0];
    const responsive = avif[2] ? ` imagesrcset="${avif[1]}" imagesizes="${avif[2]}"` : '';
    return html.replace(
        /<link rel="preload" as="image" href="[^"]*"(?: imagesrcset="[^"]*" imagesizes="[^"]*")? fetchpriority="high">/,
        `<link rel="preload" as="image" type="image/avif" href="${href}"${responsive} fetchpriority="high">`
    );
}

// Width/height from a WebP header (lossy VP8, lossless VP8L, extended VP8X).
function webpSize(file) {
    const b = fs.readFileSync(file);
    const chunk = b.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
}

// Gallery thumbnails use the dedicated N-thumb.webp once generate-image-variants made it
// (matches media.js buildImageCarousel). Re-derived every run, so regenerated thumbs keep
// correct width/height.
function useGalleryThumbs(html, relPath) {
    const dir = path.posix.dirname(relPath);
    return html.replace(/(class="gallery-thumb[^"]*"[^>]*>\s*<img src=")(\d+)(?:-sm|-thumb)?\.webp"([^>]*>)/g, (match, head, num, tail) => {
        const thumb = resolveRepoFile(`${dir}/${num}-thumb.webp`);
        const size = fs.existsSync(thumb) && webpSize(thumb);
        if (!size) return match;
        const attrs = tail.replace(/\swidth="\d+"/, ` width="${size.width}"`).replace(/\sheight="\d+"/, ` height="${size.height}"`);
        return `${head}${num}-thumb.webp"${attrs}`;
    });
}

// Sponsor logos and the home video facade ship a -1x sibling for 1x screens; the existing
// file stays the 2x (and default) candidate. The srcset is derived from src on every run,
// so a hand-edited src (a new episode, a renamed sponsor) never keeps a stale srcset.
function addDensitySrcset(html) {
    return html.replace(/<img src="(\/images\/(?:sponsors\/normalized|youtube)\/[^"/]+)\.webp"(?: srcset="[^"]*")?/g, (match, base) => {
        const tag = `<img src="${base}.webp"`;
        return fs.existsSync(resolveRepoFile(`${base.slice(1)}-1x.webp`)) ? `${tag} srcset="${base}-1x.webp 1x, ${base}.webp 2x"` : tag;
    });
}

// Articles take the archive rules they use from article-styles.css (§ 0), not blog-styles.
function dropArticleBlogStyles(html) {
    return html.replace(/^[ \t]*<link rel="stylesheet" href="\/blog-module\/blog-styles\.min\.css\?v=[a-f0-9]+">\n/m, '');
}

// Embedded iframes load natively lazily (matches embed-render.js).
function ensureLazyIframes(html) {
    return html.replace(/<iframe\b[^>]*>/g, tag => (
        /\sloading=/.test(tag) ? tag : tag.replace(/(\s+)([^\s>]+)>$/, '$1$2$1loading="lazy">')
    ));
}

function normalizeArticleRuntimeMarkup(html, relPath, swInfo, embedsInfo) {
    let result = removeRetiredComments(html);
    result = asyncifyStylesheets(result, relPath).result;
    result = dropLegacyCsvTableScripts(result);
    result = result.replace(
        /\s+onerror="this\.src='\/blog-module\/images\/default-blog\.jpg';this\.onerror=null;"/g,
        ' data-fallback-src="/blog-module/images/default-blog.jpg"'
    );
    result = result.replace(
        /\s+onerror="this\.style\.display='none';document\.getElementById\('author-initial'\)\.style\.display='flex';"/g,
        ' data-show-on-error="author-initial"'
    );
    result = result.replace(
        /<script>document\.write\(new Date\(\)\.getFullYear\(\)\)<\/script>/g,
        '<span data-current-year>2026</span>'
    );
    result = ensureArticleMiniBar(result);
    result = ensureArticleEmbedsScript(result, embedsInfo);
    result = ensureSwCleanupScript(result, swInfo);
    result = normalizeArticleConsentCopy(result);
    result = ensureArticleCookieSettings(result);
    result = normalizeThemeToggleCopy(result);
    result = alignArticleHeroPreload(result);
    result = dropArticleBlogStyles(result);
    result = replaceYouTubeIframes(result);
    result = ensureLazyIframes(result);
    result = useGalleryThumbs(result, relPath);
    result = addDensitySrcset(result);
    return result;
}

function stampArticleRuntimeMarkup(dry, manifest, sprite) {
    const assetHref = source => {
        const entry = manifest[source];
        if (!entry) throw new Error(`Editorial asset missing: ${source}`);
        return `/${entry.min}?v=${entry.hash}`;
    };
    const editorialAssets = {
        fonts: assetHref('styles/home-fonts.css'),
        shared: assetHref('styles/editorial.css'),
        article: assetHref('blog-module/blog/article-editorial.css')
    };
    const totals = { files: 0 };
    for (const rel of listArticleHtml()) {
        const abs = resolveRepoFile(rel);
        const original = fs.readFileSync(abs, 'utf8');
        let result = normalizeArticleRuntimeMarkup(original, rel, manifest['scripts/sw-cleanup.js'], manifest['blog-module/blog/article-embeds.js']);
        // Refresh the marker block on every stamp. applyArticleEditorial is
        // byte-stable when hashes are current and updates archived pages when
        // any shared editorial stylesheet changes.
        result = applyArticleEditorial(result, editorialAssets);
        result = swapFonts(result, 'blog-module/blog/template.html', manifest['styles/home-fonts.css'], manifest).result;
        // The editorial block lands before </head>; theme-init must stay after it.
        result = placeHeadScripts(result);
        // Subset last: the editorial migration removes icon uses (the fa-tag category span),
        // and an earlier subset kept their symbols until a second build.
        if (result.includes(SPRITE_BEGIN)) result = injectSprite(result, sprite).result;
        result = subsetSprite(result, rel);
        if (result === original) continue;

        totals.files++;
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }
    return totals;
}

// Small sha256-short for font files (content hash based on path, since
// fonts are woff2 binaries and we don't re-read them on every stamp).
export function sha256Short(input) {
    const abs = resolveRepoFile(input);
    const buf = fs.existsSync(abs) ? fs.readFileSync(abs) : Buffer.from(input);
    return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

// Drop the Font Awesome CDN references. Phase 3b replaces them with an
// inlined SVG sprite, so every cdnjs FA <link> — plain stylesheet, media-
// swap async form, and the <noscript> fallback — becomes dead weight.
// Also drops the sibling `<link rel="dns-prefetch" href="https://cdnjs…">`
// since cdnjs is only used for FA on this site.
function dropFontAwesomeCdn(html) {
    let dropped = 0;
    const before = html;

    // Match any <link …cdnjs.cloudflare.com…font-awesome…> whole line
    // (plain stylesheet, async with media=print onload=…, or standalone).
    html = html.replace(
        /^[ \t]*<link\s+[^>]*cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/[^>]*>\n/gm,
        () => { dropped++; return ''; }
    );
    // Match the <noscript> fallback form as a whole line.
    html = html.replace(
        /^[ \t]*<noscript><link[^>]*cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/[^>]*><\/noscript>\n/gm,
        () => { dropped++; return ''; }
    );
    // Drop the dns-prefetch line for cdnjs (cdnjs is only used for FA here).
    html = html.replace(
        /^[ \t]*<link\s+rel="dns-prefetch"\s+href="https:\/\/cdnjs\.cloudflare\.com"[^>]*>\n/gm,
        () => { dropped++; return ''; }
    );

    return { result: html, dropped, changed: html !== before };
}

function dropGtmDnsPrefetch(html) {
    let dropped = 0;
    const before = html;
    html = html.replace(
        /^[ \t]*<link\s+rel="dns-prefetch"\s+href="https:\/\/www\.googletagmanager\.com"[^>]*>\n/gm,
        () => { dropped++; return ''; }
    );
    return { result: html, dropped, changed: html !== before };
}

// Inline the SVG sprite inside <body> so every `<svg><use href="#fa-*"/>`
// resolves without a network hop. Idempotent via marker-bracketed block;
// the stored `data-hash` lets browsers (and us) see when the sprite churned.
function injectSprite(html, spriteInfo) {
    const block =
        `${SPRITE_BEGIN}\n` +
        `<div hidden data-hash="${spriteInfo.hash}">${spriteInfo.svg}</div>\n` +
        `${SPRITE_END}`;

    const existing = new RegExp(
        escapeRegex(SPRITE_BEGIN) + '[\\s\\S]*?' + escapeRegex(SPRITE_END),
        'g'
    );
    if (existing.test(html)) {
        const replaced = html.replace(existing, block);
        return { result: replaced, injected: false, replaced: true };
    }

    // Insert immediately after the opening <body …> tag.
    const anchor = /<body\b[^>]*>\n?/;
    const m = html.match(anchor);
    if (!m) return { result: html, injected: false, replaced: false };
    const insertAt = m.index + m[0].length;
    const result = html.slice(0, insertAt) + block + '\n' + html.slice(insertAt);
    return { result, injected: true, replaced: false };
}

// Keep only the symbols a page can use: ids its markup references plus every fa-* literal
// in the scripts it loads (ES imports followed, including lazy tab modules), since runtime
// code builds `<use href="#fa-…">` from literals. validate-public-artifact checks the markup.
const SPRITE_BLOCK_RE = /(<div hidden data-hash="[a-f0-9]+"><svg[^>]*>)([\s\S]*?)(<\/svg><\/div>)/;
const scriptIconCache = new Map();

function scriptIconIds(absPath, seen = new Set()) {
    if (seen.has(absPath) || !fs.existsSync(absPath)) return new Set();
    seen.add(absPath);
    if (!scriptIconCache.has(absPath)) {
        const source = fs.readFileSync(absPath, 'utf8');
        const imports = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.js)["']/g)]
            .map(m => path.resolve(path.dirname(absPath), m[1]));
        scriptIconCache.set(absPath, { ids: new Set(source.match(/fa-[a-z0-9-]+/g) || []), imports });
    }
    const { ids, imports } = scriptIconCache.get(absPath);
    const all = new Set(ids);
    imports.forEach(dep => scriptIconIds(dep, seen).forEach(id => all.add(id)));
    return all;
}

// Symbols come from the page's own block first (kept byte-for-byte), then from the current
// sprite, so an icon added to shared JS later still reaches previously subset pages.
let currentSpriteSymbols = null;
function spriteSymbols(svg) {
    return new Map([...svg.matchAll(/<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g)].map(m => [m[1], m[0]]));
}

function subsetSprite(html, relPath) {
    const block = html.match(SPRITE_BLOCK_RE);
    if (!block) return html;
    if (!currentSpriteSymbols) currentSpriteSymbols = spriteSymbols(loadSprite().svg);
    const markup = html.replace(block[0], '');
    const needed = new Set([...markup.matchAll(/href="#([^"]+)"/g)].map(m => m[1]));
    for (const m of markup.matchAll(/<script\b[^>]*\bsrc="([^"?#]+)/g)) {
        if (/^(?:https?:)?\/\//.test(m[1])) continue;
        const scriptRel = m[1].startsWith('/')
            ? m[1].slice(1)
            : path.posix.normalize(path.posix.join(path.posix.dirname(relPath), m[1]));
        scriptIconIds(resolveAsset(scriptRel)).forEach(id => needed.add(id));
    }
    const pool = new Map([...currentSpriteSymbols, ...spriteSymbols(block[2])]);
    const kept = [...pool].filter(([id]) => needed.has(id)).map(([, symbol]) => symbol).join('');
    return html.replace(block[0], () => block[1] + kept + block[3]);
}

// Load the sprite once per stamp run. Stripped of the leading <?xml?> + the
// outer comment so the inlined form reads as ordinary markup inside <body>.
function loadSprite() {
    const abs = resolveAsset(SPRITE_SOURCE);
    if (!fs.existsSync(abs)) {
        throw new Error(`sprite missing at ${abs} — run: npm run build:icons`);
    }
    const raw = fs.readFileSync(abs, 'utf8');
    const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 8);
    // Trim the XML prolog + generator comment for cleaner HTML output;
    // browsers don't need xmlns on a child <svg> inside <body>.
    const svg = raw
        .replace(/^<\?xml[^?]*\?>\s*/, '')
        .replace(/^<!--[\s\S]*?-->\s*/, '')
        .trim();
    return { svg, hash };
}

function asyncifyStylesheets(html, relPath) {
    const conversions = [];

    html = html.replace(
        /^([ \t]*)<link rel="preload" as="style" href="([^"]*\.min\.css\?v=[a-f0-9]+)" onload="this\.onload=null;this\.rel='stylesheet'">(?:\n\1<noscript><link rel="stylesheet" href="\2"><\/noscript>)?/gm,
        function (_, indent, href) {
            conversions.push(href);
            return `${indent}<link rel="stylesheet" href="${href}">`;
        }
    );

    // Match <link rel="stylesheet" ...> where href points to a .min.css (local
    // post-stamp form). href may appear before or after rel. The attribute
    // order in stamped files is `rel="stylesheet" href="..."` so that's what
    // we optimize for. Exclude lines inside <noscript> via a lookbehind-free
    // check: require the match to start at an indent, not immediately after
    // <noscript>.
    const re = /^([ \t]*)<link rel="stylesheet" href="([^"]*\.min\.css\?v=[a-f0-9]+)">/gm;

    const result = html.replace(re, (match, indent, href, offset) => {
        // Skip if the match is inside a <noscript>…</noscript> block. We look
        // for the nearest <noscript> tag before `offset` without a closing
        // </noscript> between it and the match.
        const before = html.slice(0, offset);
        const lastOpen = before.lastIndexOf('<noscript');
        const lastClose = before.lastIndexOf('</noscript>');
        if (lastOpen > lastClose) return match;

        return match;
    });

    return { result, conversions };
}

function main() {
    articleScope = resolveArticleScope(process.argv.slice(2), REPO_ROOT);
    const articlesOnly = process.argv.includes('--articles-only');
    // A fresh checkout has no manifest before build:assets, which then stamps every article itself.
    if (articlesOnly && !fs.existsSync(MANIFEST_PATH)) {
        console.log('· article stamping skipped: no asset manifest yet (build:assets creates it and stamps every article)');
        return;
    }
    const manifest = loadManifest();
    const patterns = buildPatternsFromManifest(manifest);
    const critical = articlesOnly ? null : loadCriticalCss(manifest);
    const fontsInfo = manifest[FONTS_SOURCE];
    if (!fontsInfo) {
        throw new Error(`manifest missing entry for ${FONTS_SOURCE} — run build:fonts then build:assets:minify`);
    }
    const bootstrapInfo = manifest[BOOTSTRAP_SOURCE];
    if (!bootstrapInfo) {
        throw new Error(`manifest missing entry for ${BOOTSTRAP_SOURCE} — run build:bootstrap then build:assets:minify`);
    }
    const themeInfo = manifest['scripts/theme-init.js'];
    if (!themeInfo) {
        throw new Error('manifest missing entry for scripts/theme-init.js — run build:assets:minify');
    }
    const sprite = loadSprite();
    const dry = process.argv.includes('--dry');
    let totalHits = 0;
    let totalCriticalOps = 0;
    let totalAsyncified = 0;
    let totalFontSwaps = 0;
    let totalPreconnectDrops = 0;
    let totalSpriteOps = 0;
    let totalFaCdnDrops = 0;
    let totalBootstrapCssSwaps = 0;
    let totalBootstrapCssDrops = 0;
    let totalBootstrapJsDrops = 0;
    let totalBootstrapPreconnectDrops = 0;
    let totalArticleRuntimeHits = 0;
    let totalGtmDnsDrops = 0;

    for (const rel of articlesOnly ? [] : TARGET_HTML) {
        const fromSource = REDIRECT_STUBS.has(rel);
        const abs = fromSource ? repoSourcePath(REPO_ROOT, rel) : resolveRepoFile(rel);
        if (!fs.existsSync(abs)) {
            if (fromSource && !dry) fs.rmSync(renderedPath(REPO_ROOT, rel), { force: true });
            console.warn(`skip (missing): ${rel}`);
            continue;
        }
        const original = fs.readFileSync(abs, 'utf8');

        // 1) stamp local asset refs with content-hash query strings
        let { result, hits } = rewrite(original, patterns);
        if (Object.hasOwn(PAGE_CSP_PROFILES, rel)) result = injectSecurityMeta(result, rel);
        result = addDensitySrcset(result);
        result = placeHeadScripts(ensureThemeInitScript(dropInlineThemeBoot(result), themeInfo, rel), rel);
        result = normalizeThemeToggleCopy(result);
        result = stampModulePreloads(result, rel, manifest);
        result = stampStandingsSnapshotText(result, rel);

        // 1b) swap Bootstrap CDN CSS → local slim build and drop the unused
        //     Bootstrap JS bundle.
        const bootstrapSwap = swapBootstrapCdn(result, bootstrapInfo);
        result = bootstrapSwap.result;
        totalBootstrapCssSwaps += bootstrapSwap.swaps.cssSwapped;
        totalBootstrapCssDrops += bootstrapSwap.swaps.cssDropped;
        totalBootstrapJsDrops += bootstrapSwap.swaps.jsDropped;
        totalBootstrapPreconnectDrops += bootstrapSwap.swaps.preconnectDropped;

        // 2) swap Google Fonts → self-hosted (only on pages that had them)
        const routeFontsSource = ROUTE_FONTS_SOURCES[rel] || FONTS_SOURCE;
        const routeFontsInfo = manifest[routeFontsSource];
        if (!routeFontsInfo) {
            throw new Error(`manifest missing entry for ${routeFontsSource} — run build:assets:minify`);
        }
        const fontSwap = swapFonts(result, rel, routeFontsInfo, manifest);
        result = fontSwap.result;
        totalFontSwaps += fontSwap.swaps.googleLinksSwapped;
        totalPreconnectDrops += fontSwap.swaps.preconnectDropped;

        // 2b) Phase 3b: drop FA CDN <link>s + inline sprite (only on pages
        //     that use icons; 404 has none).
        let faDropNote = '';
        let spriteNote = '';
        if (SPRITE_TARGETS.has(rel)) {
            const cdnDrop = dropFontAwesomeCdn(result);
            result = cdnDrop.result;
            totalFaCdnDrops += cdnDrop.dropped;
            if (cdnDrop.dropped) faDropNote = `${cdnDrop.dropped} FA CDN drop`;

            const inj = injectSprite(result, sprite);
            // The article template keeps every symbol; each rendered article is subset
            // from its final markup in stampArticleRuntimeMarkup.
            result = rel === 'blog-module/blog/template.html' ? inj.result : subsetSprite(inj.result, rel);
            if (inj.injected) { spriteNote = 'sprite injected'; totalSpriteOps++; }
            else if (inj.replaced) { spriteNote = 'sprite refreshed'; totalSpriteOps++; }
        }

        const gtmDnsDrop = dropGtmDnsPrefetch(result);
        result = gtmDnsDrop.result;
        totalGtmDnsDrops += gtmDnsDrop.dropped;

        // 3) inject/refresh legacy critical CSS, or remove it from editorial
        //    pages whose complete route stylesheets are render-blocking.
        let criticalNote = '';
        if (EDITORIAL_TARGETS.has(rel)) {
            const stripped = stripCritical(result);
            if (stripped !== result) criticalNote = 'removed';
            result = stripped;
        } else if (CRITICAL_TARGETS.has(rel)) {
            const routeCritical = loadRouteCriticalCss(manifest, rel, critical);
            const inj = injectCritical(result, routeCritical);
            result = inj.result;
            if (inj.injected) { criticalNote = 'injected'; totalCriticalOps++; }
            else if (inj.replaced) { criticalNote = 'refreshed'; totalCriticalOps++; }
            else criticalNote = 'skipped (no anchor)';
        }
        const out = asyncifyStylesheets(result, rel);
        result = out.result;
        const conversions = out.conversions;
        totalAsyncified += conversions.length;

        totalHits += hits.length;
        const changed = result !== original;
        if (!changed) {
            if (!dry && (fromSource || !fs.existsSync(renderedPath(REPO_ROOT, rel)))) writeRenderedHtml(rel, result);
            console.log(`· ${rel}  (no changes)`);
            continue;
        }
        const parts = [];
        if (hits.length) parts.push(`${hits.length} stamp(s)`);
        if (bootstrapSwap.swaps.cssSwapped) parts.push(`${bootstrapSwap.swaps.cssSwapped} Bootstrap swap`);
        if (bootstrapSwap.swaps.cssDropped) parts.push(`${bootstrapSwap.swaps.cssDropped} Bootstrap drop`);
        if (bootstrapSwap.swaps.jsDropped) parts.push(`${bootstrapSwap.swaps.jsDropped} Bootstrap JS drop`);
        if (bootstrapSwap.swaps.preconnectDropped) parts.push(`${bootstrapSwap.swaps.preconnectDropped} jsDelivr preconnect drop`);
        if (criticalNote && criticalNote !== 'skipped (no anchor)') parts.push(`critical ${criticalNote}`);
        if (conversions.length) parts.push(`${conversions.length} async-preload`);
        if (fontSwap.swaps.googleLinksSwapped) parts.push(`${fontSwap.swaps.googleLinksSwapped} font swap`);
        if (fontSwap.swaps.preconnectDropped) parts.push(`${fontSwap.swaps.preconnectDropped} preconnect drop`);
        if (fontSwap.swaps.preloadsInjected) parts.push(`${fontSwap.swaps.preloadsInjected} font preload`);
        if (faDropNote) parts.push(faDropNote);
        if (gtmDnsDrop.dropped) parts.push(`${gtmDnsDrop.dropped} GTM dns-prefetch drop`);
        if (spriteNote) parts.push(spriteNote);
        console.log(`\n${rel}  →  ${parts.join(', ') || 'updated'}`);
        for (const h of hits) {
            console.log(`    ${h.from}\n  → ${h.to}`);
        }
        for (const href of conversions) {
            console.log(`    async: ${href}`);
        }
        if (!dry) {
            writeRenderedHtml(rel, result);
        }
    }

    const articleBootstrap = stampArticleBootstrap(bootstrapInfo, dry);
    totalBootstrapCssSwaps += articleBootstrap.cssSwapped;
    totalBootstrapCssDrops += articleBootstrap.cssDropped;
    totalBootstrapJsDrops += articleBootstrap.jsDropped;
    totalBootstrapPreconnectDrops += articleBootstrap.preconnectDropped;
    if (articleBootstrap.files) {
        console.log(
            `\n${ARTICLE_HTML_ROOT}/**/article.html  →  ${articleBootstrap.files} file(s), ` +
            `${articleBootstrap.cssSwapped} Bootstrap swap(s), ` +
            `${articleBootstrap.cssDropped} Bootstrap drop(s), ` +
            `${articleBootstrap.jsDropped} Bootstrap JS drop(s), ` +
            `${articleBootstrap.preconnectDropped} jsDelivr preconnect drop(s)`
        );
    }

    const articleRuntime = stampArticleRuntimeScripts(patterns, dry);
    totalArticleRuntimeHits += articleRuntime.hits;
    if (articleRuntime.files) {
        console.log(
            `\n${ARTICLE_HTML_ROOT}/**/article.html  →  ${articleRuntime.files} file(s), ` +
            `${articleRuntime.hits} article runtime script stamp(s)`
        );
    }

    const articleThemeInit = stampArticleThemeInit(themeInfo, dry);
    if (articleThemeInit.files) {
        console.log(
            `\n${ARTICLE_HTML_ROOT}/**/article.html  →  ${articleThemeInit.files} file(s), theme boot externalized`
        );
    }

    const articleRuntimeMarkup = stampArticleRuntimeMarkup(dry, manifest, sprite);
    if (articleRuntimeMarkup.files) {
        console.log(
            `\n${ARTICLE_HTML_ROOT}/**/article.html  →  ${articleRuntimeMarkup.files} file(s), inline runtime markup migrated`
        );
    }

    const articleGtmDns = stampArticleGtmDnsPrefetch(dry);
    totalGtmDnsDrops += articleGtmDns.dropped;
    if (articleGtmDns.files) {
        console.log(
            `\n${ARTICLE_HTML_ROOT}/**/article.html  →  ${articleGtmDns.files} file(s), ` +
            `${articleGtmDns.dropped} GTM dns-prefetch drop(s)`
        );
    }

    if (dry) {
        console.log(
            `\n(dry-run) ${totalHits} rewrite(s), ${totalCriticalOps} critical op(s), ` +
            `${totalAsyncified} async-preload conversion(s), ${totalFontSwaps} font swap(s), ` +
            `${totalPreconnectDrops} preconnect drop(s), ${totalSpriteOps} sprite op(s), ` +
            `${totalFaCdnDrops} FA CDN drop(s), ${totalBootstrapCssSwaps} Bootstrap CSS swap(s), ` +
            `${totalBootstrapCssDrops} Bootstrap CSS drop(s), ${totalBootstrapJsDrops} Bootstrap JS drop(s), ` +
            `${totalBootstrapPreconnectDrops} jsDelivr preconnect drop(s), ` +
            `${totalGtmDnsDrops} GTM dns-prefetch drop(s), ` +
            `${totalArticleRuntimeHits} article runtime script stamp(s) planned.`
        );
    } else {
        console.log(
            `\n✓ stamped ${totalHits} reference(s), ${totalCriticalOps} critical block(s), ` +
            `${totalAsyncified} stylesheet(s) async-preloaded, ${totalFontSwaps} font swap(s), ` +
            `${totalPreconnectDrops} preconnect(s) dropped, ${totalSpriteOps} sprite op(s), ` +
            `${totalFaCdnDrops} FA CDN drop(s), ${totalBootstrapCssSwaps} Bootstrap CSS swap(s), ` +
            `${totalBootstrapCssDrops} Bootstrap CSS drop(s), ${totalBootstrapJsDrops} Bootstrap JS drop(s), ` +
            `${totalBootstrapPreconnectDrops} jsDelivr preconnect drop(s), ` +
            `${totalGtmDnsDrops} GTM dns-prefetch drop(s), ` +
            `${totalArticleRuntimeHits} article runtime script stamp(s) across ${TARGET_HTML.length} shell file(s).`
        );
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main();

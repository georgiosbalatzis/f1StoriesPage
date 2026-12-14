import fs from 'node:fs';
import path from 'node:path';

export const SITE_DIR = 'site';
export const CONTENT_ARTICLES_DIR = 'content/articles';
export const PUBLIC_BLOG_ENTRIES_DIR = 'blog-module/blog-entries';
export const GENERATED_ASSETS_DIR = '.build/assets';
export const GENERATED_RENDERED_DIR = '.build/rendered';
export const BLOG_SOURCE_CACHE_REL = '.build/blog-source-cache.json';
export const BLOG_INDEX_REL = 'blog-module/blog-index-data.json';
export const RACE_DESK_LINKS_REL = 'standings/core/race-desk-links.generated.js';
export const ASSET_MANIFEST_REL = `${GENERATED_ASSETS_DIR}/asset-manifest.json`;

const REPO_ROOT_PREFIXES = [
    'content/',
    'data/',
    'config/',
    'tools/',
    'docs/',
    'experiments/',
    'node_modules/',
    '.build/',
    'dist/',
    '.github/',
    'site/',
];
const REPO_ROOT_EXACT = new Set(['.gitignore', '.mailmap', 'README.md', 'package.json', 'package-lock.json']);

export function isPublicBlogEntryPath(relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    return clean === PUBLIC_BLOG_ENTRIES_DIR || clean.startsWith(`${PUBLIC_BLOG_ENTRIES_DIR}/`);
}

export function isSiteSourcePath(relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    if (!clean || REPO_ROOT_EXACT.has(clean) || isPublicBlogEntryPath(clean)) return false;
    return !REPO_ROOT_PREFIXES.some(prefix => clean === prefix.slice(0, -1) || clean.startsWith(prefix));
}

export function repoSourcePath(repoRoot, relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    if (isPublicBlogEntryPath(clean)) {
        const suffix = clean.slice(PUBLIC_BLOG_ENTRIES_DIR.length);
        const contentCandidate = path.join(repoRoot, `${CONTENT_ARTICLES_DIR}${suffix}`);
        const legacyCandidate = path.join(repoRoot, clean);
        if (fs.existsSync(contentCandidate)) return contentCandidate;
        const siteCandidate = path.join(repoRoot, SITE_DIR, clean);
        if (fs.existsSync(siteCandidate)) return siteCandidate;
        if (fs.existsSync(legacyCandidate)) return legacyCandidate;
        if (
            !fs.existsSync(path.join(repoRoot, CONTENT_ARTICLES_DIR)) &&
            fs.existsSync(path.join(repoRoot, PUBLIC_BLOG_ENTRIES_DIR))
        ) {
            return legacyCandidate;
        }
        return contentCandidate;
    }
    if (isSiteSourcePath(clean)) {
        const siteCandidate = path.join(repoRoot, SITE_DIR, clean);
        const rootCandidate = path.join(repoRoot, clean);
        if (fs.existsSync(siteCandidate)) return siteCandidate;
        if (fs.existsSync(rootCandidate)) return rootCandidate;
        if (!fs.existsSync(path.join(repoRoot, SITE_DIR))) return rootCandidate;
        return siteCandidate;
    }
    return path.join(repoRoot, clean);
}

export function generatedAssetPath(repoRoot, relPath) {
    return path.join(repoRoot, GENERATED_ASSETS_DIR, relPath);
}

export function renderedPath(repoRoot, relPath) {
    return path.join(repoRoot, GENERATED_RENDERED_DIR, relPath);
}

export function resolvePublicPath(repoRoot, relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    const generated = generatedAssetPath(repoRoot, clean);
    if (fs.existsSync(generated)) return generated;
    const rendered = renderedPath(repoRoot, clean);
    if (fs.existsSync(rendered)) return rendered;
    return repoSourcePath(repoRoot, clean);
}

export { resolvePublicPath as resolveAssetPath };

export function resolveBlogSourceCache(repoRoot) {
    const cache = path.join(repoRoot, BLOG_SOURCE_CACHE_REL);
    if (fs.existsSync(cache)) return cache;
    for (const legacy of ['content/blog-source-cache.json', 'blog-module/blog-source-cache.json']) {
        const candidate = path.join(repoRoot, legacy);
        if (fs.existsSync(candidate)) return candidate;
    }
    return cache;
}

// Production asset entry points shared by minification and icon discovery.
export const CSS_INPUTS = [
    'styles.css',
    'home.css',
    'theme-overrides.css',
    'styles/shared-nav.css',
    'styles/critical-common.css',
    'styles/critical-standings.css',
    'styles/fonts.css',
    'styles/home-fonts.css',
    'styles/editorial.css',
    'styles/authors.css',
    'styles/race-desk.css',
    'blog-module/blog/archive-editorial.css',
    'blog-module/blog/archive-front.css',
    'blog-module/blog/article-editorial.css',
    'standings/standings-editorial.css',
    'styles/vendor/bootstrap.slim.css',
    'blog-module/blog-styles.css',
    'blog-module/blog/article-styles.css',
    'standings/standings.css',
    'standings/standings-polish.css',
    // Stylesheets loaded on first tab activation.
    'standings/tabs/quali-gaps.css',
    'standings/tabs/lap1-gains.css',
    'standings/tabs/tyre-pace.css',
    'standings/tabs/dirty-air.css',
    'standings/tabs/track-dominance.css',
    'standings/tabs/pit-stops.css',
    'standings/tabs/debrief.css',
];

export const CSS_DEPENDENCIES = ['styles/layers.css'];

export const JS_INPUTS = [
    'scripts/theme-init.js',
    'scripts/external-redirect.js',
    'scripts/analytics.js',
    'scripts/cookie-consent.js',
    'scripts/shared-nav.js',
    'scripts/authors.js',
    'scripts/sw-cleanup.js',
    'scripts/f1-optimized.js',
    'scripts/perf/error-beacon.js',
    'scripts/perf/web-vitals-collector.js', // Build first: the loader embeds its content hash.
    'scripts/perf/web-vitals-beacon.js',
    'blog-module/taxonomy.js',
    'blog-module/inline-markup.js',
    'blog-module/search-destinations.js',
    'blog-module/blog-index.js',
    'blog-module/blog/article-embeds.js',
    'blog-module/blog/article-script.js',
    'blog-module/blog-fixes.js',
    // Author tools (generate.html, housekeeping.html).
    'scripts/author/session-token.js',
    'scripts/author/github-client.js',
    'scripts/author/dom-tools.js',
    'scripts/author/dialogs.js',
    'scripts/author/image-tools.js',
    'scripts/author/article-corrections.js',
    'scripts/author/article-source.js',
    'scripts/author/article-index.js',
    'scripts/author/research-assistant.js',
    'scripts/author/local-drafts.js',
    'scripts/author/draft-manager.js',
    'scripts/author/article-preview.js',
    'scripts/author/generate-page.js',
    'scripts/author/housekeeping-page.js',
];

export const STANDINGS_TAB_ENTRIES = [
    'pit-stops',
    'quali-gaps',
    'lap1-gains',
    'tyre-pace',
    'dirty-air',
    'track-dominance',
    'debrief',
];

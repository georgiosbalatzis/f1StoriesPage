#!/usr/bin/env node

import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { CONTENT_ARTICLES_DIR, renderedPath } from './asset-sources.mjs';

const ROOT = process.cwd();

const TARGET_HTML = [
    'site/index.html',
    'site/standings/index.html',
    'site/blog-module/blog/index.html',
    'site/blog-module/blog/template.html',
    'site/authors/index.html',
    'site/housekeeping.html',
    'site/privacy/privacy.html',
    'site/privacy/terms.html',
    'site/generate.html',
    'site/404.html',
];

const DEFAULT_CONTEXT = {
    footerEmailHref: 'mailto:myf1stories@gmail.com',
    footerExtraLinks: '',
    // partials/nav.html: the section a page belongs to gets the active underline.
    navHome: '',
    navJournal: '',
    navStandings: '',
    navAuthors: '',
    // partials/race-desk-index.html: its heading level, and THE GRID marked current on its own page.
    deskHeading: 'h3',
    deskGridCurrent: '',
};

const ACTIVE = ' active';
const PAGE_CONTEXT = {
    'site/index.html': { navHome: ACTIVE },
    'site/blog-module/blog/index.html': { navJournal: ACTIVE },
    'site/blog-module/blog/template.html': { navJournal: ACTIVE },
    'site/authors/index.html': { navAuthors: ACTIVE },
    'site/standings/index.html': {
        navStandings: ACTIVE,
        deskHeading: 'h2',
        deskGridCurrent: ' aria-current="page"',
        footerExtraLinks:
            '\n' +
            '                    <span class="footer-separator">|</span>\n' +
            '                    <button type="button" class="footer-link footer-link-button" id="standings-clear-cache">Εκκαθάριση cache</button>',
    },
};
const ARTICLE_CONTEXT = { navJournal: ACTIVE };

// Archived articles were rendered with the nav baked in; the first build swaps
// that block for the partial's marker so later nav changes reach them too.
const BAKED_NAV_RE = /^([ \t]*)(?:<header>\s*)?<nav class="blog-nav"[\s\S]*?<\/nav>(?:\s*<\/header>)?/m;
function adoptNavPartial(html) {
    if (html.includes('<!-- @include partials/nav.html -->')) return html;
    return html.replace(BAKED_NAV_RE, (match, indent) => `${indent}<!-- @include partials/nav.html -->`);
}

function adoptCookiePartial(html) {
    if (html.includes('<!-- @include partials/cookie-banner.html -->')) return html;
    const start = html.search(/<div\b[^>]*\bid="cookie-consent"/);
    if (start < 0) return html;
    const tags = /<\/?div\b[^>]*>/g;
    tags.lastIndex = start;
    let depth = 0;
    let tag;
    while ((tag = tags.exec(html))) {
        depth += tag[0].startsWith('</') ? -1 : 1;
        if (!depth)
            return html.slice(0, start) + '<!-- @include partials/cookie-banner.html -->' + html.slice(tags.lastIndex);
    }
    throw new Error('Unclosed cookie banner');
}

const INCLUDE_RE =
    /^([ \t]*)<!--\s*@include\s+([^\s]+)\s*-->[ \t]*\n?(?:\1<!--\s*@include:begin\s+\2\s*-->[\s\S]*?\1<!--\s*@include:end\s+\2\s*-->[ \t]*\n?)?/gm;

function resolveIncludePath(includePath, currentDir, root) {
    if (includePath.startsWith('./') || includePath.startsWith('../')) {
        return path.resolve(currentDir, includePath);
    }
    const siteCandidate = path.join(root, 'site', includePath);
    if (existsSync(siteCandidate)) return siteCandidate;
    return path.join(root, includePath);
}

function indentBlock(source, indent) {
    return source
        .replace(/\n$/, '')
        .split('\n')
        .map(line => `${indent}${line}`)
        .join('\n');
}

function renderTemplate(source, context, includePath) {
    return source.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key) => {
        if (!(key in context)) {
            throw new Error(`Missing include variable "${key}" for ${includePath}`);
        }
        return context[key];
    });
}

async function loadPartial(includePath, currentDir, context, stack, root) {
    const resolvedPath = resolveIncludePath(includePath, currentDir, root);
    const relativePath = path.relative(root, resolvedPath);

    if (!resolvedPath.startsWith(root + path.sep)) {
        throw new Error(`Refusing to include path outside repository: ${includePath}`);
    }

    if (stack.includes(resolvedPath)) {
        throw new Error(
            `Include cycle detected: ${[...stack, resolvedPath].map(p => path.relative(ROOT, p)).join(' -> ')}`
        );
    }

    const partialSource = await fs.readFile(resolvedPath, 'utf8');
    const expanded = await expandIncludes(
        partialSource,
        path.dirname(resolvedPath),
        context,
        [...stack, resolvedPath],
        root
    );

    return renderTemplate(expanded, context, relativePath);
}

async function expandIncludes(source, currentDir, context, stack = [], root = ROOT) {
    const matches = [...source.matchAll(INCLUDE_RE)];
    if (!matches.length) return source;

    let cursor = 0;
    let output = '';

    for (const match of matches) {
        const [fullMatch, indent, includePath] = match;
        const start = match.index ?? 0;
        const renderedPartial = await loadPartial(includePath, currentDir, context, stack, root);
        const generatedBlock = renderedPartial
            ? `${indent}<!-- @include ${includePath} -->\n${indent}<!-- @include:begin ${includePath} -->\n${indentBlock(renderedPartial, indent)}\n${indent}<!-- @include:end ${includePath} -->`
            : `${indent}<!-- @include ${includePath} -->\n${indent}<!-- @include:begin ${includePath} -->\n${indent}<!-- @include:end ${includePath} -->`;

        output += source.slice(cursor, start);
        output += generatedBlock + '\n';
        cursor = start + fullMatch.length;
    }

    output += source.slice(cursor);
    return output;
}

export async function expandPageIncludes(source, { root = ROOT, relativePath, context = {} }) {
    const absolutePath = path.resolve(root, relativePath);
    if (!absolutePath.startsWith(root + path.sep)) throw new Error('Page outside repository');
    return expandIncludes(source, path.dirname(absolutePath), { ...DEFAULT_CONTEXT, ...context }, [absolutePath], root);
}

export function expandLegacyArticle(source, root, id) {
    return expandPageIncludes(adoptCookiePartial(adoptNavPartial(source)), {
        root,
        relativePath: `${CONTENT_ARTICLES_DIR}/${id}/article.html`,
        context: ARTICLE_CONTEXT,
    });
}

export async function expandShells(root = ROOT) {
    let changedFiles = 0;
    for (const relativePath of TARGET_HTML) {
        const original = await fs.readFile(path.join(root, relativePath), 'utf8');
        const expanded = await expandPageIncludes(adoptCookiePartial(original), {
            root,
            relativePath,
            context: PAGE_CONTEXT[relativePath],
        });
        const output = renderedPath(root, relativePath.slice('site/'.length));
        if (existsSync(output) && (await fs.readFile(output, 'utf8')) === expanded) continue;
        await fs.mkdir(path.dirname(output), { recursive: true });
        await fs.writeFile(output, expanded, 'utf8');
        changedFiles += 1;
    }
    console.log(`Expanded HTML includes in ${changedFiles} file${changedFiles === 1 ? '' : 's'}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    expandShells().catch(error => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });

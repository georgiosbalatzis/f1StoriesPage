import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSourceDocument } from '../blog/article-inputs.js';

const retiredLocations = [
    /^(?:content|blog-module)\/blog-source-cache\.json$/,
    /^(?:site\/)?(?:feed\.xml|sitemap\.xml|blog-module\/(?:blog-index-data|home-latest|search-destinations)\.json|standings\/core\/race-desk-links\.generated\.js)$/,
    /^(?:site\/)?(?:blog-module\/blog\/(?:archive|section|entities|collections|briefing)\/(?:[^/]+\/)*|authors\/[^/]+\/|race-desk\/gp\/[^/]+\/)index\.html$/,
    /^(?:site\/)?images\/sponsors\/normalized\//,
];

export function isRetiredSourceOutput(root, file) {
    if (retiredLocations.some(pattern => pattern.test(file))) return true;
    if (!/^content\/articles\/[^/]+\/article\.html$/.test(file)) return false;
    return fs
        .readdirSync(path.join(root, path.dirname(file)), { withFileTypes: true })
        .some(entry => entry.isFile() && isSourceDocument(entry.name));
}

export function fileState(root, relative, { trackWrites = false } = {}) {
    const file = path.join(root, relative);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return 'missing';
    const stamp = trackWrites ? `:${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}` : '';
    if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(file)}${stamp}`;
    if (!stat.isFile()) return `type:${stat.mode}${stamp}`;
    const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    return `file:${stat.mode & 0o111}:${digest}${stamp}`;
}

export function retiredOutputState(root) {
    const exists = relative => fs.lstatSync(path.join(root, relative), { throwIfNoEntry: false });
    const list = (relative, recursive = false) =>
        exists(relative)?.isDirectory()
            ? fs.readdirSync(path.join(root, relative), { recursive, withFileTypes: true })
            : [];
    const files = ['feed.xml', 'sitemap.xml', 'content/blog-source-cache.json'];
    for (const dir of [
        'site',
        'authors',
        'blog-module',
        'race-desk/gp',
        'standings/core',
        'images/sponsors/normalized',
    ]) {
        files.push(...list(dir, true).map(entry => path.relative(root, path.join(entry.parentPath, entry.name))));
    }
    for (const entry of list('content/articles')) {
        if (entry.isDirectory()) files.push(`content/articles/${entry.name}/article.html`);
    }
    return Object.fromEntries(
        files
            .filter(file => exists(file) && isRetiredSourceOutput(root, file))
            .sort()
            .map(file => [file, fileState(root, file, { trackWrites: true })])
    );
}

export function changedPaths(before, after) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(file => before[file] !== after[file]);
}

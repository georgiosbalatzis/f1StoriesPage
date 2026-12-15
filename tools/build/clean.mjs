#!/usr/bin/env node
// clean.mjs — remove gitignored local build outputs without touching tracked source files.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruneStaleMinifiedOutputs } from './minify.mjs';
import { renderedPath } from './asset-sources.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const GENERATED_PATHS = [
    '.build',
    'dist',
    'standings/chunks',
    'site/standings/chunks',
    'blog-module/blog-data.json',
    'content/blog-data.json',
    'site/blog-module/blog-data.json',
    'data/nav-snapshot.json',
    'images/icons/sprite.svg',
    'site/images/icons/sprite.svg',
    'tools/build/asset-manifest.json',
    'styles/vendor/bootstrap.slim.css',
    'site/styles/vendor/bootstrap.slim.css',
];

export function cleanGeneratedOutputs(repoRoot = REPO_ROOT) {
    const removed = [];
    for (const rel of GENERATED_PATHS) {
        const abs = path.join(repoRoot, rel);
        if (!fs.existsSync(abs)) continue;
        fs.rmSync(abs, { recursive: true, force: true });
        removed.push(rel);
    }
    removed.push(...pruneStaleMinifiedOutputs(new Set(), { repoRoot, baseDir: repoRoot }));
    return removed.sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    if (process.argv.includes('--rendered')) {
        fs.rmSync(renderedPath(REPO_ROOT, ''), { recursive: true, force: true });
    } else {
        const removed = cleanGeneratedOutputs();
        console.log(`Cleaned ${removed.length} generated path${removed.length === 1 ? '' : 's'}.`);
    }
}

#!/usr/bin/env node
// minify.mjs — produce .min.css / .min.js siblings for tracked assets.
//
// Why: the deployed site is GitHub Pages → plain file serving. We commit
// both the unminified source (for diffs + maintainer readability) and the
// minified output (what users actually download). HTML references the
// .min.* versions with a content-hash query string so the browser + SW
// only re-fetch on actual content change.
//
// Usage:
//   node tools/build/minify.mjs           # build once
//   node tools/build/minify.mjs --watch   # rebuild on source change
//
// Emits:
//   - <name>.min.<css|js> next to each source
//   - <name>.min.js.map (linked sourcemaps for JS)
//   - tools/build/asset-manifest.json (path → { hash, bytes, sourceBytes })

import {
    ASSET_MANIFEST_REL,
    CSS_INPUTS,
    CSS_DEPENDENCIES,
    GENERATED_ASSETS_DIR,
    JS_INPUTS,
    SITE_DIR,
    STANDINGS_TAB_ENTRIES,
    generatedAssetPath,
    isSiteSourcePath,
    repoSourcePath,
    resolveAssetPath,
    RACE_DESK_LINKS_REL,
} from './asset-sources.mjs';
import { buildAuthorPreview } from './author-preview.mjs';
import { ensureRaceDeskLinks } from './race-desk-links.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build as esbuildBuild, transform as esbuildTransform } from 'esbuild';
import { bundle as lightningBundle, transform as lightningTransform, Features } from 'lightningcss';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const SITE_ROOT = path.join(REPO_ROOT, SITE_DIR);
const ASSETS_OUT_DIR = path.join(REPO_ROOT, GENERATED_ASSETS_DIR);
const MANIFEST_PATH = path.join(REPO_ROOT, ASSET_MANIFEST_REL);

const CSS_BUNDLE_INPUTS = new Set(['styles.css']);

function standingsEntryPoints(standingsBase = SITE_ROOT) {
    return Object.fromEntries([
        ['standings', path.join(standingsBase, 'standings', 'standings.js')],
        ['race-desk-navigation', path.join(standingsBase, 'standings', 'race-desk-navigation.js')],
        ...STANDINGS_TAB_ENTRIES.map(name => [
            `tabs/${name}`,
            path.join(standingsBase, 'standings', 'tabs', `${name}.js`),
        ]),
    ]);
}

function cleanStandingsGeneratedOutputs() {
    for (const dir of ['core', 'tabs']) {
        const absDir = path.join(ASSETS_OUT_DIR, 'standings', dir);
        if (!fs.existsSync(absDir)) continue;
        for (const name of fs.readdirSync(absDir)) {
            if (/\.min\.js(?:\.map)?$/i.test(name)) fs.rmSync(path.join(absDir, name), { force: true });
        }
    }
    fs.rmSync(path.join(ASSETS_OUT_DIR, 'standings', 'chunks'), { recursive: true, force: true });
}

async function buildStandingsGraph() {
    cleanStandingsGeneratedOutputs();
    fs.mkdirSync(ASSETS_OUT_DIR, { recursive: true });
    const standingsBase = fs.existsSync(path.join(SITE_ROOT, 'standings')) ? SITE_ROOT : REPO_ROOT;
    const result = await esbuildBuild({
        plugins: [
            {
                name: 'race-desk-links',
                setup(build) {
                    build.onResolve({ filter: /^\.\/core\/race-desk-links\.generated\.js$/ }, () => ({
                        // Keep the logical source path stable for source maps and chunk hashes.
                        path: path.join(standingsBase, RACE_DESK_LINKS_REL),
                    }));
                    build.onLoad({ filter: /\/race-desk-links\.generated\.js$/ }, () => ({
                        contents: fs.readFileSync(resolveAssetPath(REPO_ROOT, RACE_DESK_LINKS_REL), 'utf8'),
                        loader: 'js',
                    }));
                },
            },
        ],
        absWorkingDir: standingsBase,
        entryPoints: Object.values(standingsEntryPoints(standingsBase)),
        outdir: standingsBase,
        outbase: standingsBase,
        entryNames: '[dir]/[name].min',
        chunkNames: 'standings/chunks/[name]-[hash].min',
        bundle: true,
        splitting: true,
        format: 'esm',
        platform: 'browser',
        target: ['es2019'],
        minify: true,
        // ES modules are always decoded as UTF-8; emitting Greek as-is keeps each
        // letter at 2 bytes instead of a 6-byte \uXXXX escape.
        charset: 'utf8',
        legalComments: 'none',
        sourcemap: 'external',
        metafile: true,
        write: false,
        logLevel: 'silent',
    });

    for (const outputFile of result.outputFiles || []) {
        const relOut = path.relative(standingsBase, outputFile.path).replace(/\\/g, '/');
        const dest = generatedAssetPath(REPO_ROOT, relOut);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, outputFile.contents);
    }

    const rows = [];
    const outputs = result.metafile?.outputs || {};
    const toAssetRel = filePath =>
        path.relative(standingsBase, path.resolve(standingsBase, filePath)).replace(/\\/g, '/');
    // Chunks an entry needs before it can run (static imports, transitively); lazy tabs are dynamic imports.
    const staticChunks = (key, seen = new Set()) => {
        for (const dep of outputs[key]?.imports || []) {
            if (dep.kind !== 'import-statement' || seen.has(dep.path)) continue;
            seen.add(dep.path);
            staticChunks(dep.path, seen);
        }
        return [...seen].map(toAssetRel).sort();
    };
    for (const [outputPath, meta] of Object.entries(outputs)) {
        const relOut = toAssetRel(outputPath);
        if (!relOut.endsWith('.min.js')) continue;
        const absOut = generatedAssetPath(REPO_ROOT, relOut);
        const bytes = fs.statSync(absOut).size;
        if (meta.entryPoint) {
            const relSource = path
                .relative(standingsBase, path.resolve(standingsBase, meta.entryPoint))
                .replace(/\\/g, '/');
            const row = {
                rel: relSource,
                outRel: relOut,
                sourceBytes: fs.statSync(path.resolve(standingsBase, meta.entryPoint)).size,
                bytes,
            };
            if (relSource === 'standings/standings.js') row.staticImports = staticChunks(outputPath);
            rows.push(row);
        }
    }
    return rows;
}

function sha256Short(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function readExistingManifest() {
    try {
        return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    } catch (_) {
        return null;
    }
}

function fmtBytes(b) {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(2)} MB`;
}

function minPathFor(rel) {
    const ext = path.extname(rel);
    return rel.slice(0, -ext.length) + '.min' + ext;
}

async function minifyCss(rel) {
    const abs = resolveAssetPath(REPO_ROOT, rel);
    const source = fs.readFileSync(abs);
    const options = {
        filename: CSS_BUNDLE_INPUTS.has(rel) ? abs : rel,
        minify: true,
        sourceMap: false,
        include: Features.Nesting | Features.MediaQueries,
        targets: {
            // Modern browsers that also ship service workers.
            chrome: 90 << 16,
            firefox: 90 << 16,
            safari: 15 << 16,
            edge: 90 << 16,
        },
    };
    const { code } = CSS_BUNDLE_INPUTS.has(rel)
        ? lightningBundle(options)
        : lightningTransform({ ...options, code: source });
    const outRel = minPathFor(rel);
    const outAbs = generatedAssetPath(REPO_ROOT, outRel);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, code);
    return { outRel, sourceBytes: source.length, bytes: code.length };
}

async function minifyJs(rel, manifest) {
    const abs = repoSourcePath(REPO_ROOT, rel);
    const source = fs.readFileSync(abs, 'utf8');
    if (rel === 'scripts/author/article-preview.js') {
        const outRel = minPathFor(rel);
        const outAbs = generatedAssetPath(REPO_ROOT, outRel);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        await buildAuthorPreview(REPO_ROOT, path.relative(REPO_ROOT, outAbs), manifest);
        return { outRel, sourceBytes: Buffer.byteLength(source), bytes: fs.statSync(outAbs).size };
    }
    if (rel === 'scripts/author/generate-page.js' || rel === 'scripts/author/housekeeping-page.js') {
        const outRel = minPathFor(rel);
        const outAbs = generatedAssetPath(REPO_ROOT, outRel);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        await esbuildBuild({
            absWorkingDir: SITE_ROOT,
            entryPoints: [rel],
            outfile: outAbs,
            bundle: true,
            format: 'esm',
            platform: 'browser',
            minify: true,
            sourcemap: 'linked',
            charset: 'utf8',
            target: ['es2020'],
            legalComments: 'none',
        });
        return { outRel, sourceBytes: Buffer.byteLength(source), bytes: fs.statSync(outAbs).size };
    }
    const inlineSourceMap = rel !== 'scripts/perf/error-beacon.js';
    if (rel === 'scripts/perf/web-vitals-collector.js') {
        const outRel = minPathFor(rel);
        const outAbs = generatedAssetPath(REPO_ROOT, outRel);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        const collectorBase = isSiteSourcePath(rel) && fs.existsSync(path.join(SITE_ROOT, rel)) ? SITE_ROOT : REPO_ROOT;
        await esbuildBuild({
            absWorkingDir: collectorBase,
            entryPoints: [rel],
            outfile: outAbs,
            bundle: true,
            format: 'esm',
            platform: 'browser',
            minify: true,
            sourcemap: 'linked',
            target: ['es2019'],
            legalComments: 'inline',
            banner: {
                js: '/*! web-vitals 6.2.3 | Copyright Google LLC | Apache-2.0: /assets/licenses/web-vitals-Apache-2.0.txt */',
            },
        });
        return { outRel, sourceBytes: Buffer.byteLength(source), bytes: fs.statSync(outAbs).size };
    }
    const collector = 'scripts/perf/web-vitals-collector.min.js';
    const result = await esbuildTransform(source, {
        define:
            rel === 'scripts/perf/web-vitals-beacon.js'
                ? {
                      RUM_COLLECTOR_URL: JSON.stringify(
                          '/' +
                              collector +
                              '?v=' +
                              sha256Short(fs.readFileSync(generatedAssetPath(REPO_ROOT, collector)))
                      ),
                  }
                : rel === 'blog-module/blog-index.js'
                  ? {
                        SEARCH_DESTINATIONS_URL: JSON.stringify(
                            '/blog-module/search-destinations.min.js?v=' +
                                sha256Short(
                                    fs.readFileSync(
                                        generatedAssetPath(REPO_ROOT, 'blog-module/search-destinations.min.js')
                                    )
                                )
                        ),
                    }
                  : {},
        loader: 'js',
        minify: true,
        sourcemap: inlineSourceMap ? 'external' : false,
        target: ['es2019'],
        legalComments: 'none',
        sourcefile: rel,
    });
    const outRel = minPathFor(rel);
    const outAbs = generatedAssetPath(REPO_ROOT, outRel);
    const sourcemapRel = outRel + '.map';
    const outputCode = inlineSourceMap
        ? result.code + `//# sourceMappingURL=${path.basename(sourcemapRel)}\n`
        : result.code;
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, outputCode);
    if (inlineSourceMap) {
        fs.writeFileSync(generatedAssetPath(REPO_ROOT, sourcemapRel), result.map);
    }
    return { outRel, sourceBytes: Buffer.byteLength(source, 'utf8'), bytes: Buffer.byteLength(outputCode, 'utf8') };
}

export const GENERATED_MIN_PATTERN = /\.min\.(?:css|js)(?:\.map)?$/i;

export function assetOutputDirs() {
    const dirs = new Set(['.', 'standings', 'standings/core', 'standings/tabs']);
    for (const rel of [...CSS_INPUTS, ...JS_INPUTS]) {
        dirs.add(path.posix.dirname(rel));
    }
    return [...dirs].sort();
}

export function pruneStaleMinifiedOutputs(
    expectedOutputs,
    { repoRoot = REPO_ROOT, baseDir = path.join(repoRoot, GENERATED_ASSETS_DIR), dirs = assetOutputDirs() } = {}
) {
    const removed = [];
    const scanFrom = (scanBase, prefix = '') => {
        for (const dir of dirs) {
            const absDir = dir === '.' ? scanBase : path.join(scanBase, dir);
            if (!fs.existsSync(absDir)) continue;
            for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
                if (!entry.isFile() || !GENERATED_MIN_PATTERN.test(entry.name)) continue;
                const logicalRel = dir === '.' ? entry.name : `${dir}/${entry.name}`;
                if (expectedOutputs.has(logicalRel)) continue;
                fs.rmSync(path.join(absDir, entry.name), { force: true });
                removed.push(prefix ? `${prefix}/${logicalRel}` : logicalRel);
            }
        }
    };
    scanFrom(baseDir);
    if (baseDir === repoRoot && fs.existsSync(path.join(repoRoot, SITE_DIR))) {
        scanFrom(path.join(repoRoot, SITE_DIR), SITE_DIR);
    }
    return removed.sort();
}

async function buildOnce() {
    ensureRaceDeskLinks(REPO_ROOT);
    const manifest = {};
    const rows = [];
    const expectedOutputs = new Set();

    const recordExpected = outRel => {
        expectedOutputs.add(outRel);
        const mapRel = `${outRel}.map`;
        if (fs.existsSync(generatedAssetPath(REPO_ROOT, mapRel))) expectedOutputs.add(mapRel);
    };

    for (const rel of CSS_INPUTS) {
        if (!fs.existsSync(resolveAssetPath(REPO_ROOT, rel))) {
            console.warn(`skip (missing): ${rel}`);
            continue;
        }
        const { outRel, sourceBytes, bytes } = await minifyCss(rel);
        recordExpected(outRel);
        const hash = sha256Short(fs.readFileSync(generatedAssetPath(REPO_ROOT, outRel)));
        manifest[rel] = { min: outRel, hash, bytes, sourceBytes };
        rows.push({ rel, outRel, sourceBytes, bytes });
    }

    for (const rel of JS_INPUTS) {
        if (!fs.existsSync(repoSourcePath(REPO_ROOT, rel))) {
            console.warn(`skip (missing): ${rel}`);
            continue;
        }
        const { outRel, sourceBytes, bytes } = await minifyJs(rel, manifest);
        recordExpected(outRel);
        const hash = sha256Short(fs.readFileSync(generatedAssetPath(REPO_ROOT, outRel)));
        manifest[rel] = { min: outRel, hash, bytes, sourceBytes };
        rows.push({ rel, outRel, sourceBytes, bytes });
    }

    for (const row of await buildStandingsGraph()) {
        recordExpected(row.outRel);
        const hash = sha256Short(fs.readFileSync(generatedAssetPath(REPO_ROOT, row.outRel)));
        manifest[row.rel] = { min: row.outRel, hash, bytes: row.bytes, sourceBytes: row.sourceBytes };
        if (row.staticImports) manifest[row.rel].staticImports = row.staticImports;
        rows.push(row);
    }

    for (const rel of pruneStaleMinifiedOutputs(expectedOutputs)) console.log(`pruned stale: ${rel}`);

    const existingManifest = readExistingManifest();
    const filesUnchanged =
        existingManifest?.updatedAt && JSON.stringify(existingManifest.files || {}) === JSON.stringify(manifest);
    const payload = {
        updatedAt: filesUnchanged ? existingManifest.updatedAt : new Date().toISOString(),
        note: 'Generated by tools/build/minify.mjs. Do not edit by hand. Run `npm run build:assets` to refresh.',
        files: manifest,
    };
    fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');

    // Summary table.
    const nameW = Math.max(...rows.map(r => r.rel.length), 10);
    console.log(`\nminify results:\n`);
    console.log(
        `${'file'.padEnd(nameW)}  ${'source'.padStart(10)}  ${'min'.padStart(10)}  ${'saved'.padStart(8)}  ratio`
    );
    console.log('-'.repeat(nameW + 40));
    let totSrc = 0,
        totMin = 0;
    for (const r of rows) {
        const saved = r.sourceBytes - r.bytes;
        const ratio = r.sourceBytes === 0 ? 0 : (1 - r.bytes / r.sourceBytes) * 100;
        totSrc += r.sourceBytes;
        totMin += r.bytes;
        console.log(
            `${r.rel.padEnd(nameW)}  ${fmtBytes(r.sourceBytes).padStart(10)}  ${fmtBytes(r.bytes).padStart(10)}  ${fmtBytes(saved).padStart(8)}  ${ratio.toFixed(1)}%`
        );
    }
    console.log('-'.repeat(nameW + 40));
    const totalSaved = totSrc - totMin;
    const totalRatio = totSrc === 0 ? 0 : (1 - totMin / totSrc) * 100;
    console.log(
        `${'TOTAL'.padEnd(nameW)}  ${fmtBytes(totSrc).padStart(10)}  ${fmtBytes(totMin).padStart(10)}  ${fmtBytes(totalSaved).padStart(8)}  ${totalRatio.toFixed(1)}%\n`
    );
    console.log(`✓ manifest: ${path.relative(REPO_ROOT, MANIFEST_PATH)}`);
}

async function watch() {
    console.log('watching…');
    await buildOnce();
    const srcs = [
        ...CSS_INPUTS,
        ...CSS_DEPENDENCIES,
        ...JS_INPUTS,
        'data/race-desk/registry.v1.json',
        'config/ecosystem-sources.json',
    ]
        .map(r => repoSourcePath(REPO_ROOT, r))
        .filter(fs.existsSync);
    for (const s of srcs) {
        fs.watch(s, { persistent: true }, async ev => {
            if (ev !== 'change' && ev !== 'rename') return;
            console.log(`\nchange: ${path.relative(REPO_ROOT, s)}`);
            try {
                await buildOnce();
            } catch (e) {
                console.error('build failed:', e.message);
            }
        });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const mode = process.argv.includes('--watch') ? 'watch' : 'once';
    if (mode === 'watch') watch();
    else
        buildOnce().catch(e => {
            console.error(e);
            process.exit(1);
        });
}

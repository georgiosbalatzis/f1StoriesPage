#!/usr/bin/env node
// generate-image-variants.js
// Backfills variants used by article heroes, archive cards and the homepage.
// Safe to re-run: skips files that already exist.
//
// Usage:
//   node tools/blog/generate-image-variants.js            # dry run preview
//   node tools/blog/generate-image-variants.js --run      # actually generate
//   node tools/blog/generate-image-variants.js --run --force  # regenerate even if exists
//   node tools/blog/generate-image-variants.js --run --cap-only  # only re-encode full AVIFs wider than 1600px

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const sharp = require('sharp');
const { projectVariant } = require('./article-variant-cache');

const DRY_RUN = !process.argv.includes('--run');
const FORCE = process.argv.includes('--force');
const CARDS_ONLY = process.argv.includes('--cards-only');
// Only re-encode existing full AVIFs wider than FULL_MAX_WIDTH; create nothing new.
const CAP_ONLY = process.argv.includes('--cap-only');
const BLOG_DIR = path.join(__dirname, '..', '..', 'content', 'articles');
const SM_MAX_WIDTH = 800;
const FULL_MAX_WIDTH = 1600;
const CARD_MAX_WIDTH = 400;
const MOBILE_HERO_MAX_WIDTH = 800;
// Gallery thumbnails are a 76×52 CSS box with object-fit: cover, so cover 3× of it.
const THUMB_BOX = { width: 228, height: 156 };

// ─── Worker thread ────────────────────────────────────────────────────────────
if (!isMainThread) {
    (async () => {
        const { tasks } = workerData;
        const results = [];
        for (const { src, dest, ...options } of tasks) {
            try {
                await projectVariant(src, dest, { ...options, force: FORCE });
                results.push({ dest, ok: true });
            } catch (e) {
                results.push({ dest, ok: false, err: e.message });
            }
        }
        parentPort.postMessage(results);
    })();
    return;
}

// ─── Main thread ──────────────────────────────────────────────────────────────
const { CONFIG, articleAssetPath, utils } = require('./shared');

// Existing derivatives are skipped, except a full AVIF that was never capped (written by an older tool at the
// source's full size, up to 4,789px): it is regenerated at FULL_MAX_WIDTH. Returns the task fields, or null to skip.
// An AVIF wider than its own WebP source holds pixels the source no longer has (it was encoded from an earlier
// master): it is kept, never downscaled from the smaller file, and reported for the editors.
async function staleOrMissing(v, { capOnly, force, refreshChangedSource }) {
    const fullAvif = v.format === 'avif' && v.maxWidth === FULL_MAX_WIDTH;
    if (capOnly && !fullAvif) return null;
    if (!fs.existsSync(v.current)) return capOnly ? null : {};
    if (v.current !== v.dest && !force && !capOnly) return null;
    const newerSource = !capOnly && refreshChangedSource && fs.statSync(v.src).mtimeMs > fs.statSync(v.current).mtimeMs;
    if (!force && !fullAvif && !newerSource) return null;
    const meta = await sharp(v.current)
        .metadata()
        .catch(() => ({}));
    if (capOnly && !(meta.width > FULL_MAX_WIDTH)) return null;
    if (!force && !newerSource && !(meta.width > FULL_MAX_WIDTH)) return null;
    if (!force && fullAvif && meta.width > ((await sharp(v.src).metadata()).width || 0)) {
        console.warn(
            `  keeping ${path.relative(BLOG_DIR, v.dest)}: ${meta.width}px, wider than its source ${path.basename(v.src)} (the only high-resolution copy)`
        );
        return null;
    }
    return meta.xmp ? { keepXmp: meta.xmp.toString('utf8') } : {};
}

async function collectImageVariantTasks({
    blogDir = BLOG_DIR,
    cardsOnly = CARDS_ONLY,
    capOnly = CAP_ONLY,
    force = FORCE,
} = {}) {
    // The builder writes this cache before generating variants. Use its current
    // image selections, rather than the previous build's homepage/index files.
    const cachePath =
        blogDir === BLOG_DIR ? CONFIG.SOURCE_CACHE_JSON : path.join(path.dirname(blogDir), 'blog-source-cache.json');
    const posts = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')).posts : [];
    const postsById = new Map(posts.map(post => [post.id, post]));
    const homepageIds = new Set(posts.slice(0, 4).map(post => post.id));
    const imageBase = value => /^([12])\.webp$/i.exec(path.basename(String(value || '').split('?')[0]))?.[1];
    const entries = fs.readdirSync(blogDir).filter(name => {
        const full = path.join(blogDir, name);
        return fs.statSync(full).isDirectory();
    });

    // Collect all conversion tasks
    const allTasks = [];

    for (const folder of entries) {
        if (cardsOnly && blogDir === BLOG_DIR && !postsById.has(folder)) continue;
        const entryPath = path.join(blogDir, folder);
        const files = fs.readdirSync(entryPath);
        const outputPath = blogDir === BLOG_DIR ? path.join(CONFIG.RENDERED_ENTRIES_DIR, folder) : entryPath;
        if (outputPath !== entryPath && fs.existsSync(outputPath)) {
            for (const name of fs.readdirSync(outputPath)) if (!files.includes(name)) files.push(name);
        }
        const addVariant = async (src, variant) => {
            const current = articleAssetPath(entryPath, path.basename(variant.dest));
            const task = await staleOrMissing(
                { src, ...variant, current },
                { capOnly, force, refreshChangedSource: !cardsOnly && outputPath !== entryPath }
            );
            if (task) allTasks.push({ src, ...variant, ...task });
        };

        // Find numbered content images: 3.webp, 4.webp, ... (not 1/2 = hero/bg)
        const contentWebps = files.filter(f => /^\d+\.webp$/i.test(f) && parseInt(f) >= 3);

        for (const webpFile of contentWebps) {
            if (cardsOnly) continue;
            const num = path.parse(webpFile).name; // "3"
            const src = articleAssetPath(entryPath, webpFile);
            const sourceWidth = (await sharp(src).metadata()).width || 0;

            const variants = [
                // Full-size AVIF
                { dest: path.join(outputPath, `${num}.avif`), format: 'avif', quality: 60, maxWidth: FULL_MAX_WIDTH },
            ];
            if (sourceWidth > SM_MAX_WIDTH) {
                variants.push(
                    {
                        dest: path.join(outputPath, `${num}-sm.webp`),
                        format: 'webp',
                        quality: 80,
                        maxWidth: SM_MAX_WIDTH,
                    },
                    {
                        dest: path.join(outputPath, `${num}-sm.avif`),
                        format: 'avif',
                        quality: 60,
                        maxWidth: SM_MAX_WIDTH,
                    }
                );
            }

            for (const v of variants) {
                await addVariant(src, v);
            }
        }

        // Gallery thumbnails, for every image a built gallery shows (also with --cards-only,
        // which the blog build uses).
        const articlePath = utils.findSourceDocument(files)
            ? path.join(outputPath, 'article.html')
            : articleAssetPath(entryPath, 'article.html');
        const html = fs.existsSync(articlePath) ? fs.readFileSync(articlePath, 'utf8') : '';
        if (html) {
            const nums = new Set(
                [...html.matchAll(/class="gallery-thumb[^"]*"[^>]*>\s*<img src="(\d+)(?:-sm|-thumb)?\.webp"/g)].map(
                    m => m[1]
                )
            );
            for (const num of nums) {
                const src = articleAssetPath(entryPath, `${num}.webp`);
                const dest = path.join(outputPath, `${num}-thumb.webp`);
                if (fs.existsSync(src)) await addVariant(src, { dest, format: 'webp', quality: 80, box: THUMB_BOX });
            }
        }

        // Source-less articles keep their existing media: backfill only variants
        // they already reference. Source-backed heroes can be rendered again,
        // so prepare their responsive picture even on a first publication.
        const needed = new Set(
            [...html.matchAll(/\b([12](?:-mobile|-card)?\.(?:avif|webp))\b/g)].map(match => match[1])
        );
        const post = postsById.get(folder);
        const cardBase = imageBase(post?.image) || '1';
        // 1-card.webp is also the compact archive's default thumbnail.
        for (const base of new Set(['1', cardBase])) {
            needed.add(`${base}-card.webp`);
            needed.add(`${base}-mobile.webp`);
        }
        if (utils.findSourceDocument(files)) {
            const heroBase = imageBase(post?.backgroundImage || post?.image) || (files.includes('2.webp') ? '2' : '1');
            needed.add(`${heroBase}.avif`);
            needed.add(`${heroBase}-mobile.avif`);
            needed.add(`${heroBase}-mobile.webp`);
        }
        if (homepageIds.has(folder)) {
            const homepageBase = imageBase(post.image || post.backgroundImage);
            if (homepageBase) needed.add(`${homepageBase}.avif`);
        }

        // Hero/bg images (1.webp, 2.webp), only for an actual consumer.
        const heroWebps = files.filter(f => /^[12]\.webp$/i.test(f));
        for (const webpFile of heroWebps) {
            const num = path.parse(webpFile).name;
            const src = articleAssetPath(entryPath, webpFile);
            if (capOnly) needed.add(`${num}.avif`);
            const variants = [
                { dest: path.join(outputPath, `${num}.avif`), format: 'avif', quality: 60, maxWidth: FULL_MAX_WIDTH },
                {
                    dest: path.join(outputPath, `${num}-mobile.webp`),
                    format: 'webp',
                    quality: 60,
                    maxWidth: MOBILE_HERO_MAX_WIDTH,
                },
                {
                    dest: path.join(outputPath, `${num}-mobile.avif`),
                    format: 'avif',
                    quality: 60,
                    maxWidth: MOBILE_HERO_MAX_WIDTH,
                },
                {
                    dest: path.join(outputPath, `${num}-card.webp`),
                    format: 'webp',
                    quality: 60,
                    maxWidth: CARD_MAX_WIDTH,
                },
            ];
            for (const v of variants) {
                if (!needed.has(path.basename(v.dest))) continue;
                await addVariant(src, v);
            }
        }
    }

    return { tasks: allTasks, entryCount: entries.length };
}

async function main() {
    const collected = await collectImageVariantTasks();
    const entryCount = collected.entryCount;
    const allTasks = collected.tasks;
    if (DRY_RUN) {
        console.log(`[dry-run] Would generate ${allTasks.length} image variants across ${entryCount} entries.`);
        console.log('Run with --run to execute, --run --force to regenerate all.');
        const byFormat = {};
        for (const t of allTasks) {
            byFormat[t.format] = (byFormat[t.format] || 0) + 1;
        }
        console.log('Breakdown:', byFormat);
        return;
    }

    if (allTasks.length === 0) {
        console.log('All variants already exist. Use --force to regenerate.');
        return;
    }

    console.log(`Generating ${allTasks.length} variants using ${os.cpus().length} workers...`);

    // Split tasks across workers
    const numWorkers = Math.min(os.cpus().length, allTasks.length);
    const chunkSize = Math.ceil(allTasks.length / numWorkers);
    const chunks = Array.from({ length: numWorkers }, (_, i) =>
        allTasks.slice(i * chunkSize, (i + 1) * chunkSize)
    ).filter(c => c.length > 0);

    let done = 0,
        errors = 0;
    const start = Date.now();

    await Promise.all(
        chunks.map(
            tasks =>
                new Promise(resolve => {
                    const worker = new Worker(__filename, { workerData: { tasks } });
                    worker.on('message', results => {
                        for (const r of results) {
                            if (r.ok) {
                                done++;
                            } else {
                                errors++;
                                console.error(`  ERROR: ${r.dest} — ${r.err}`);
                            }
                        }
                        const elapsed = ((Date.now() - start) / 1000).toFixed(1);
                        process.stdout.write(`\r  ${done + errors}/${allTasks.length} (${elapsed}s)   `);
                        resolve();
                    });
                    worker.on('error', e => {
                        errors += tasks.length;
                        console.error(e);
                        resolve();
                    });
                })
        )
    );

    console.log(`\nDone. ${done} generated, ${errors} errors in ${((Date.now() - start) / 1000).toFixed(1)}s`);
    if (errors) process.exitCode = 1;
}

if (require.main === module) {
    main().catch(e => {
        console.error(e);
        process.exit(1);
    });
}

module.exports = { collectImageVariantTasks };

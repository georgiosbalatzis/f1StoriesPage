import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { BLOG_SOURCE_CACHE_REL, renderedPath } from '../asset-sources.mjs';
import generator from '../../blog/generate-image-variants.js';

const generatorPath = fileURLToPath(new URL('../../blog/generate-image-variants.js', import.meta.url));

async function fixture(t, { source = false, html = '' } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-variant-demand-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const blogDir = path.join(root, 'content', 'articles');
    const entry = path.join(blogDir, 'story');
    fs.mkdirSync(entry, { recursive: true });
    const webp = await sharp({ create: { width: 1000, height: 600, channels: 3, background: '#357' } })
        .webp()
        .toBuffer();
    for (const name of ['1.webp', '2.webp', '3.webp']) fs.writeFileSync(path.join(entry, name), webp);
    fs.writeFileSync(path.join(entry, 'article.html'), html);
    if (source) fs.writeFileSync(path.join(entry, 'source.txt'), 'article source');
    const post = {
        id: 'story',
        image: '/blog-module/blog-entries/story/1.webp',
        backgroundImage: '/blog-module/blog-entries/story/2.webp',
    };
    const cache = posts =>
        fs.writeFileSync(path.join(root, 'content', 'blog-source-cache.json'), JSON.stringify({ posts }));
    const older = () => cache([...Array.from({ length: 4 }, (_, i) => ({ id: `newer-${i}` })), post]);
    older();
    const tasks = async options =>
        (await generator.collectImageVariantTasks({ blogDir, cardsOnly: true, ...options })).tasks;
    const names = async options => (await tasks(options)).map(task => path.basename(task.dest)).sort();
    return { root, blogDir, entry, post, cache, older, tasks, names };
}

test('new source-backed stories get responsive heroes and archive cards without unused variants', async t => {
    const f = await fixture(t, { source: true });
    assert.deepEqual(await f.names(), ['1-card.webp', '1-mobile.webp', '2-mobile.avif', '2-mobile.webp', '2.avif']);
    f.post.image = f.post.backgroundImage;
    f.older();
    assert.ok((await f.names()).includes('2-card.webp'), 'a selected background can become the card image');
});

test('source-less articles retain only referenced hero variants, including with --force', async t => {
    const f = await fixture(t, {
        html: '<source srcset="2.avif 1600w"><img src="2.webp"><div class="gallery-thumb"><img src="3.webp"></div>',
    });
    const expected = ['1-card.webp', '1-mobile.webp', '2.avif', '3-thumb.webp'];
    assert.deepEqual(await f.names(), expected);
    assert.deepEqual(await f.names({ force: true }), expected);
    fs.writeFileSync(path.join(f.entry, '2.avif'), 'existing variant');
    assert.ok(!(await f.names()).includes('2.avif'));
    assert.ok((await f.names({ force: true })).includes('2.avif'));
    assert.ok(
        (await f.names({ cardsOnly: false })).includes('3-sm.avif'),
        'full backfill still supports content images'
    );
});

test('homepage promotion uses fresh metadata and generates the newly selected AVIF', async t => {
    const f = await fixture(t);
    assert.ok(!(await f.names()).includes('1.avif'));
    f.cache([f.post]);
    assert.ok((await f.names()).includes('1.avif'));
    f.post.image = f.post.backgroundImage;
    f.cache([f.post]);
    const names = await f.names();
    assert.ok(names.includes('2.avif'));
    assert.ok(names.includes('2-card.webp'));
    assert.ok(names.includes('2-mobile.webp'));
    assert.ok(!names.includes('1.avif'));
    f.older();
    assert.ok(!(await f.names()).includes('2.avif'));
});

function installGenerator(f) {
    const repoRoot = path.resolve(path.dirname(generatorPath), '..', '..');
    const toolsBlogDir = path.join(f.root, 'tools', 'blog');
    fs.mkdirSync(toolsBlogDir, { recursive: true });
    const build = path.join(f.root, 'tools/build');
    fs.mkdirSync(build, { recursive: true });
    fs.copyFileSync(path.join(repoRoot, 'tools/build/asset-sources.mjs'), path.join(build, 'asset-sources.mjs'));
    for (const file of ['generate-image-variants.js', 'shared.js', 'article-inputs.js', 'article-variant-cache.js']) {
        fs.copyFileSync(path.join(path.dirname(generatorPath), file), path.join(toolsBlogDir, file));
    }
    fs.mkdirSync(path.join(f.root, 'site', 'blog-module'), { recursive: true });
    fs.symlinkSync(
        path.join(repoRoot, 'site', 'blog-module', 'taxonomy.js'),
        path.join(f.root, 'site', 'blog-module', 'taxonomy.js')
    );
    fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(f.root, 'node_modules'));
    fs.mkdirSync(path.join(f.root, '.build'), { recursive: true });
    fs.copyFileSync(path.join(f.root, 'content/blog-source-cache.json'), path.join(f.root, BLOG_SOURCE_CACHE_REL));
    return (...args) =>
        execFileSync(process.execPath, [path.join(toolsBlogDir, 'generate-image-variants.js'), '--run', ...args], {
            encoding: 'utf8',
        });
}

test('the CLI generates demanded variants once and leaves unused files absent on repeat runs', async t => {
    const f = await fixture(t, { source: true });
    const generate = installGenerator(f);
    const run = () => generate('--cards-only');
    const originals = ['1.webp', '2.webp', '3.webp'].map(name => fs.readFileSync(path.join(f.entry, name)));
    const rendered = renderedPath(f.root, 'blog-module/blog-entries/story');
    run();
    for (const name of ['1-card.webp', '1-mobile.webp', '2.avif', '2-mobile.avif', '2-mobile.webp']) {
        assert.ok(!fs.existsSync(path.join(f.entry, name)), `${name} stays out of the sources`);
        assert.ok((await sharp(path.join(rendered, name)).metadata()).width <= (name.includes('-card') ? 400 : 1600));
    }
    assert.match(run(), /All variants already exist/);
    for (const name of ['1.avif', '1-mobile.avif', '2-card.webp']) assert.ok(!fs.existsSync(path.join(rendered, name)));
    const objectDir = path.join(f.root, '.build/article-variants');
    const objects = () =>
        fs
            .readdirSync(objectDir)
            .sort()
            .map(name => [name, fs.statSync(path.join(objectDir, name)).ino]);
    const initialObjects = objects();
    assert.equal(initialObjects.length, 4, 'identical mobile inputs share their encoded object');
    const variants = () =>
        fs
            .readdirSync(rendered)
            .sort()
            .map(name => [name, fs.readFileSync(path.join(rendered, name))]);
    const initialVariants = variants();
    fs.rmSync(rendered, { recursive: true });
    run();
    assert.deepEqual(variants(), initialVariants, 'a clean projection reuses the encoded bytes');
    assert.deepEqual(objects(), initialObjects);
    ['1.webp', '2.webp', '3.webp'].forEach((name, i) =>
        assert.deepEqual(fs.readFileSync(path.join(f.entry, name)), originals[i])
    );
});

test('cap and force project tracked variants while preserving inputs and XMP', async t => {
    const f = await fixture(t);
    const run = installGenerator(f);
    const rendered = renderedPath(f.root, 'blog-module/blog-entries/story');
    const image = width => sharp({ create: { width, height: 80, channels: 3, background: '#357' } });
    const xmp =
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>';
    await image(2300).webp().toFile(path.join(f.entry, '3.webp'));
    for (const name of ['3.avif', '3-sm.avif', '1.avif']) {
        await image(2000).withXmp(xmp).avif().toFile(path.join(f.entry, name));
    }
    const source = path.join(f.entry, '3.avif');
    const original = fs.readFileSync(source);
    const projected = path.join(rendered, '3.avif');
    run('--cap-only');
    assert.deepEqual(fs.readdirSync(rendered), ['3.avif']);
    let meta = await sharp(projected).metadata();
    assert.equal(meta.width, 1600);
    assert.equal(meta.xmp.toString('utf8'), xmp);
    fs.rmSync(rendered, { recursive: true });

    await image(1200).withXmp(xmp).avif().toFile(path.join(f.entry, '4.avif'));
    await image(1400).webp().toFile(path.join(f.entry, '4.webp'));
    run('--force');
    meta = await sharp(path.join(rendered, '4.avif')).metadata();
    assert.equal(meta.width, 1400);
    assert.equal(meta.xmp.toString('utf8'), xmp);
    assert.deepEqual(fs.readFileSync(source), original);
    assert.equal((await sharp(path.join(f.entry, '4.avif')).metadata()).width, 1200);
});

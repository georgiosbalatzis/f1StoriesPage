#!/usr/bin/env node
// Exercise the real build in a temporary copy of the current inputs (or an explicit Git revision).
// Share Git objects read-only so the copy has the same publication history.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import { PUBLIC_BLOG_ENTRIES_DIR, renderedPath } from './asset-sources.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const ref = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : undefined;
const MARKER = 'INCREMENTAL-CHECK-MARKER';
const git = (cwd, ...rest) => execFileSync('git', ['-C', cwd, ...rest], { encoding: 'utf8' });
const list = (cwd, ...options) =>
    git(cwd, 'ls-files', '-z', ...options)
        .split('\0')
        .filter(Boolean);

function npm(cwd, script) {
    const result = spawnSync('npm', ['run', '-s', script], {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` },
    });
    return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

function build(cwd) {
    const started = Date.now();
    const { ok, output } = npm(cwd, 'build:public');
    if (!ok) throw new Error(`build:public failed:\n${output.slice(-3000)}`);
    const total = /Total: \d+ posts \((\d+) built, (?:\d+ rebuilt from skipped, )?(\d+) cached[),]/.exec(output);
    if (!total) throw new Error('Article counts missing from build output');
    return {
        seconds: Math.round((Date.now() - started) / 100) / 10,
        built: Number(total[1]),
        cached: Number(total[2]),
    };
}

const hash = (root, file) => {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) return null;
    const bytes = fs.lstatSync(full).isSymbolicLink() ? fs.readlinkSync(full) : fs.readFileSync(full);
    return crypto.createHash('sha256').update(bytes).digest('hex');
};
const changed = (before, after) =>
    [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file));
const snapshot = (root, files) => new Map(files.map(file => [file, hash(root, file)]));
const treeState = root =>
    snapshot(
        root,
        fs
            .readdirSync(root, { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile())
            .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
    );
const distState = cwd => treeState(path.join(cwd, 'dist'));
const indexIds = root =>
    JSON.parse(fs.readFileSync(path.join(root, 'blog-module/blog-index-data.json'), 'utf8')).p.map(([id]) => id);
const pageState = cwd => {
    const dir = renderedPath(cwd, PUBLIC_BLOG_ENTRIES_DIR);
    return snapshot(
        dir,
        fs
            .readdirSync(dir)
            .map(id => `${id}/article.html`)
            .filter(file => fs.existsSync(path.join(dir, file)))
    );
};

function prepareCopy(tree, work, commit) {
    let inputs;
    if (ref) {
        const archive = path.join(work, 'inputs.tar');
        git(ROOT, 'archive', '--output', archive, commit);
        execFileSync('tar', ['-xf', archive, '-C', tree]);
        inputs = git(ROOT, 'ls-tree', '-r', '-z', '--name-only', commit).split('\0').filter(Boolean);
    } else {
        inputs = [...new Set(list(ROOT, '--cached', '--others', '--exclude-standard'))];
        for (const file of inputs) {
            const from = path.join(ROOT, file);
            if (!fs.existsSync(from)) continue;
            const to = path.join(tree, file);
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.cpSync(from, to, { verbatimSymlinks: true });
        }
    }
    const gitDir = path.join(tree, '.git');
    fs.mkdirSync(path.join(gitDir, 'refs'), { recursive: true });
    fs.mkdirSync(path.join(gitDir, 'objects/info'), { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), `${commit}\n`);
    const objects = git(ROOT, 'rev-parse', '--path-format=absolute', '--git-path', 'objects').trim();
    fs.writeFileSync(path.join(gitDir, 'objects/info/alternates'), `${objects}\n`);
    const shallow = git(ROOT, 'rev-parse', '--path-format=absolute', '--git-path', 'shallow').trim();
    if (fs.existsSync(shallow)) fs.copyFileSync(shallow, path.join(gitDir, 'shallow'));
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tree, 'node_modules'), 'dir');
    const images = path.join(ROOT, '.build/public-images');
    if (fs.existsSync(images)) fs.cpSync(images, path.join(tree, '.build/public-images'), { recursive: true });
    return inputs;
}

function pickArticle(cwd) {
    const entries = path.join(cwd, 'content/articles');
    for (const id of fs.readdirSync(entries).sort()) {
        const file = path.join(entries, id, 'source.txt');
        if (!fs.existsSync(file)) continue;
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        const start = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 3;
        const line = lines.findIndex((text, index) => index > start && /^[\p{L}][^<>#[\]|*_`]{120,}[.;]$/u.test(text));
        if (line > 0) return { id, file, line, lines };
    }
    throw new Error('no editable source-backed article found');
}

function writeDocx(file, image) {
    const zip = new AdmZip();
    zip.addFile(
        '[Content_Types].xml',
        Buffer.from(
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
        )
    );
    zip.addFile(
        '_rels/.rels',
        Buffer.from(
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
        )
    );
    const paragraphs = [
        '---',
        'title: Document image fixture',
        'excerpt: A fixture for rebuilding an article from a document with an embedded image.',
        '---',
        'A document with an embedded image.',
    ];
    const body = paragraphs.map(text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
    zip.addFile(
        'word/document.xml',
        Buffer.from(
            `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
        )
    );
    zip.addFile('word/media/image.png', image);
    zip.writeZip(file);
}

const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'f1s-incremental-check-')));
const tree = path.join(work, 'tree');
const report = { ref: ref ?? 'working tree', commit: '', cold: null, warm: null, edit: null, problems: [] };
try {
    const commit = git(ROOT, 'rev-parse', ref ?? 'HEAD').trim();
    report.commit = commit.slice(0, 9);
    fs.mkdirSync(tree);
    const inputs = prepareCopy(tree, work, commit);
    const sources = () => snapshot(tree, [...new Set([...inputs, ...list(tree, '--others', '--exclude-standard')])]);
    const before = sources();

    report.cold = build(tree);
    report.cold.changedInputs = changed(before, sources());
    if (report.cold.changedInputs.length) report.problems.push('the cold build changed source files');
    const publicFiles = distState(tree);
    const pages = pageState(tree);

    const orphan = 'privacy/withdrawn.html';
    fs.copyFileSync(renderedPath(tree, '404.html'), renderedPath(tree, orphan));
    report.warm = build(tree);
    report.warm.changedDist = changed(publicFiles, distState(tree));
    report.warm.orphanRemoved =
        !fs.existsSync(renderedPath(tree, orphan)) && !fs.existsSync(path.join(tree, 'dist', orphan));
    if (!report.warm.orphanRemoved) report.problems.push('a seeded rendered privacy page survived the public build');
    if (report.warm.built !== 0) report.problems.push(`warm build rebuilt ${report.warm.built} articles`);
    if (report.warm.changedDist.length || changed(before, sources()).length)
        report.problems.push('the warm build changed source files or its public output');

    report.standalone = [];
    for (const run of [1, 2]) {
        const blog = npm(tree, 'build:blog');
        const validate = npm(tree, 'entities:validate');
        const changedPages = changed(pages, pageState(tree));
        report.standalone.push({ run, buildOk: blog.ok, evidenceOk: validate.ok, changedPages });
        if (!blog.ok)
            report.problems.push(
                `standalone build:blog ${run} failed: ${blog.output.match(/Error: .*/)?.[0] || blog.output.slice(-300)}`
            );
        if (!validate.ok)
            report.problems.push(
                `entities:validate after standalone build:blog ${run} failed: ${validate.output.match(/Error: .*/)?.[0] || ''}`
            );
        if (changedPages.length || changed(before, sources()).length)
            report.problems.push(`standalone build:blog ${run} changed source files or article pages`);
    }
    build(tree);
    if (changed(publicFiles, distState(tree)).length || changed(before, sources()).length)
        report.problems.push('build:public after standalone builds did not reproduce the same output');

    const { id, file, line, lines } = pickArticle(tree);
    lines[line] = lines[line].replace(/([.;])$/, ` ${MARKER}$1`);
    fs.writeFileSync(file, lines.join('\n'));
    const rel = `${PUBLIC_BLOG_ENTRIES_DIR}/${id}/article.html`;
    const page = renderedPath(tree, rel);
    const later = new Date(fs.statSync(file).mtimeMs + 60_000);
    fs.utimesSync(page, later, later);

    report.edit = { article: id, line: line + 1, ...build(tree) };
    report.edit.markerInPage = fs.readFileSync(page, 'utf8').includes(MARKER);
    report.edit.markerInDist = fs.readFileSync(path.join(tree, 'dist', rel), 'utf8').includes(MARKER);
    report.edit.changed = changed(before, sources());
    if (!report.edit.markerInPage || !report.edit.markerInDist)
        report.problems.push(`the edited source of ${id} did not reach rendered HTML and dist/`);
    if (report.edit.changed.length !== 1 || report.edit.changed[0] !== path.relative(tree, file))
        report.problems.push('the edited build changed files beyond the fixture edit');

    const articles = path.join(tree, 'content/articles');
    const imageId = '20261202-99W';
    const imageEntry = path.join(articles, imageId);
    fs.mkdirSync(imageEntry);
    const links = ['/race-desk/gp/2026-mexican-gp/', '/authors/f1-stories/'];
    const fixtureSource = fs.readFileSync(path.join(articles, '20261203W/source.txt'), 'utf8');
    fs.writeFileSync(
        path.join(imageEntry, 'source.txt'),
        fixtureSource +
            '\n\n' +
            links.map((url, index) => `[Destination ${index + 1}](${url})`).join('\n\n') +
            '\n\nEMBED:result.html\n'
    );
    const widget = path.join(imageEntry, 'embeds', 'result.html');
    fs.mkdirSync(path.dirname(widget));
    fs.writeFileSync(widget, '<div data-f1s-raw-widget>PreviousWidgetText</div>');
    const docxId = '20201130-98W';
    const docxEntry = path.join(articles, docxId);
    fs.mkdirSync(docxEntry);
    fs.copyFileSync(path.join(articles, '20261203W/1.webp'), path.join(docxEntry, '1.webp'));
    const embeddedImage = await sharp({ create: { width: 900, height: 100, channels: 3, background: 'green' } })
        .png()
        .toBuffer();
    writeDocx(path.join(docxEntry, 'source.docx'), embeddedImage);
    const original = path.join(imageEntry, '1.jpg');
    const jpeg = color =>
        sharp({ create: { width: 850, height: 480, channels: 3, background: color } })
            .jpeg()
            .toFile(original);
    await jpeg('red');
    const rendered = renderedPath(tree, '');
    const dist = path.join(tree, 'dist');
    const ties = root => indexIds(root).filter(id => id.startsWith('20250425'));
    const originalOrder = ties(dist);
    if (originalOrder.length < 2 || originalOrder[0] !== '20250425J') throw new Error('archive tie fixture is missing');
    fs.writeFileSync(
        path.join(articles, '20250425J', 'source.txt'),
        '---\ntitle: Restored source fixture\n---\n\nRestored editorial text.\n'
    );
    for (const dir of ['authors', 'race-desk/gp'])
        fs.rmSync(path.join(rendered, dir), { recursive: true, force: true });
    build(tree);
    const fixturePage = root =>
        fs.readFileSync(path.join(root, PUBLIC_BLOG_ENTRIES_DIR, imageId, 'article.html'), 'utf8');
    report.coldLinks = links.every(url =>
        [rendered, dist].every(
            root => fixturePage(root).includes(`href="${url}"`) && fs.existsSync(path.join(root, url, 'index.html'))
        )
    );
    report.restoredSourceOrder = [rendered, dist].every(
        root => JSON.stringify(ties(root)) === JSON.stringify(originalOrder)
    );
    if (!report.coldLinks) report.problems.push('cold article links to GP and author pages did not publish');
    if (!report.restoredSourceOrder)
        report.problems.push('restoring the source of 20250425J changed its archive order');
    if (![rendered, dist].every(root => fixturePage(root).includes('PreviousWidgetText'))) {
        report.problems.push('the initial widget did not render');
    }
    fs.writeFileSync(widget, '<div data-f1s-raw-widget>CurrentWidgetText</div>');
    build(tree);
    report.widgetEdit = [rendered, dist].every(
        root => fixturePage(root).includes('CurrentWidgetText') && !fixturePage(root).includes('PreviousWidgetText')
    );
    if (!report.widgetEdit) report.problems.push('the edited widget did not replace the original widget');
    const image = `${PUBLIC_BLOG_ENTRIES_DIR}/${imageId}/1.webp`;
    const card = `${PUBLIC_BLOG_ENTRIES_DIR}/${imageId}/1-card.webp`;
    const red = [hash(rendered, image), hash(rendered, card)];
    const { atime, mtime } = fs.statSync(original);
    await jpeg('blue');
    fs.utimesSync(original, atime, mtime);

    const withdrawn = ['20261201W', '20261203W'];
    fs.unlinkSync(path.join(articles, withdrawn[0], 'source.txt'));
    fs.rmSync(path.join(articles, withdrawn[1]), { recursive: true });
    const redirect = 'ghostcar/index.html';
    const shell = path.join(tree, 'site', redirect);
    fs.writeFileSync(shell, fs.readFileSync(shell, 'utf8').replace('Ghost Car | F1 Stories', MARKER));
    build(tree);
    for (const root of [rendered, dist]) {
        const label = path.relative(tree, root);
        for (const [i, relPath] of [image, card].entries()) {
            if (!red[i] || !hash(root, relPath) || hash(root, relPath) === red[i])
                report.problems.push(`${label}: stale image ${relPath}`);
        }
        const index = JSON.parse(fs.readFileSync(path.join(root, 'blog-module/blog-index-data.json'), 'utf8'));
        for (const removed of withdrawn) {
            if (
                index.p.some(([postId]) => postId === removed) ||
                fs.existsSync(path.join(root, PUBLIC_BLOG_ENTRIES_DIR, removed))
            ) {
                report.problems.push(`${label}: withdrawn article ${removed} still exists`);
            }
        }
        if (!fs.readFileSync(path.join(root, redirect), 'utf8').includes(MARKER))
            report.problems.push(`${label}: redirect edit was lost`);
    }
    fs.unlinkSync(widget);
    build(tree);
    report.widgetDeletion = [rendered, dist].every(
        root => fixturePage(root).includes('Embed file not found') && !fixturePage(root).includes('CurrentWidgetText')
    );
    if (!report.widgetDeletion) report.problems.push('the deleted widget remained in the article');
    const warmArtifacts = [treeState(rendered), treeState(dist)];
    const cache = path.join(tree, '.build/article-variants');
    const cacheState = () => {
        const files = treeState(cache);
        for (const [name, digest] of files) files.set(name, `${digest}:${fs.statSync(path.join(cache, name)).ino}`);
        return files;
    };
    const variants = cacheState();
    const digests = new Set([...variants.values()].map(value => value.split(':')[0]));
    const restoredImages = [
        ...['1.webp', '1.avif'].map(name => `${PUBLIC_BLOG_ENTRIES_DIR}/${imageId}/${name}`),
        ...['3.webp', '3.avif', '3-sm.webp', '3-sm.avif'].map(name => `${PUBLIC_BLOG_ENTRIES_DIR}/${docxId}/${name}`),
    ];
    for (const file of restoredImages) {
        if (!digests.has(hash(rendered, file))) report.problems.push(`no encoded cache object for ${file}`);
    }
    for (const rel of [
        '.build/rendered',
        '.build/assets',
        '.build/article-builds',
        '.build/blog-source-cache.json',
        '.build/blog-data.json',
        'dist',
    ]) {
        fs.rmSync(path.join(tree, rel), { recursive: true, force: true });
    }
    report.restoreOnly = build(tree);
    report.restoreOnly.reused = restoredImages.filter(file => digests.has(hash(rendered, file))).length;
    report.restoreOnly.changedObjects = changed(variants, cacheState());
    if (
        report.restoreOnly.reused !== restoredImages.length ||
        report.restoreOnly.changedObjects.length ||
        changed(warmArtifacts[0], treeState(rendered)).length ||
        changed(warmArtifacts[1], treeState(dist)).length
    ) {
        report.problems.push(
            'restoring only encoded objects did not reproduce all hero and DOCX variants and artifacts'
        );
    }
    for (const rel of [
        '.build/rendered',
        '.build/assets',
        '.build/article-builds',
        '.build/article-variants',
        'dist',
    ]) {
        fs.rmSync(path.join(tree, rel), { recursive: true, force: true });
    }
    build(tree);
    report.staleOutput = {
        changedRendered: changed(warmArtifacts[0], treeState(rendered)),
        changedDist: changed(warmArtifacts[1], treeState(dist)),
    };
    if (report.staleOutput.changedRendered.length || report.staleOutput.changedDist.length)
        report.problems.push('warm and cold outputs differ after editing media, sources and a redirect');
} catch (error) {
    report.problems.push(error.message);
} finally {
    if (args.includes('--keep')) report.kept = tree;
    else fs.rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify(report, null, 2));
process.exitCode = Number(report.problems.length > 0);

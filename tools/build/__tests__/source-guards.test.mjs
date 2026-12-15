import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const buildGuard = 'tools/build/generated-drift-guard.mjs';
const staticGuard = 'tools/qa/static-source-guard.mjs';
const pagesGuard = 'tools/build/pages-source-guard.mjs';
const retiredInputs = ['tools/build/derived-source-paths.mjs', 'tools/blog/article-inputs.js'];

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-source-guards-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    const write = (file, contents) => {
        const target = path.join(repo, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, contents);
    };
    const copy = (...files) => {
        for (const file of files) write(file, fs.readFileSync(path.join(root, file)));
    };
    const remove = file => fs.unlinkSync(path.join(repo, file));
    const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' });
    const guard = (script, expected, ...args) => {
        const result = run(script, ...args);
        assert.equal(result.status, expected, result.stderr || result.stdout);
        return result.stderr;
    };
    const recordHead = (...files) => {
        git('add', '--', ...files);
        const commit = git(
            '-c',
            'user.name=Source guard test',
            '-c',
            'user.email=test@example.invalid',
            'commit-tree',
            git('write-tree'),
            '-m',
            'fixture sources'
        );
        git('update-ref', '--no-deref', 'HEAD', commit);
    };
    git('init', '-q');
    return { dir, repo, git, write, copy, remove, run, guard, recordHead };
}

test('the HEAD guard accepts ignored outputs and catches any tracked or untracked source change', t => {
    const f = fixture(t);
    f.copy(buildGuard, ...retiredInputs);
    f.write('.gitignore', '/.build/\n/dist/\n');
    f.write('config/input.txt', 'original\n');
    f.recordHead('.');
    f.write('.build/rendered/index.html', 'rendered\n');
    f.write('dist/index.html', 'public\n');
    f.guard(buildGuard, 0);

    const dirtyBuild = path.join(f.dir, 'dirty-build.mjs');
    fs.writeFileSync(
        dirtyBuild,
        "import fs from 'node:fs'; fs.writeFileSync('config/input.txt', 'build overwrote source');\n"
    );
    assert.equal(f.run(dirtyBuild).status, 0);
    assert.match(f.guard(buildGuard, 1), / M config\/input\.txt/);
    f.git('add', '--', 'config/input.txt');
    assert.match(f.guard(buildGuard, 1), /M {2}config\/input\.txt/);

    f.remove('config/input.txt');
    f.write('other/nested/output.json', '{}\n');
    const errors = f.guard(buildGuard, 1);
    assert.match(errors, /MD config\/input\.txt/);
    assert.match(errors, /\?\? other\/nested\/output\.json/);
});

test('the local guard compares bytes across existing edits, deletions and untracked paths', t => {
    const f = fixture(t);
    const snapshot = path.join(f.dir, 'source.json');
    f.copy(buildGuard, ...retiredInputs);
    f.write('.gitignore', '/.build/\n');
    f.write('source.txt', 'committed source');
    f.write('retired.txt', 'committed retired output');
    f.recordHead('.');
    f.write('source.txt', 'local content');
    f.remove('retired.txt');
    f.write('new folder/untracked.txt', 'local draft');

    f.guard(buildGuard, 0, '--snapshot', snapshot);
    f.write('.build/rendered/index.html', 'rendered\n');
    f.guard(buildGuard, 0, '--compare', snapshot);

    f.write('source.txt', 'build content');
    f.write('new folder/untracked.txt', 'changed draft');
    f.write('retired.txt', 'regenerated output');
    f.write('new folder/new.json', '{}');
    const errors = f.guard(buildGuard, 1, '--compare', snapshot);
    for (const file of ['source.txt', 'new folder/untracked.txt', 'retired.txt', 'new folder/new.json']) {
        assert.ok(errors.includes(JSON.stringify(file)), errors);
    }
});

test('a build that writes ignored retired outputs fails both read-only checks', t => {
    const f = fixture(t);
    const snapshot = path.join(f.dir, 'source.json');
    const retired = [
        'site/sitemap.xml',
        'site/images/sponsors/normalized/test.webp',
        'content/articles/current/article.html',
    ];
    f.copy(buildGuard, ...retiredInputs);
    f.write('.gitignore', '/.build/\n/dist/\n' + retired.map(file => '/' + file).join('\n') + '\n');
    f.write('content/articles/current/source.txt', 'text');
    f.write('content/articles/legacy/article.html', 'authored HTML');
    f.recordHead('.');
    f.guard(buildGuard, 0, '--snapshot', snapshot);
    f.write('.build/rendered/sitemap.xml', '<urlset/>');
    f.write('dist/sitemap.xml', '<urlset/>');
    for (const file of retired) f.write(file, 'stray build output');
    assert.equal(f.git('status', '--porcelain'), '');
    for (const args of [[], ['--compare', snapshot]]) {
        const errors = f.guard(buildGuard, 1, ...args);
        for (const file of retired) assert.ok(errors.includes(file), errors);
    }
});

test('the static guard permits legacy HTML and absent indexed output, and catches regenerated paths', t => {
    const f = fixture(t);
    f.copy(staticGuard, 'tools/build/security-policy.mjs', ...retiredInputs);
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(f.repo, 'node_modules'), 'dir');
    const authored = [
        'site/blog-module/blog/index.html',
        'site/authors/index.html',
        'site/blog-module/blog/template.html',
        'content/articles/legacy/article.html',
    ];
    const derived = [
        'site/feed.xml',
        'site/sitemap.xml',
        'content/blog-source-cache.json',
        '.build/blog-source-cache.json',
        '.build/rendered/index.html',
        'site/blog-module/blog-index-data.json',
        'site/blog-module/home-latest.json',
        'site/blog-module/search-destinations.json',
        'site/standings/core/race-desk-links.generated.js',
        'site/blog-module/blog/archive/2026/12/index.html',
        'site/blog-module/blog/section/f1/page/2/index.html',
        'site/blog-module/blog/entities/drivers/example/index.html',
        'site/blog-module/blog/collections/example/index.html',
        'site/blog-module/blog/briefing/example/index.html',
        'site/race-desk/gp/2026-test/index.html',
        'site/authors/example/index.html',
        'content/articles/text/article.html',
        'content/articles/word/article.html',
        'site/images/sponsors/normalized/test.webp',
    ];
    for (const file of [...authored, ...derived]) f.write(file, '\n');
    f.write('content/articles/text/source.txt', 'text');
    f.write('content/articles/word/article.DOCX', 'document');
    f.recordHead('site', 'content', '.build');
    for (const file of derived) f.remove(file);
    f.guard(staticGuard, 0);

    for (const file of derived) f.write(file, '\n');
    const errors = f.guard(staticGuard, 1);
    for (const file of derived) assert.ok(errors.includes(file), errors);
    for (const file of authored) assert.ok(!errors.includes(file), errors);
});

test('the Pages guard rejects a blog publisher, extra write access and a missing merge deployment', t => {
    const f = fixture(t);
    const maintenance = '.github/workflows/publish-blog.yml';
    const author = '.github/workflows/auto-publish-author-pr.yml';
    f.copy(
        pagesGuard,
        maintenance,
        author,
        'package.json',
        '.github/workflows/deploy-pages.yml',
        '.github/actions/build-pages/action.yml',
        'tools/build/public-artifact.mjs',
        'tools/build/validate-public-artifact.mjs',
        'site/generate.html',
        'site/housekeeping.html'
    );
    f.guard(pagesGuard, 0);

    const original = fs.readFileSync(path.join(root, maintenance), 'utf8');
    f.write(maintenance, original + '\n  publish_blog:\n    permissions:\n      contents: write\n');
    const errors = f.guard(pagesGuard, 1);
    assert.match(errors, /blog artifacts must only be generated for deployment/);
    assert.match(errors, /only publish_data may have contents: write/);
    f.copy(maintenance);

    const originalAuthor = fs.readFileSync(path.join(root, author), 'utf8');
    f.write(
        author,
        originalAuthor.replace(
            'uses: ./.github/workflows/deploy-pages.yml',
            'uses: ./.github/workflows/publish-blog.yml'
        )
    );
    assert.match(f.guard(pagesGuard, 1), /automatic merges must call Deploy Pages/);
});

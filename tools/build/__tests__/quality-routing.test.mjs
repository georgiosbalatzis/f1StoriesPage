import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const classifier = fileURLToPath(new URL('../classify-quality.mjs', import.meta.url));
const workflow = fs.readFileSync(new URL('../../../.github/workflows/quality.yml', import.meta.url), 'utf8');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-quality-routing-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    const git = (...args) => {
        const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    const write = (file, contents = 'fixture\n') => {
        const target = path.join(repo, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, contents);
    };
    const commit = () => {
        git('add', '-A');
        git('-c', 'user.name=Quality test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
        return git('rev-parse', 'HEAD');
    };
    git('init', '-q');
    write('README.md');
    write('content/articles/entry/source.txt');
    const base = commit();
    const output = path.join(root, 'output');
    const classify = (env = {}, cwd = repo, existingMerge = false) => {
        const head = git('rev-parse', 'HEAD');
        if (!existingMerge) {
            // Model GitHub's tested merge without changing the PR's file tree.
            const merge = git(
                '-c',
                'user.name=Quality test',
                '-c',
                'user.email=test@example.invalid',
                'commit-tree',
                `${head}^{tree}`,
                '-p',
                base,
                '-p',
                head,
                '-m',
                'tested merge'
            );
            git('update-ref', '--no-deref', 'HEAD', merge);
        }
        fs.writeFileSync(output, '');
        const result = spawnSync(process.execPath, [classifier], {
            cwd,
            encoding: 'utf8',
            env: {
                ...process.env,
                GITHUB_EVENT_NAME: 'pull_request',
                PR_HEAD_SHA: head,
                GITHUB_OUTPUT: output,
                ...env,
            },
        });
        if (!existingMerge) git('update-ref', '--no-deref', 'HEAD', head);
        assert.equal(result.status, 0, result.stderr);
        return fs.readFileSync(output, 'utf8').trim();
    };
    return { root, repo, git, write, commit, base, classify };
}

test('article-only PRs use content checks on scheduled, author and ordinary branches', t => {
    const f = fixture(t);
    f.write('content/articles/new/source.txt', 'new article\n');
    f.write('content/articles/new/hero.webp', Buffer.from([0, 1, 255]));
    f.commit();
    for (const branch of [
        'author/blog/new',
        'author/import/new',
        'author/delete/new',
        'author/edit/new',
        'editorial/new',
    ]) {
        assert.equal(f.classify({ GITHUB_HEAD_REF: branch }), 'content_only=true\nmode=ARTICLE_FAST_PATH', branch);
    }
});

test('mixed changes and integration-pinned articles require full checks even on author branches', t => {
    const f = fixture(t);
    for (const file of [
        'package.json',
        'package-lock.json',
        'site/scripts/author/generate-page.js',
        'site/blog-module/blog/template.html',
        '.github/workflows/quality.yml',
        'README.md',
        'content/articles/20260329G/source.txt',
        'content/articles/20261012W/source.txt',
    ]) {
        f.git('reset', '--hard', f.base);
        f.write('content/articles/entry/source.txt', 'edited article\n');
        f.write(file, 'changed code or configuration\n');
        f.commit();
        for (const branch of ['author/blog/edit']) {
            assert.equal(
                f.classify({ GITHUB_HEAD_REF: branch }),
                'content_only=false\nmode=FULL_RELEASE',
                `${branch}: ${file}`
            );
        }
    }
});

test('article deletions and renames within entries use content checks', t => {
    const f = fixture(t);
    f.git('mv', 'content/articles/entry/source.txt', 'content/articles/entry/renamed.txt');
    f.commit();
    assert.equal(f.classify(), 'content_only=true\nmode=ARTICLE_FAST_PATH');
    fs.unlinkSync(path.join(f.repo, 'content/articles/entry/renamed.txt'));
    f.commit();
    assert.equal(f.classify(), 'content_only=true\nmode=ARTICLE_FAST_PATH');
});

test('renames crossing the content boundary require full checks in both directions', t => {
    const f = fixture(t);
    f.git('mv', 'README.md', 'content/articles/entry/imported.txt');
    f.commit();
    assert.equal(f.classify(), 'content_only=false\nmode=FULL_RELEASE');
    f.git('reset', '--hard', f.base);
    f.git('mv', 'content/articles/entry/source.txt', 'exported.txt');
    f.commit();
    assert.equal(f.classify(), 'content_only=false\nmode=FULL_RELEASE');
});

test('classification preserves unusual filenames instead of splitting them into fake paths', t => {
    const f = fixture(t);
    f.write('content/articles/entry/space tab\tline\nbreak.txt');
    f.commit();
    assert.equal(f.classify(), 'content_only=true\nmode=ARTICLE_FAST_PATH');
    f.write('scripts/not-content\ncontent/articles/fake.txt');
    f.commit();
    assert.equal(f.classify(), 'content_only=false\nmode=FULL_RELEASE');
});

test('new code on main does not turn an unchanged article-only PR into a mixed PR', t => {
    const f = fixture(t);
    f.git('checkout', '-b', 'article');
    f.write('content/articles/entry/source.txt', 'edited article\n');
    const head = f.commit();
    f.git('checkout', '-b', 'new-main', f.base);
    f.write('scripts/new-runtime.js', 'new runtime\n');
    f.commit();
    // Checkout the synthetic merge just as pull_request checkout does.
    f.git('-c', 'user.name=Quality test', '-c', 'user.email=test@example.invalid', 'merge', '--no-edit', 'article');
    assert.equal(f.classify({ PR_HEAD_SHA: head }, f.repo, true), 'content_only=true\nmode=ARTICLE_FAST_PATH');
});

test('large diffs cannot hide a code change behind a changed-file limit', t => {
    const f = fixture(t);
    for (let i = 0; i < 3010; i++) f.write(`content/articles/import/${i}.txt`);
    f.write('scripts/zzz-runtime.js');
    f.commit();
    assert.equal(f.classify(), 'content_only=false\nmode=FULL_RELEASE');
});

test('manual runs, empty diffs and unavailable comparisons fall back to full checks', t => {
    const f = fixture(t);
    f.git(
        '-c',
        'user.name=Quality test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'empty PR'
    );
    assert.equal(f.classify(), 'content_only=false\nmode=FULL_RELEASE');
    f.write('content/articles/entry/source.txt', 'edited article\n');
    f.commit();
    for (const env of [
        { GITHUB_EVENT_NAME: 'workflow_dispatch' },
        { PR_HEAD_SHA: '' },
        { PR_HEAD_SHA: '--help' },
        { PR_HEAD_SHA: 'f'.repeat(40) },
    ])
        assert.equal(f.classify(env), 'content_only=false\nmode=FULL_RELEASE');
    assert.equal(f.classify({}, f.root), 'content_only=false\nmode=FULL_RELEASE');
    assert.equal(f.classify({}, f.repo, true), 'content_only=false\nmode=FULL_RELEASE');
});

test('full history classifies content while missing parents fall back to full checks', t => {
    const f = fixture(t);
    f.write('content/articles/entry/source.txt', 'edited article\n');
    const head = f.commit();
    const merge = f.git(
        '-c',
        'user.name=Quality test',
        '-c',
        'user.email=test@example.invalid',
        'commit-tree',
        `${head}^{tree}`,
        '-p',
        f.base,
        '-p',
        head,
        '-m',
        'tested merge'
    );
    f.git('update-ref', 'refs/heads/ci', merge);
    for (const depth of [0, 1]) {
        const clone = path.join(f.root, `depth-${depth}`);
        const depthArgs = depth ? ['--depth', String(depth)] : [];
        f.git('clone', '--quiet', '--branch', 'ci', ...depthArgs, pathToFileURL(f.repo).href, clone);
        assert.equal(
            f.classify({ PR_HEAD_SHA: head }, clone, true),
            `content_only=${depth === 0}\nmode=${depth === 0 ? 'ARTICLE_FAST_PATH' : 'FULL_RELEASE'}`
        );
    }
});

const jobs = '\n' + workflow.split('\njobs:\n')[1];
const jobIds = [...jobs.matchAll(/\n {2}([a-z_]+):\n/g)].map(m => m[1]);
const job = id => jobs.split(`\n  ${id}:\n`)[1].split(/\n {2}[a-z_]+:\n/)[0];
function step(jobId, name) {
    const body = job(jobId).split(`      - name: ${name}\n`)[1];
    assert.ok(body, `${jobId}: step "${name}" missing`);
    return body.split(/\n {6}- /)[0];
}
const runsFor = (jobId, name, contentOnly) => {
    const condition = step(jobId, name).match(/if: \$\{\{(.*?)\}\}/);
    if (!condition) return true;
    return new Function('steps', `return (${condition[1]});`)({ changes: { outputs: { content_only: contentOnly } } });
};

test('Quality gates reports one conclusion that requires every suite job', () => {
    const gates = job('gates');
    assert.match(gates, /^ {4}name: Quality gates$/m);
    assert.match(gates, /^ {4}if: \$\{\{ always\(\) \}\}$/m);
    const suites = jobIds.filter(id => id !== 'gates');
    assert.deepEqual(suites, ['modules', 'artifact', 'browser']);
    assert.equal(gates.match(/^ {4}needs: \[(.*)\]$/m)[1], suites.join(', '));
    assert.equal((workflow.match(/name: Quality gates/g) || []).length, 1);
    const script = gates
        .split('        run: |\n')[1]
        .split('\n')
        .map(line => line.slice(10))
        .join('\n');
    const gate = needs =>
        spawnSync('bash', ['-e', '-c', script], {
            encoding: 'utf8',
            env: { ...process.env, NEEDS: typeof needs === 'string' ? needs : JSON.stringify(needs) },
        }).status;
    const all = result => Object.fromEntries(suites.map(id => [id, { result }]));
    assert.equal(gate(all('success')), 0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
        for (const id of suites) assert.notEqual(gate({ ...all('success'), [id]: { result } }), 0, `${id}: ${result}`);
    }
    const { browser, ...missing } = all('success');
    assert.notEqual(gate(missing), 0, 'a missing suite job cannot pass');
    // Malformed shapes: an array, an unrelated job standing in for a suite, extra documents, invalid JSON.
    assert.notEqual(gate(Object.values(all('success'))), 0, 'array');
    assert.notEqual(gate({ ...missing, other: { result: 'success' } }), 0, 'renamed job');
    assert.notEqual(gate(`${JSON.stringify(all('success'))}\n${JSON.stringify(all('failure'))}`), 0, 'two documents');
    assert.notEqual(gate('{'), 0, 'invalid JSON');
});

test('every suite job builds before testing; only full checks run packaging gates and browsers', () => {
    assert.doesNotMatch(workflow, /github.head_ref|startsWith\(|I-06D/);
    for (const id of ['modules', 'artifact', 'browser']) {
        assert.match(step(id, 'Checkout'), /fetch-depth: 0/);
        assert.match(step(id, 'Checkout'), /filter: blob:none/);
        assert.match(step(id, 'Classify changed files'), /run: node tools\/build\/classify-quality.mjs/);
        // Each suite sees the built tree (bundles, indexes, stamped HTML, dist/) it saw in the single job.
        const body = job(id);
        const build = body.indexOf('run: npm run build:public');
        assert.ok(build > 0, `${id}: builds`);
        const restore = body.indexOf('uses: ./.github/actions/restore-article-images');
        assert.ok(restore > 0 && restore < build, `${id}: restores images before building`);
        const runs = [...body.matchAll(/\n {8}run: (.*)/g)].map(m => [m.index, m[1]]);
        for (const [at, command] of runs) {
            if (!/classify-quality|build:public/.test(command))
                assert.ok(at > build, `${id}: "${command}" runs before the build`);
        }
    }
    const always = {
        modules: [
            'Build public artifact',
            'Run standings module tests',
            'Run countdown schedule tests',
            'Run security policy tests',
            'Run aggregate deployment gate tests',
            'Run tablet CLS guard tests',
            'Run article-dependent author tests',
            'Run publishing regression tests',
        ],
        artifact: [
            'Build public artifact',
            'Check that the build left sources unchanged',
            'Run static source guard',
            'Verify asset size budgets',
            'Verify generated editorial media',
            'Run blog module tests',
            'Verify next-race countdown',
        ],
    };
    const full = {
        modules: [
            'Run race desk contract tests',
            'Run visual focus capture regression',
            'Run dashboard snapshot tests (synthetic data and generated keys only, no network)',
            'Run author module tests',
            'Run consent and RUM regressions',
            'Verify Race Desk navigation and offline URL compatibility',
        ],
        artifact: [
            'Verify release media and primary domain',
            'Audit runtime dependencies',
            'Verify static Grand Prix pilot pages',
        ],
        browser: [
            'Setup dependencies for browser regressions',
            'Restore optimized article images',
            'Build public artifact for browser regressions',
            'Run Edition discovery regression',
            'Run tablet CLS regression (both themes, edition font swap)',
        ],
    };
    for (const contentOnly of ['true', 'false', undefined]) {
        for (const [id, names] of Object.entries(always)) {
            for (const name of names) assert.equal(runsFor(id, name, contentOnly), true, `${id}: ${name}`);
        }
        for (const [id, names] of Object.entries(full)) {
            for (const name of names)
                assert.equal(runsFor(id, name, contentOnly), contentOnly !== 'true', `${id}: ${name}`);
        }
    }
    assert.match(step('modules', 'Run publishing regression tests'), /quality-routing.test.mjs/);
    assert.match(step('artifact', 'Check that the build left sources unchanged'), /npm run build:check/);
    assert.match(step('artifact', 'Verify generated editorial media'), /--root=dist/);
    assert.match(step('artifact', 'Verify next-race countdown'), /--root=dist/);
});

test('author steps cover each test once, with article-dependent checks always enabled', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const command = step => step.match(/run: node --test (.*)/)[1];
    const list = script =>
        spawnSync('bash', ['-c', `printf '%s\n' ${script}`], { cwd: root, encoding: 'utf8' })
            .stdout.trim()
            .split('\n');
    const article = list(command(step('modules', 'Run article-dependent author tests')));
    const script = step('modules', 'Run author module tests')
        .split('        run: |\n')[1]
        .split('\n')
        .map(line => line.slice(10))
        .join('\n');
    const full = spawnSync('bash', ['-c', script.replace('node --test', `printf '%s\\n'`)], {
        cwd: root,
        encoding: 'utf8',
    })
        .stdout.trim()
        .split('\n');
    const all = list(
        JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts['test:author'].replace(
            'node --test ',
            ''
        )
    );
    assert.deepEqual([...article, ...full].sort(), [...all].sort());
    assert.ok(full.includes('tools/author/__tests__/research-browser.test.mjs'));
    assert.ok(!article.includes('tools/author/__tests__/research-browser.test.mjs'));
});

test('race desk diagnostics upload only after failure in full checks', () => {
    for (const [id, name] of [
        ['modules', 'Upload Race Desk navigation diagnostics'],
        ['artifact', 'Upload Grand Prix pilot diagnostics'],
    ]) {
        assert.match(step(id, name), /if: \$\{\{ failure\(\) && steps\.changes\.outputs\.content_only != 'true' \}\}/);
    }
});

test('PRs restore the same image cache key deployment saves, and never save one', () => {
    const restore = fs.readFileSync(
        new URL('../../../.github/actions/restore-article-images/action.yml', import.meta.url),
        'utf8'
    );
    const publisher = fs.readFileSync(
        new URL('../../../.github/actions/build-pages/action.yml', import.meta.url),
        'utf8'
    );
    const cacheKeys = text =>
        [...text.matchAll(/\n\s+path: \.build\/public-images\n\s+key: (.*)\n\s+restore-keys: \|\n\s+(.*)\n/g)].map(
            m => [m[1], m[2]]
        );
    assert.equal(cacheKeys(restore).length, 1);
    assert.deepEqual(cacheKeys(publisher), cacheKeys(restore));
    const [[key]] = cacheKeys(restore);
    assert.match(key, /'content\/articles\/\*\*\/\*\.txt'/);
    assert.match(key, /'content\/articles\/\*\*\/\*\.docx'/);
    assert.match(key, /'content\/articles\/\*\*\/article\.html'/);
    assert.doesNotMatch(
        key,
        /blog-source-cache|blog-index-data|home-latest|search-destinations|sitemap\.xml|feed\.xml/
    );
    assert.match(restore, /uses: actions\/cache\/restore@/);
    assert.doesNotMatch(workflow + restore, /actions\/cache@|actions\/cache\/save@/);
});

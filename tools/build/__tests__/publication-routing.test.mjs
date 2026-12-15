import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const maintenance = fs.readFileSync(new URL('../../../.github/workflows/publish-blog.yml', import.meta.url), 'utf8');
const pages = fs.readFileSync(new URL('../../../.github/workflows/deploy-pages.yml', import.meta.url), 'utf8');
const job = name => maintenance.split(`\n  ${name}:\n`)[1].split(/\n {2}[a-z_]+:\n/)[0];
const routeScript = job('changes')
    .split('        run: |\n')[1]
    .split('\n')
    .map(line => line.slice(10))
    .join('\n');

test('main pushes have a single deployment owner', () => {
    assert.doesNotMatch(pages, /^ {2}push:/m);
    assert.match(maintenance, /^ {2}push:\n {4}branches: \[main\]/m);
    assert.equal((maintenance.match(/uses: \.\/\.github\/workflows\/deploy-pages.yml/g) || []).length, 1);
});

test('push routing detects mixed changes, deletions and renames without overlooking large pushes', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-publish-routing-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
        path.join(bin, 'gh'),
        '#!/bin/sh\nif [ "$API_FAILURE" = true ]; then exit 1; fi\ncat "$COMPARISON_FILE"\n',
        { mode: 0o755 }
    );
    const comparison = path.join(root, 'fixture.json');
    const output = path.join(root, 'output');
    const cases = [
        { files: [{ filename: 'site/styles.css' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'content/articles/entry/source.txt' }], mode: 'ARTICLE_FAST_PATH' },
        { files: [{ filename: 'content/articles/20260329G/source.txt' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'content/articles/20261012W/source.txt' }], mode: 'FULL_RELEASE' },
        {
            files: [{ filename: 'site/styles.css' }, { filename: 'site/blog-module/blog/template.html' }],
            mode: 'FULL_RELEASE',
        },
        {
            files: [{ filename: 'content/articles/deleted/article.html', status: 'removed' }],
            mode: 'ARTICLE_FAST_PATH',
        },
        {
            files: [{ filename: 'archive/source.txt', previous_filename: 'content/articles/moved/source.txt' }],
            mode: 'FULL_RELEASE',
        },
        { files: [{ filename: 'tools/blog/blog-processor.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'tools/blog/index.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'tools/blog/publish-order.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'tools/blog/__tests__/publish-order.test.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'site/blog-module/taxonomy.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'site/blog-module/taxonomy.min.js' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: 'config/editorial/editorial-selection.json' }], mode: 'FULL_RELEASE' },
        { files: [{ filename: '.github/workflows/publish-blog.yml' }], mode: 'FULL_RELEASE' },
        { files: Array.from({ length: 300 }, (_, i) => ({ filename: `docs/${i}.md` })), mode: 'FULL_RELEASE' },
        {
            files: Array.from({ length: 300 }, (_, i) => ({ filename: `content/articles/entry/${i}.webp` })),
            mode: 'FULL_RELEASE',
        },
        { files: [], apiFailure: true, mode: 'FULL_RELEASE' },
        { files: [], before: '0'.repeat(40), mode: 'FULL_RELEASE' },
    ];
    for (const c of cases) {
        fs.writeFileSync(comparison, JSON.stringify({ files: c.files }));
        fs.writeFileSync(output, '');
        const result = spawnSync('bash', ['-c', routeScript], {
            cwd: root,
            encoding: 'utf8',
            env: {
                ...process.env,
                PATH: `${bin}:${process.env.PATH}`,
                REPO: 'example/site',
                BEFORE: c.before || '1'.repeat(40),
                AFTER: '2'.repeat(40),
                COMPARISON_FILE: comparison,
                GITHUB_OUTPUT: output,
                API_FAILURE: String(Boolean(c.apiFailure)),
            },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(fs.readFileSync(output, 'utf8').trim(), `mode=${c.mode}`);
    }
});

// These workflow conditions use the same boolean/string operators as JavaScript.
function condition(name, github, needs, inputs = {}, cancelled = false) {
    const expression = job(name).match(/if: >-\n\s+\$\{\{([\s\S]*?)\}\}/)[1];
    return new Function('github', 'needs', 'inputs', 'cancelled', `return (${expression});`)(
        github,
        needs,
        inputs,
        () => cancelled
    );
}

test('every main push reaches deployment, including when classification fails', () => {
    assert.match(job('deploy'), /classified_sha: \$\{\{ github\.event\.after \}\}/);
    const needs = {
        changes: { result: 'success', outputs: { mode: 'ARTICLE_FAST_PATH' } },
        publish_data: { result: 'skipped', outputs: {} },
    };
    const modeExpression = job('deploy').match(/mode: \$\{\{ (.*?) \}\}/)[1];
    const mode = new Function('needs', `return (${modeExpression});`);
    for (const result of ['success', 'failure', 'skipped']) {
        needs.changes.result = result;
        assert.equal(condition('deploy', { event_name: 'push' }, needs), true);
        assert.equal(mode(needs), result === 'success' ? 'ARTICLE_FAST_PATH' : 'FULL_RELEASE');
    }
    needs.changes = { result: 'success', outputs: { mode: 'FULL_RELEASE' } };
    assert.equal(mode(needs), 'FULL_RELEASE');
    assert.equal(condition('deploy', { event_name: 'push' }, needs, {}, true), false);
});

test('a queued deployment uses full checks if main moved past the classified commit', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-pages-mode-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const output = path.join(root, 'github-env');
    fs.writeFileSync(path.join(root, 'git'), '#!/bin/sh\n[ "$*" = "rev-parse HEAD" ] && echo "$CHECKOUT_HEAD"\n', {
        mode: 0o755,
    });
    const step = pages.split('- name: Bind publishing mode to checked-out revision')[1].split('\n      - ')[0];
    assert.match(pages, /- name: Checkout main[\s\S]*?ref: main[\s\S]*?- name: Bind publishing mode/);
    assert.match(step, /CLASSIFIED_SHA: \$\{\{ inputs\.classified_sha \}\}/);
    const script = step.split('        run: |\n')[1];
    const sha = 'a'.repeat(40);
    for (const [classified, head, requested, expected] of [
        [sha, sha, 'ARTICLE_FAST_PATH', 'ARTICLE_FAST_PATH'],
        [sha, 'b'.repeat(40), 'ARTICLE_FAST_PATH', 'FULL_RELEASE'],
        ['', sha, 'ARTICLE_FAST_PATH', 'FULL_RELEASE'],
        [sha, sha, 'FULL_RELEASE', 'FULL_RELEASE'],
    ]) {
        fs.writeFileSync(output, '');
        const run = spawnSync('bash', ['-c', script], {
            encoding: 'utf8',
            env: {
                ...process.env,
                PATH: `${root}:${process.env.PATH}`,
                GITHUB_ENV: output,
                REQUESTED_MODE: requested,
                CLASSIFIED_SHA: classified,
                CHECKOUT_HEAD: head,
            },
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(fs.readFileSync(output, 'utf8').trim(), `F1S_PUBLISH_MODE=${expected}`);
    }
});

test('manual blog rebuilds deploy and standings deploy only after publishing changed data', () => {
    const needs = {
        changes: { result: 'skipped', outputs: {} },
        publish_data: { result: 'skipped', outputs: {} },
    };
    assert.equal(condition('deploy', { event_name: 'workflow_dispatch' }, needs, { task: 'blog' }), true);
    assert.equal(condition('deploy', { event_name: 'workflow_dispatch' }, needs, { task: 'standings' }), false);
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), false);
    needs.publish_data = { result: 'success', outputs: { changed: 'true' } };
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), true);
    assert.equal(condition('deploy', { event_name: 'workflow_dispatch' }, needs, { task: 'standings' }), true);
    needs.publish_data.outputs.changed = 'false';
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), false);
});

test('automatic author merges call Pages directly with the mode of the tested PR', () => {
    const workflow = fs.readFileSync(
        new URL('../../../.github/workflows/auto-publish-author-pr.yml', import.meta.url),
        'utf8'
    );
    const publish = workflow.split('\n  publish:\n')[1];
    assert.match(
        publish,
        /needs: merge\n\s+if: \$\{\{ needs\.merge\.result == 'success' && needs\.merge\.outputs\.merge_sha != '' \}\}/
    );
    assert.match(publish, /classified_sha: \$\{\{ needs\.merge\.outputs\.merge_sha \}\}/);
    assert.match(workflow, /select\(\.merged == true\) \| \.merge_commit_sha/);
    assert.match(publish, /contents: read\n\s+pages: write\n\s+id-token: write/);
    assert.match(publish, /uses: \.\/\.github\/workflows\/deploy-pages\.yml/);
    assert.match(publish, /mode: \$\{\{ needs\.merge\.outputs\.mode \}\}/);
    const filter = workflow.match(/jq -e '\n\s+(add \| all[\s\S]*?)\n\s+' > \/dev\/null/)[1];
    const article = 'content/articles/entry/source.txt';
    const pinned = 'content/articles/20260329G/source.txt';
    for (const [file, fast] of [
        [{ filename: article }, true],
        [{ filename: pinned }, false],
        [{ filename: article, previous_filename: pinned }, false],
        [{ filename: article, previous_filename: 'README.md' }, false],
    ]) {
        const result = spawnSync('jq', ['-e', filter], { input: JSON.stringify([[file]]), encoding: 'utf8' });
        assert.equal(result.status, fast ? 0 : 1, result.stderr);
    }
});

test('fetch jobs cannot deploy data before its publishing job has pushed it', () => {
    const needs = {
        changes: { result: 'skipped', outputs: {} },
        publish_data: { result: 'skipped', outputs: {} },
        refresh_standings_data: { result: 'success', outputs: { patch: 'true' } },
    };
    assert.equal(condition('publish_data', { event_name: 'schedule' }, needs), true);
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), false);
    needs.publish_data = { result: 'failure', outputs: {} };
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), false);
    needs.publish_data.outputs.changed = 'true';
    assert.equal(condition('deploy', { event_name: 'schedule' }, needs), false);
    needs.refresh_standings_data.result = 'failure';
    assert.equal(condition('publish_data', { event_name: 'schedule' }, needs), false);
    needs.refresh_standings_data = { result: 'success', outputs: { patch: 'false' } };
    assert.equal(condition('publish_data', { event_name: 'schedule' }, needs), false);
    needs.refresh_standings_data = { result: 'success', outputs: { patch: 'true' } };
    assert.equal(condition('publish_data', { event_name: 'workflow_dispatch' }, needs), true);
    assert.equal(condition('publish_data', { event_name: 'workflow_dispatch' }, needs, {}, true), false);
});

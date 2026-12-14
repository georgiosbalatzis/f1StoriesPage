import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const pages = read('.github/workflows/deploy-pages.yml');
const maintenance = read('.github/workflows/publish-blog.yml');
const preparation = read('.github/actions/build-pages/action.yml');
const job = (workflow, name) => workflow.split(`\n  ${name}:\n`)[1].split(/\n {2}[a-z_]+:\n/)[0];

test('latest main always deploys: one queued Pages group, fresh main builds, no prebuilt hand-off', () => {
    // cancel-in-progress let a run that arrived late with an older prebuilt artifact cancel a newer build (2026-11-02).
    assert.match(pages, /\nconcurrency:\n {2}group: pages\n {2}cancel-in-progress: false\n {2}queue: max\n/);
    assert.doesNotMatch(pages, /^ {4}concurrency:/m);
    assert.match(job(pages, 'build'), /- name: Checkout main\n.*\n {8}with:\n {10}ref: main\n/);
    // Every Pages artifact is built inside Deploy Pages, from main as it is when the build starts.
    for (const text of [pages, maintenance, read('.github/workflows/auto-publish-author-pr.yml')]) {
        assert.doesNotMatch(text, /artifact_ready|dependency_hash/);
    }
    assert.doesNotMatch(maintenance, /uses: \.\/\.github\/actions\/build-pages/);
    assert.match(job(pages, 'build'), /uses: \.\/\.github\/actions\/build-pages/);
    assert.doesNotMatch(preparation, /actions\/checkout|actions\/setup-node|inputs\./);
});

test('Pages builds with full history and only the standings publisher can write in maintenance', () => {
    assert.match(job(pages, 'build'), /fetch-depth: 0\n\s+filter: blob:none\n\s+persist-credentials: false/);
    assert.match(pages, /^ {2}workflow_call:$/m);
    assert.doesNotMatch(pages, /contents: write/);
    assert.match(maintenance, /^ {2}schedule:$/m);
    assert.match(maintenance, /^ {2}workflow_dispatch:$/m);
    assert.match(maintenance, /\npermissions: \{\}\n/);
    assert.doesNotMatch(maintenance, /publish_blog|chore\(blog\)|blog-processor\.js/);
    assert.match(job(maintenance, 'publish_data'), /contents: write/);
    assert.equal((maintenance.match(/contents: write/g) || []).length, 1);
    const commit = read('.github/actions/commit-and-push/action.yml');
    assert.doesNotMatch(commit, /git add -A|default: ['"]-A['"]/);
});

test('only Deploy Pages schedules use the refresh gate, and only successful builds deploy', () => {
    const condition = name => job(pages, name).match(/if: \$\{\{(.*?)\}\}/)[1];
    const gate = new Function('github', `return (${condition('gate')});`);
    const build = new Function('needs', 'cancelled', `return (${condition('build')});`);
    const deploy = new Function('needs', 'cancelled', `return (${condition('deploy')});`);
    assert.equal(gate({ event_name: 'schedule', workflow: 'Deploy Pages' }), true);
    assert.equal(gate({ event_name: 'schedule', workflow: 'Site Maintenance' }), false);
    assert.equal(gate({ event_name: 'workflow_dispatch', workflow: 'Deploy Pages' }), false);
    assert.equal(gate({ event_name: 'workflow_run', workflow: 'Publish Article' }), false);
    const needs = (result, shouldBuild) => ({ gate: { result, outputs: { should_build: shouldBuild } } });
    assert.equal(
        build(needs('skipped'), () => false),
        true
    );
    assert.equal(
        build(needs('skipped'), () => true),
        false
    );
    assert.equal(
        build(needs('failure'), () => false),
        false
    );
    for (const enabled of ['true', 'false', '']) {
        assert.equal(
            build(needs('success', enabled), () => false),
            enabled === 'true'
        );
    }
    for (const result of ['success', 'skipped', 'failure', 'cancelled']) {
        assert.equal(
            deploy({ build: { result } }, () => false),
            result === 'success'
        );
        assert.equal(
            deploy({ build: { result } }, () => true),
            false
        );
    }
});

test('both preparation modes retain validation and upload only validated dist', () => {
    assert.match(job(pages, 'build'), /uses: \.\/\.github\/actions\/build-pages/);
    assert.match(preparation, /- name: Reuse optimized article images\n\s+uses: actions\/cache@/);
    assert.ok(
        preparation.indexOf('name: Reuse optimized article images') <
            preparation.indexOf('name: Build pinned aggregate artifact')
    );
    assert.match(preparation, /run: npm run build:public/);
    assert.match(preparation, /run: npm run build:check/);
    assert.match(preparation, /run: npm run quality:static/);
    const cache = preparation.split('name: Reuse encoded article variants')[1].split('    - name: ')[0];
    assert.match(cache, /uses: actions\/cache@/);
    assert.match(cache, /\.build\/article-variants\/\*\.avif/);
    assert.match(cache, /\.build\/article-variants\/\*\.webp/);
    assert.doesNotMatch(preparation, /\.build\/rendered\/|Set restored variant times/);
    assert.match(preparation, /run: npm run audit:runtime/);
    assert.match(preparation, /npm run test:integration -- --deploy --site dist/);
    assert.match(
        preparation,
        /- name: Verify dashboard snapshot envelope\n\s+shell: bash\n\s+run: node tools\/intelligence\/snapshot\.mjs verify dist\/dashboard\/data\/snapshot\.json/
    );
    assert.ok(
        preparation.indexOf('name: Verify dashboard snapshot envelope') <
            preparation.indexOf('name: Upload Pages artifact')
    );
    assert.match(preparation, /path: dist/);
    assert.ok(preparation.indexOf('run: npm run audit:runtime') < preparation.indexOf('name: Upload Pages artifact'));
    assert.ok(preparation.indexOf('npm run test:integration') < preparation.indexOf('name: Upload Pages artifact'));
});

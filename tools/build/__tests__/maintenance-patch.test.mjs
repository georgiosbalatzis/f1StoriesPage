import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = fs.readFileSync(new URL('../../../.github/workflows/publish-blog.yml', import.meta.url), 'utf8');
const job = name => workflow.split(`\n  ${name}:\n`)[1].split(/\n {2}[a-z_]+:\n/)[0];
function script(jobName, stepName) {
    return job(jobName)
        .split(`      - name: ${stepName}\n`)[1]
        .split('        run: |\n')[1]
        .split(/\n {6}- /)[0]
        .split('\n')
        .map(line => line.slice(10))
        .join('\n');
}

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-maintenance-patch-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    const git = (...args) => {
        const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    const write = (file, contents) => {
        const target = path.join(repo, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, contents);
    };
    const commit = () => {
        git('add', '-A');
        git('-c', 'user.name=Maintenance test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
    };
    git('init', '-q');
    for (const file of [
        'site/standings/standings-cache.json',
        'site/standings/dirty-air-cache.json',
        'site/standings/dirty-air/index.json',
        'site/standings/dirty-air/old-session.json',
        'site/standings/rounds/2026-1.json',
        'site/standings/debrief-cache.json',
    ])
        write(file, '{"version":1}\n');
    write('README.md', 'original docs\n');
    commit();
    const output = path.join(root, 'output');
    const patch = path.join(root, 'maintenance.patch');
    const run = code =>
        spawnSync('bash', ['-c', code], {
            cwd: repo,
            encoding: 'utf8',
            env: { ...process.env, RUNNER_TEMP: root, GITHUB_OUTPUT: output, PATCH: patch },
        });
    const prepare = (jobName, stepName) => {
        fs.writeFileSync(output, '');
        const result = run(script(jobName, stepName));
        assert.equal(result.status, 0, result.stderr);
        return fs.readFileSync(output, 'utf8').trim();
    };
    const apply = () => run(script('publish_data', 'Apply snapshot patch'));
    return { repo, git, write, commit, prepare, apply, patch };
}

test('slow fetching is read-only and only final publishing holds the article lock', () => {
    assert.match(job('refresh_standings_data'), /permissions:\n {6}contents: read/);
    assert.doesNotMatch(job('refresh_standings_data'), /content-publishing|commit-and-push/);
    assert.match(job('publish_data'), /needs: refresh_standings_data\n/);
    assert.doesNotMatch(workflow, /youtube/i, 'the YouTube snapshot refresh was retired on 2026-11-02');
    assert.match(job('publish_data'), /group: content-publishing/);
    assert.match(job('publish_data'), /fetch-depth: 0/);
    assert.doesNotMatch(job('publish_data'), /actions\/setup|\.github\/actions\/setup|npm /);
});

test('refresh_standings_data skips publishing when its data is unchanged', t => {
    const f = fixture(t);
    // Unrelated source changes must not create a maintenance commit.
    f.write('README.md', 'unrelated docs\n');
    assert.equal(f.prepare('refresh_standings_data', 'Prepare standings patch'), 'changed=false');
    assert.equal(fs.readFileSync(f.patch, 'utf8'), '');
});

test('standings patches preserve a newer article and leave unrelated fetch-job edits out', t => {
    const f = fixture(t);
    f.write('site/standings/standings-cache.json', '{"version":2}\n');
    f.write('README.md', 'unrelated fetch-job edit\n');
    assert.equal(f.prepare('refresh_standings_data', 'Prepare standings patch'), 'changed=true');
    assert.doesNotMatch(fs.readFileSync(f.patch, 'utf8'), /README.md/);
    f.git('reset', '--hard', 'HEAD');
    f.write('blog-module/blog-entries/new/source.txt', 'new article\n');
    f.commit();
    const result = f.apply();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
        fs.readFileSync(path.join(f.repo, 'blog-module/blog-entries/new/source.txt'), 'utf8'),
        'new article\n'
    );
    assert.equal(fs.readFileSync(path.join(f.repo, 'README.md'), 'utf8'), 'original docs\n');
    assert.equal(f.git('diff', '--cached', '--name-only'), 'site/standings/standings-cache.json');
});

test('standings patches include split snapshots and their deletions after main moves', t => {
    const f = fixture(t);
    f.write('site/standings/standings-cache.json', '{"version":2}\n');
    f.write('site/standings/dirty-air-cache.json', '{"version":2}\n');
    f.write('site/standings/debrief-cache.json', '{"version":2}\n');
    f.write('site/standings/dirty-air/index.json', '{"version":2}\n');
    f.write('site/standings/dirty-air/new-session.json', '{"laps":[]}\n');
    f.write('site/standings/rounds/2026-2.json', '{"round":2}\n');
    fs.unlinkSync(path.join(f.repo, 'site/standings/dirty-air/old-session.json'));
    assert.equal(f.prepare('refresh_standings_data', 'Prepare standings patch'), 'changed=true');
    const changed = f.git('diff', '--cached', '--name-only');
    f.git('reset', '--hard', 'HEAD');
    f.write('README.md', 'newer docs\n');
    f.commit();
    const result = f.apply();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.git('diff', '--cached', '--name-only'), changed);
    assert.equal(fs.existsSync(path.join(f.repo, 'site/standings/dirty-air/old-session.json')), false);
    assert.equal(fs.readFileSync(path.join(f.repo, 'README.md'), 'utf8'), 'newer docs\n');
});

test('overlapping data refreshes fail before committing rather than overwriting newer data', t => {
    const f = fixture(t);
    f.write('site/standings/standings-cache.json', '{"version":2}\n');
    f.prepare('refresh_standings_data', 'Prepare standings patch');
    f.git('reset', '--hard', 'HEAD');
    f.write('site/standings/standings-cache.json', '{"version":3}\n');
    f.commit();
    const head = f.git('rev-parse', 'HEAD');
    const result = f.apply();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /conflict/i);
    assert.equal(f.git('rev-parse', 'HEAD'), head);
    assert.equal(f.git('show', 'HEAD:site/standings/standings-cache.json'), '{"version":3}');
});

test('an already-published snapshot applies cleanly without another commit', t => {
    const f = fixture(t);
    f.write('site/standings/standings-cache.json', '{"version":2}\n');
    f.prepare('refresh_standings_data', 'Prepare standings patch');
    f.commit();
    const result = f.apply();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.git('diff', '--cached', '--name-only'), '');
});

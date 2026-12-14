#!/usr/bin/env node
// No publishing operations. Builds isolated snapshots and assembles one static artifact.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { assemble, prepareMain } from './assemble.mjs';
import {
    assertReleasable,
    buildMode,
    checkLock,
    checkScript,
    checkSource,
    copyArticleVariantCache,
    nodeEnvironment,
    restoreChildCache,
    saveChildCache,
    seedImageCache,
    treeDigest,
} from './release.mjs';
import { BLOG_SOURCE_CACHE_REL, PUBLIC_BLOG_ENTRIES_DIR, renderedPath } from '../build/asset-sources.mjs';
import { changedPaths, retiredOutputState } from '../build/derived-source-paths.mjs';

const mainRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const config = checkLock(
    JSON.parse(
        fs.readFileSync(path.resolve(option('--sources') || path.join(mainRoot, 'config/ecosystem-sources.json')))
    )
);
const local = args.includes('--local');
// --rehearsal: the full pinned release build for the Ecosystem acceptance, allowed before releaseReady.
const rehearsal = args.includes('--rehearsal');
const mode = buildMode({ local, rehearsal });
const allowDirty = local && args.includes('--allow-dirty');
if (allowDirty && process.env.GITHUB_ACTIONS === 'true')
    throw new Error('Dirty local rehearsals are prohibited in GitHub Actions');
const workspace = path.resolve(option('--workspace') || path.join(mainRoot, '..'));
const destination = path.resolve(option('--output') || path.join(mainRoot, '.build/priority6/site'));
const reports = path.resolve(option('--reports') || path.join(destination, '..', 'reports'));
const existingMain = option('--main-output');
if (existingMain && !allowDirty) throw new Error('--main-output is a local non-release optimization only');
// --child-cache <dir>: optional verified cache directory for immutable child application outputs.
const childCacheArg = option('--child-cache');
const childCache = childCacheArg ? path.resolve(childCacheArg) : null;
const refreshData = args.includes('--refresh-data') || process.env.GITHUB_EVENT_NAME === 'schedule';
// --node-bin 24=/opt/node24/bin: a directory holding the Node major an application declares.
const nodeBins = Object.fromEntries(
    args.flatMap((arg, i) => (arg === '--node-bin' ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : []))
);
assertReleasable(config, { local, rehearsal });
const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'f1stories-assembly-'));
const command = (cmd, argv, cwd, capture = false, env = process.env) => {
    const result = spawnSync(cmd, argv, {
        cwd,
        env: { ...env, CI: 'true' },
        encoding: 'utf8',
        stdio: capture ? 'pipe' : 'inherit',
        maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
        throw new Error(`${cmd} ${argv.join(' ')} failed (${result.status})${capture ? ': ' + result.stderr : ''}`);
    return result.stdout?.trim();
};
const git = (cwd, ...argv) => command('git', argv, cwd, true);
// Anonymous, read-only public Git; never persist a token or assume cross-repo permissions.
const fetchCommit = (cwd, repository, ref) =>
    command(
        'git',
        ['-c', 'credential.helper=', 'fetch', '--quiet', '--depth=1', `https://github.com/${repository}.git`, ref],
        cwd,
        true
    );
const snapshots = [];
const baseline = option('--baseline');
const builtAt = new Date().toISOString();
const stageTimings = {};
try {
    for (const app of config.applications) {
        const appStarted = Date.now();
        const snapshot = path.join(staging, app.application);
        // Attempt verified child artifact cache restore when configured (never on --baseline or scheduled TYRES refresh).
        if (!local && !baseline && childCache && app.application !== 'main' && !(app.data && refreshData)) {
            let remoteDataSha = null;
            if (app.data) {
                const head = git(
                    staging,
                    '-c',
                    'credential.helper=',
                    'ls-remote',
                    `https://github.com/${app.repository}.git`,
                    `refs/heads/${app.data.ref}`
                ).split('\t')[0];
                if (!/^[a-f0-9]{40}$/.test(head))
                    throw new Error(`${app.application}: cannot resolve reviewed data branch ${app.data.ref}`);
                remoteDataSha = head;
            }
            const targetOut = path.join(snapshot, app.output);
            const restored = restoreChildCache(childCache, app, targetOut, {
                nodeMajor: app.node,
                dataSha: remoteDataSha,
                builtAt,
            });
            if (restored) {
                stageTimings[app.application] = { ms: Date.now() - appStarted, cached: true };
                snapshots.push(restored);
                continue;
            }
        }
        const source = local
            ? path.join(workspace, app.repository.split('/')[1])
            : app.application === 'main'
              ? mainRoot
              : path.join(staging, 'checkout-' + app.application);
        if (!local && app.application !== 'main') {
            fs.mkdirSync(source);
            command('git', ['init', '--quiet'], source);
            try {
                fetchCommit(source, app.repository, app.sha);
            } catch (error) {
                throw new Error(
                    `${app.application}: pinned commit ${app.sha} is unavailable from ${app.repository}; refusing to substitute another version (${error.message})`,
                    { cause: error }
                );
            }
            command('git', ['checkout', '--quiet', '--detach', 'FETCH_HEAD'], source);
        }
        if (!fs.existsSync(path.join(source, 'package.json')))
            throw new Error(`${app.application}: source checkout missing at ${source}`);
        const sha = git(source, 'rev-parse', 'HEAD');
        const dirty = !!git(source, 'status', '--porcelain');
        checkSource(app, { sha, dirty }, { allowDirty });
        const node = nodeEnvironment(app, nodeBins);
        fs.mkdirSync(snapshot, { recursive: true });
        // Only tracked/nonignored source, no node_modules/dist/scratch or environment-local secrets.
        const sourceNames = git(source, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
            .split('\0')
            .filter(Boolean)
            .sort();
        const digest = createHash('sha256');
        for (const name of sourceNames) {
            const src = path.join(source, name);
            if (!fs.existsSync(src)) continue; // tracked deletion in a dirty rehearsal
            if (fs.lstatSync(src).isSymbolicLink()) throw new Error(`Source symlink requires review: ${name}`);
            if (!fs.statSync(src).isFile()) continue;
            const data = fs.readFileSync(src);
            digest.update(name + '\0').update(data);
            const target = path.join(snapshot, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(src, target);
        }
        const pkg = JSON.parse(fs.readFileSync(path.join(snapshot, 'package.json')));
        checkScript(app, pkg);
        const metadata = {
            ...app,
            sourceSha: sha,
            sourceDigest: digest.digest('hex'),
            dirty,
            version: pkg.version,
            nodeVersion: node.version,
        };
        if (app.data) {
            // Code stays pinned; reviewed data follows the default branch, recorded by commit and digest.
            metadata.data = { ref: app.data.ref, paths: app.data.paths, sha };
            if (!local) {
                const head = git(
                    source,
                    'ls-remote',
                    `https://github.com/${app.repository}.git`,
                    `refs/heads/${app.data.ref}`
                ).split('\t')[0];
                if (!/^[a-f0-9]{40}$/.test(head))
                    throw new Error(`${app.application}: cannot resolve reviewed data branch ${app.data.ref}`);
                if (head !== sha) {
                    fetchCommit(source, app.repository, head);
                    for (const rel of app.data.paths)
                        fs.rmSync(path.join(snapshot, rel), { recursive: true, force: true });
                    const archive = spawnSync('git', ['archive', '--format=tar', head, ...app.data.paths], {
                        cwd: source,
                        maxBuffer: 512 * 1024 * 1024,
                    });
                    if (archive.status !== 0) throw new Error(`${app.application}: data paths missing at ${head}`);
                    const extract = spawnSync('tar', ['-x', '-C', snapshot], { input: archive.stdout });
                    if (extract.status !== 0) throw new Error(`${app.application}: data extraction failed`);
                }
                metadata.data.sha = head;
            }
            metadata.data.digest = treeDigest(snapshot, app.data.paths);
        }
        if (app.application === 'main' && existingMain) {
            fs.cpSync(path.resolve(existingMain), path.join(snapshot, app.output), { recursive: true });
        } else {
            if (app.application === 'main' && !local && !dirty && fs.existsSync(path.join(mainRoot, 'node_modules'))) {
                fs.symlinkSync(path.join(mainRoot, 'node_modules'), path.join(snapshot, 'node_modules'), 'dir');
            } else {
                command('npm', ['ci', '--no-audit', '--no-fund'], snapshot, false, node.env);
            }
            if (app.data?.refresh) {
                if (app.application === 'tyres') {
                    command(
                        'node_modules/.bin/playwright-core',
                        ['install', '--with-deps', 'chromium'],
                        snapshot,
                        false,
                        node.env
                    );
                }
                metadata.data.refresh = { script: app.data.refresh, at: new Date().toISOString() };
                command('npm', ['run', app.data.refresh], snapshot, false, node.env);
                metadata.data.refresh.digest = treeDigest(snapshot, app.data.paths);
            }
            const isMain = app.application === 'main';
            const variantCache = path.join(snapshot, '.build/article-variants');
            const reusableVariantCache = path.join(mainRoot, '.build/article-variants');
            if (isMain) {
                seedImageCache(
                    path.join(mainRoot, '.build/public-images'),
                    path.join(snapshot, '.build/public-images')
                );
                if (!local) copyArticleVariantCache(reusableVariantCache, variantCache);
            }
            const buildEnv = isMain ? { ...node.env, F1S_PUBLISH_HISTORY_ROOT: source } : node.env;
            const retiredBefore = isMain ? retiredOutputState(snapshot) : null;
            command('npm', ['run', app.build], snapshot, false, buildEnv);
            if (isMain) {
                const writes = changedPaths(retiredBefore, retiredOutputState(snapshot));
                if (writes.length) throw new Error(`main: build changed retired outputs: ${writes.join(', ')}`);
                // Release checks use the reports and editorial metadata from this exact build.
                const images = path.join(snapshot, '.build/public-images');
                if (!fs.existsSync(images)) throw new Error('main: build produced no .build/public-images reports');
                fs.rmSync(path.join(mainRoot, '.build/public-images'), { recursive: true, force: true });
                fs.cpSync(images, path.join(mainRoot, '.build/public-images'), { recursive: true });
                fs.copyFileSync(path.join(snapshot, BLOG_SOURCE_CACHE_REL), path.join(mainRoot, BLOG_SOURCE_CACHE_REL));
                const renderedArticles = renderedPath(snapshot, PUBLIC_BLOG_ENTRIES_DIR);
                fs.cpSync(renderedArticles, renderedPath(mainRoot, PUBLIC_BLOG_ENTRIES_DIR), {
                    recursive: true,
                    filter: file => path.basename(file) === 'article.html' || fs.statSync(file).isDirectory(),
                });
                if (!local) copyArticleVariantCache(variantCache, reusableVariantCache);
            }
        }
        metadata.directory = path.join(snapshot, app.output);
        if (!local && !baseline && childCache && app.application !== 'main' && !dirty) {
            saveChildCache(childCache, app, metadata, metadata.directory);
        }
        if (baseline) {
            if (app.application !== 'main') command('npm', ['run', 'build'], snapshot, false, node.env);
            const legacyPath = app.application === 'main' ? '' : app.repository.split('/')[1];
            const baselineOutput = path.join(path.resolve(baseline), legacyPath);
            fs.mkdirSync(baselineOutput, { recursive: true });
            fs.cpSync(metadata.directory, baselineOutput, { recursive: true });
            if (app.application !== 'main') command('npm', ['run', app.build], snapshot, false, node.env);
        }
        if (app.application === 'main') prepareMain(metadata.directory);
        stageTimings[app.application] = { ms: Date.now() - appStarted, cached: false };
        snapshots.push(metadata);
    }
    const assembleStarted = Date.now();
    const sourcesClean = !allowDirty && snapshots.every(app => !app.dirty);
    const run = process.env.GITHUB_RUN_ID
        ? {
              buildId: process.env.GITHUB_RUN_ID,
              runUrl: `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
              runner: `${process.env.RUNNER_OS}/${process.env.RUNNER_ARCH} ${process.env.ImageOS || ''} ${process.env.ImageVersion || ''}`.trim(),
          }
        : { buildId: 'local' };
    const result = assemble(
        snapshots,
        destination,
        {
            mode,
            releaseEligible: mode === 'release' && sourcesClean,
            sourcesClean,
            lock: { enabled: config.enabled, releaseReady: config.releaseReady },
            ...run,
            builtAt,
            nodeVersion: process.version,
        },
        reports
    );
    stageTimings.assemble = { ms: Date.now() - assembleStarted };
    const fullResult = { ...result, timings: stageTimings };
    fs.writeFileSync(path.join(reports, 'build-report.json'), JSON.stringify(fullResult, null, 2) + '\n');
    console.log(JSON.stringify({ destination, reports, ...fullResult }, null, 2));
} finally {
    fs.rmSync(staging, { recursive: true, force: true });
}

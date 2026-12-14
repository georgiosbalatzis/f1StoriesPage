#!/usr/bin/env node
// Check that a build left the source tree unchanged.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changedPaths, fileState, retiredOutputState } from './derived-source-paths.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) =>
    execFileSync('git', ['--no-optional-locks', ...args], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });
const entries = output => output.split('\0').filter(Boolean);

const usage = `Usage:
  npm run build:check                     Check for any differences from HEAD.
  npm run build:check -- --snapshot FILE   Record local source state before building.
  npm run build:check -- --compare FILE    Compare local source state after building.
Store FILE outside the repository or under an ignored directory such as .build/.`;

function snapshot() {
    const index = entries(git('ls-files', '--stage', '-z'));
    const untracked = entries(git('ls-files', '--others', '--exclude-standard', '-z'));
    const files = new Set([...index.map(entry => entry.slice(entry.indexOf('\t') + 1)), ...untracked]);
    return {
        head: git('rev-parse', 'HEAD').trim(),
        index,
        untracked,
        files: Object.fromEntries([...files].sort().map(file => [file, fileState(root, file)])),
        retired: retiredOutputState(root),
    };
}

function compare(before, after) {
    const changes = [
        ...new Set([...changedPaths(before.files, after.files), ...changedPaths(before.retired ?? {}, after.retired)]),
    ].map(file => JSON.stringify(file));
    if (before.head !== after.head) changes.push('HEAD changed');
    if (JSON.stringify(before.index) !== JSON.stringify(after.index)) changes.push('Git index entries changed');
    if (JSON.stringify(before.untracked) !== JSON.stringify(after.untracked))
        changes.push('Non-ignored untracked paths changed');
    return changes;
}

function main(args) {
    const [option, file] = args;
    if (args.length === 1 && option === '--help') {
        console.log(usage);
        return;
    }
    if (args.length === 2 && option === '--snapshot' && file) {
        fs.writeFileSync(file, JSON.stringify(snapshot()) + '\n');
        console.log(`Recorded source snapshot in ${file}.`);
        return;
    }

    let changes;
    if (args.length === 0) {
        changes = entries(
            git('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=none')
        );
        changes.push(
            ...Object.keys(retiredOutputState(root)).map(file => `Retired build output: ${JSON.stringify(file)}`)
        );
    } else if (args.length === 2 && option === '--compare' && file) {
        changes = compare(JSON.parse(fs.readFileSync(file, 'utf8')), snapshot());
    } else {
        console.error(usage);
        process.exitCode = 1;
        return;
    }
    if (changes.length) {
        console.error('Read-only source guard failed. Source state differs from the baseline.');
        for (const change of changes) console.error(`  - ${change}`);
        process.exitCode = 1;
        return;
    }
    console.log('Read-only source guard passed. Source state matches the baseline.');
}

main(process.argv.slice(2));

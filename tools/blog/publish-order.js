const { spawnSync } = require('child_process');

// An article's date comes from its folder name (20261007W), so it has no time of day. Two articles
// published on the same day used to be ordered by the author letter at the end of the folder name, which
// made the alphabetically last author win every tie. The tie is broken by when each article actually
// reached main instead: the time of the first commit on the main line that added any file in its folder.

const ENTRIES_DIRS = ['content/articles', 'blog-module/blog-entries'];

// Map of entry folder name -> unix seconds. Empty when the history cannot be trusted: outside a git
// checkout, or in a shallow clone, where every older article would appear to be added by the oldest commit
// that happens to be present. An empty map leaves the previous behaviour in place.
function loadPublishTimes(repoRoot, entriesDirs = ENTRIES_DIRS) {
    const dirs = (Array.isArray(entriesDirs) ? entriesDirs : [entriesDirs]).filter(Boolean);
    const git = args =>
        spawnSync('git', ['-c', 'core.quotepath=off', ...args], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
        });
    const shallow = git(['rev-parse', '--is-shallow-repository']);
    if (shallow.error || shallow.status !== 0 || shallow.stdout.trim() !== 'false') return new Map();

    // --first-parent -m shows a merge as the commit that added the files to main, at the time it landed.
    // -M classifies pure directory moves (e.g. blog-module/blog-entries -> content/articles) as R rather than A,
    // so moving the articles tree does not overwrite original publication timestamps.
    const log = git([
        'log',
        '--first-parent',
        '-m',
        '-M',
        '--diff-filter=A',
        '--name-only',
        '--format=@%ct',
        '--',
        ...dirs,
    ]);
    if (log.error || log.status !== 0) return new Map();

    const prefixes = dirs.map(dir => `${dir.replace(/\/+$/, '')}/`);
    const times = new Map();
    let committedAt = 0;
    for (const line of log.stdout.split('\n')) {
        if (!line) continue;
        if (line[0] === '@') {
            committedAt = Number(line.slice(1)) || 0;
            continue;
        }
        if (!committedAt) continue;
        const prefix = prefixes.find(p => line.startsWith(p));
        if (!prefix) continue;
        const id = line.slice(prefix.length).split('/')[0];
        const earliest = times.get(id);
        if (id && (earliest === undefined || committedAt < earliest)) times.set(id, committedAt);
    }
    return times;
}

// Newest first: day, publication time (unknown last), archived position, then descending folder ID.
function comparePosts(a, b, { publishTimes = new Map(), legacyOrderById = new Map() } = {}) {
    const dateDiff = new Date(b.date) - new Date(a.date);
    if (dateDiff !== 0) return dateDiff;
    const timeA = publishTimes.get(a.id) ?? -Infinity;
    const timeB = publishTimes.get(b.id) ?? -Infinity;
    if (timeA !== timeB) return timeB - timeA;
    // The original archive arrived in one import. Its reviewed same-day order is the only finer-grained record.
    const positionA = legacyOrderById.get(a.id) ?? Infinity;
    const positionB = legacyOrderById.get(b.id) ?? Infinity;
    if (positionA !== positionB) return positionA - positionB;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

module.exports = { loadPublishTimes, comparePosts };

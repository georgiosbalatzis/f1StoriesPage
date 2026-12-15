import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    BLOG_SOURCE_CACHE_REL,
    GENERATED_RENDERED_DIR,
    PUBLIC_BLOG_ENTRIES_DIR,
    renderedPath,
} from '../../build/asset-sources.mjs';
import { writeRaceDeskHubs } from '../../build/race-desk-hubs.mjs';
import { expandPageIncludes } from '../../build/include.mjs';

const sourceRoot = fileURLToPath(new URL('../../..', import.meta.url));
const registryPath = 'data/race-desk/registry.v1.json';
const lockPath = 'config/ecosystem-sources.json';
const marker = '<!-- f1s:gp-discovery:begin -->old<!-- f1s:gp-discovery:end -->';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-hubs-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const rel of [
        'data/race-desk/editorial.v1.json',
        BLOG_SOURCE_CACHE_REL,
        ...['20261012W', '20261008J', '20261031J'].flatMap(id => [
            `content/articles/${id}/source.txt`,
            `${GENERATED_RENDERED_DIR}/${PUBLIC_BLOG_ENTRIES_DIR}/${id}/article.html`,
        ]),
        'data/race-desk/results.v1.json',
        'data/race-desk/timeline.v1.json',
        'data/race-desk/pace.v1.json',
        'data/race-desk/publication-rights.v1.json',
        'data/race-desk/captures',
        ...[2, 3, 14, 15, 16, 17].map(round => `site/standings/rounds/2026-${round}.json`),
        registryPath,
        'data/race-desk/hub-evidence.v1.json',
        lockPath,
        'site/partials',
    ]) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.cpSync(path.join(sourceRoot, rel), path.join(root, rel), { recursive: true });
    }
    fs.mkdirSync(path.join(root, 'data/audience'), { recursive: true });
    fs.writeFileSync(
        path.join(root, 'data/audience/race-gateways.v1.json'),
        JSON.stringify({ version: 1, gateways: [] })
    );
    fs.writeFileSync(path.join(root, 'site/index.html'), `<p>before</p>${marker}<p>after</p>`);
    return root;
}
const files = root =>
    fs.existsSync(renderedPath(root, 'race-desk/gp')) ? fs.readdirSync(renderedPath(root, 'race-desk/gp')) : [];
const page = (root, item) => fs.readFileSync(renderedPath(root, item.file), 'utf8');

test('generates six exact pages, discovery and stable bytes without touching unknown files', async t => {
    const root = fixture(t),
        registryFile = path.join(root, registryPath),
        registry = readJson(registryFile);
    const unknown = path.join(root, 'site/race-desk/gp/unrelated/index.html');
    fs.mkdirSync(path.dirname(unknown), { recursive: true });
    fs.writeFileSync(unknown, 'leave alone');
    const result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    assert.equal(result.length, 6);
    assert.deepEqual(
        result.map(p => p.file),
        registry.races.map(r => `race-desk/gp/${r.raceId}/index.html`).sort()
    );
    assert.ok(result.every(p => p.path === '/' + p.file.slice(0, -'index.html'.length)));
    assert.ok(!result.some(p => p.file.includes('unrelated')));
    assert.equal(fs.readFileSync(unknown, 'utf8'), 'leave alone');
    const home = fs.readFileSync(renderedPath(root, 'index.html'), 'utf8');
    assert.equal(fs.readFileSync(path.join(root, 'site/index.html'), 'utf8'), `<p>before</p>${marker}<p>after</p>`);
    assert.match(home, /Japanese Grand Prix/);
    assert.ok(home.startsWith('<p>before</p>') && home.endsWith('<p>after</p>'));
    const before = result.map(p => page(root, p));
    for (const item of result) {
        const html = page(root, item),
            section = html.match(/<section class="race-desk-section race-desk-related"[\s\S]*?<\/section>/)[0];
        const ids = [...section.matchAll(/blog-entries\/(\d+[A-Z])\/article.html/g)].map(match => match[1]);
        assert.deepEqual(
            ids,
            item.path.includes('2026-singapore-gp')
                ? ['20261012W', '20261008J']
                : item.path.includes('2026-mexican-gp')
                  ? ['20261031J']
                  : []
        );
        if (!ids.length) assert.doesNotMatch(section, /<ol class="race-desk-stories"/);
        const timeline = html.match(/<section class="race-desk-section gp-timeline"[\s\S]*?<\/section>/)[0];
        if (item.path.includes('2026-singapore-gp')) {
            const list = timeline.match(/<ol class="gp-timeline-list"[^>]*>([\s\S]*?)<\/ol>/)[1];
            assert.equal((list.match(/<li>/g) || []).length, 172);
            assert.match(
                timeline,
                /155 μηνύματα αγωνοδιεύθυνσης, 25 διελεύσεις από το pit lane, 8 εκτός παραθύρου συνεδρίας/
            );
            assert.match(timeline, /href="https:\/\/openf1\.org\/"/);
            assert.match(timeline, /href="https:\/\/creativecommons\.org\/licenses\/by-nc-sa\/4\.0\/"/);
        } else assert.match(timeline, /Δεν υπάρχει εγκεκριμένη αντιστοίχιση πηγής για αυτόν τον αγώνα\./);
        const numbers = [...html.matchAll(/<p class="race-desk-kicker">(\d\d) \/ /g)].map(match => Number(match[1]));
        assert.equal(numbers.length, html.includes('02 / ΑΠΟΤΕΛΕΣΜΑΤΑ') ? 7 : 6);
        assert.equal((html.match(/<section class="race-desk-section gp-pace"/g) || []).length, 1);
        assert.deepEqual(
            numbers,
            numbers.map((_, i) => i + 1)
        );
        const allIds = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
        assert.equal(new Set(allIds).size, allIds.length);
    }
    assert.ok(before.every(html => html.includes('<!-- @include:begin partials/nav.html -->')));
    registry.races.reverse();
    registry.sources.reverse();
    writeJson(registryFile, registry);
    assert.deepEqual(await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }), result);
    assert.deepEqual(
        result.map(p => page(root, p)),
        before
    );
    assert.equal(fs.readFileSync(renderedPath(root, 'index.html'), 'utf8'), home);
});

test('deployment mode and supplied year control links', async t => {
    const root = fixture(t),
        lockFile = path.join(root, lockPath),
        lock = readJson(lockFile);
    lock.enabled = false;
    writeJson(lockFile, lock);
    let result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    let html = page(
        root,
        result.find(p => p.path.includes('2026-japanese-gp'))
    );
    for (const url of [
        'https://georgiosbalatzis.github.io/Tyres/',
        'https://georgiosbalatzis.github.io/ghostcar/',
        'https://georgiosbalatzis.github.io/f1-telemetry-dashboard/',
        'https://f1-stories.gr/standings/',
    ])
        assert.ok(html.includes(url));
    assert.ok(!html.includes('https://f1-stories.gr/tyres/2026/'));
    lock.enabled = true;
    writeJson(lockFile, lock);
    result = await writeRaceDeskHubs(root, 2024, { today: '2026-11-02' });
    html = page(
        root,
        result.find(p => p.path.includes('2026-japanese-gp'))
    );
    assert.ok(html.includes('https://f1-stories.gr/standings/'));
    assert.ok(!html.includes('embed=1&amp;season=2026'));
    result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    html = page(
        root,
        result.find(p => p.path.includes('2026-japanese-gp'))
    );
    assert.ok(html.includes('embed=1&amp;season=2026'));
});

test('invalid registry and missing home marker fail before writing pages', async t => {
    for (const failure of ['registry', 'marker']) {
        const root = fixture(t);
        if (failure === 'registry') {
            const file = path.join(root, registryPath),
                registry = readJson(file);
            registry.races[0].venue.timeZone = 'Invalid/Zone';
            writeJson(file, registry);
        } else fs.writeFileSync(path.join(root, 'site/index.html'), '<p>no marker</p>');
        await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
        assert.deepEqual(files(root), []);
    }
});

test('refuses destination ancestor, file and dangling symlinks without writing outside', async t => {
    for (const kind of ['ancestor', 'file', 'dangling', 'home']) {
        const root = fixture(t),
            outside = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-hubs-outside-'));
        t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
        const target = path.join(outside, 'target');
        if (kind === 'ancestor') {
            fs.mkdirSync(target);
            fs.mkdirSync(renderedPath(root, 'race-desk'), { recursive: true });
            fs.symlinkSync(target, renderedPath(root, 'race-desk/gp'));
        } else if (kind === 'home') {
            fs.mkdirSync(renderedPath(root, ''), { recursive: true });
            fs.writeFileSync(target, marker);
            fs.symlinkSync(target, renderedPath(root, 'index.html'));
        } else {
            const dir = renderedPath(root, 'race-desk/gp/2025-singapore-gp');
            fs.mkdirSync(dir, { recursive: true });
            if (kind === 'file') fs.writeFileSync(target, 'outside');
            fs.symlinkSync(target, path.join(dir, 'index.html'));
        }
        await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
        if (kind === 'file') assert.equal(fs.readFileSync(target, 'utf8'), 'outside');
        if (kind === 'home') assert.equal(fs.readFileSync(target, 'utf8'), marker);
        if (kind === 'dangling') assert.equal(fs.existsSync(target), false);
        if (kind === 'ancestor') assert.deepEqual(fs.readdirSync(target), []);
    }
});

test('shared include expander reports missing variables, cycles and outside paths', async t => {
    const root = fixture(t),
        partial = path.join(root, 'site/partials/hub-test.html');
    const expand = source => expandPageIncludes(source, { root, relativePath: 'site/race-desk/gp/example/index.html' });
    fs.writeFileSync(partial, 'hello {{missingHubVariable}}');
    await assert.rejects(expand('<!-- @include partials/hub-test.html -->'), /Missing include variable/);
    fs.writeFileSync(partial, '<!-- @include partials/hub-test.html -->');
    await assert.rejects(expand('<!-- @include partials/hub-test.html -->'), /cycle/i);
    await assert.rejects(expand('<!-- @include ../../../../../../outside.html -->'), /outside repository/);
    await assert.rejects(expandPageIncludes('', { root, relativePath: '../outside.html' }), /outside repository/);
});

test('ambiguous duplicate home markers fail before any page is written', async t => {
    const root = fixture(t),
        home = path.join(root, 'site/index.html');
    fs.writeFileSync(home, marker + marker);
    await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
    assert.equal(fs.readFileSync(home, 'utf8'), marker + marker);
    assert.deepEqual(files(root), []);
});

test('refuses a symlinked root and leaves unrelated symlink directories alone', async t => {
    const root = fixture(t),
        outside = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-hubs-unknown-'));
    t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    const rootAlias = path.join(outside, 'root-link');
    fs.symlinkSync(root, rootAlias);
    await assert.rejects(writeRaceDeskHubs(rootAlias, 2026, { today: '2026-11-02' }));
    assert.deepEqual(files(root), []);
    const unknown = path.join(root, 'site/race-desk/gp/unrelated');
    fs.mkdirSync(path.dirname(unknown), { recursive: true });
    fs.symlinkSync(outside, unknown);
    const descriptors = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    assert.ok(fs.lstatSync(unknown).isSymbolicLink());
    assert.ok(!descriptors.some(p => p.file.includes('unrelated')));
    assert.deepEqual(fs.readdirSync(outside), ['root-link']);
});

test('a broken shared partial aborts generation before writes', async t => {
    const root = fixture(t),
        home = path.join(root, 'site/index.html');
    fs.writeFileSync(path.join(root, 'site/partials/nav.html'), '{{missingHubVariable}}');
    const original = fs.readFileSync(home, 'utf8');
    await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }), /Missing include variable/);
    assert.deepEqual(files(root), []);
    assert.equal(fs.readFileSync(home, 'utf8'), original);
});

test('missing or invalid publication proof and registry drift fail before writes', async t => {
    for (const failure of ['missing', 'invalid', 'drift']) {
        const root = fixture(t),
            proof = path.join(root, 'data/race-desk/hub-evidence.v1.json');
        const home = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
        if (failure === 'missing') fs.unlinkSync(proof);
        if (failure === 'invalid') {
            const data = readJson(proof);
            data.approvals[0].source.sha256 = '0'.repeat(64);
            writeJson(proof, data);
        }
        if (failure === 'drift') {
            const file = path.join(root, registryPath),
                data = readJson(file);
            data.races[0].displayName = '<Unsafe & "name">';
            writeJson(file, data);
        }
        await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
        assert.deepEqual(files(root), []);
        assert.equal(fs.readFileSync(path.join(root, 'site/index.html'), 'utf8'), home);
    }
});

test('invalid editorial selection leaves existing pages and home unchanged', async t => {
    for (const failure of ['drift', 'missing', 'future']) {
        const root = fixture(t),
            result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
        const before = result.map(item => page(root, item)),
            home = fs.readFileSync(renderedPath(root, 'index.html'));
        if (failure === 'drift') fs.appendFileSync(path.join(root, 'content/articles/20261012W/source.txt'), 'x');
        if (failure === 'missing')
            fs.unlinkSync(renderedPath(root, `${PUBLIC_BLOG_ENTRIES_DIR}/20261012W/article.html`));
        await assert.rejects(
            writeRaceDeskHubs(root, 2026, { today: failure === 'future' ? '2026-10-30' : '2026-11-02' })
        );
        assert.deepEqual(
            result.map(item => page(root, item)),
            before
        );
        assert.deepEqual(fs.readFileSync(renderedPath(root, 'index.html')), home);
    }
});

test('timeline capture drift leaves existing pages and home byte-identical', async t => {
    const root = fixture(t),
        result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    const before = result.map(item => fs.readFileSync(renderedPath(root, item.file))),
        home = fs.readFileSync(renderedPath(root, 'index.html'));
    fs.appendFileSync(path.join(root, 'data/race-desk/captures/openf1/11388-pit.response'), 'x');
    await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
    assert.deepEqual(
        result.map(item => fs.readFileSync(renderedPath(root, item.file))),
        before
    );
    assert.deepEqual(fs.readFileSync(renderedPath(root, 'index.html')), home);
});

test('pace capture drift or a stale timeline pin leaves pages and home byte-identical; Singapore shows the receipted pace debrief', async t => {
    const root = fixture(t),
        result = await writeRaceDeskHubs(root, 2026, { today: '2026-11-02' });
    const before = result.map(item => fs.readFileSync(renderedPath(root, item.file))),
        home = fs.readFileSync(renderedPath(root, 'index.html'));
    for (const [item, html] of result.map((item, i) => [item, before[i].toString()])) {
        const pace = html.match(/<section class="race-desk-section gp-pace"[\s\S]*?<\/section>/)[0];
        if (item.path.includes('2026-singapore-gp')) {
            // 22 drivers: one closed lap disclosure each; 47 reported stints in the overview (+1 header row) and 1,240 lap rows (+22 header rows).
            assert.equal((pace.match(/<details class="gp-pace-details">/g) || []).length, 22);
            assert.equal((pace.match(/<tr>/g) || []).length, 48 + 1240 + 22);
            assert.match(pace, /επιλέξιμοι: 0/);
            // #1 stint 1, laps 1–32: hand-checked from the receipted laps response (n=32, median 98.327 s, min 97.558 s).
            assert.match(
                pace,
                /<tbody><tr><th scope="rowgroup" rowspan="2">#1 Lando NORRIS<\/th><td>1<\/td><td>SOFT<\/td><td>0<\/td><td>1–32<\/td><td>32<\/td><td>32 \/ 32<\/td><td>98,327 s \(n=32\)<\/td><td>97,558 s \(n=32\)<\/td>/
            );
        } else assert.match(pace, /Δεν υπάρχει εγκεκριμένη αντιστοίχιση πηγής για αυτόν τον αγώνα\./);
    }
    const check = async mutate => {
        const file = path.join(root, mutate.file),
            original = fs.readFileSync(file);
        mutate.run(file);
        await assert.rejects(writeRaceDeskHubs(root, 2026, { today: '2026-11-02' }));
        assert.deepEqual(
            result.map(item => fs.readFileSync(renderedPath(root, item.file))),
            before
        );
        assert.deepEqual(fs.readFileSync(renderedPath(root, 'index.html')), home);
        fs.writeFileSync(file, original);
    };
    await check({
        file: 'data/race-desk/captures/openf1/11388-stints.response',
        run: file => fs.appendFileSync(file, ' '),
    });
    await check({
        file: 'data/race-desk/pace.v1.json',
        run: file =>
            fs.writeFileSync(
                file,
                fs
                    .readFileSync(file, 'utf8')
                    .replace(/("endpoint": "pit",\s*"captureId": "openf1-11388-pit",\s*"sha256": ")[0-9a-f]/, '$1z')
            ),
    });
});

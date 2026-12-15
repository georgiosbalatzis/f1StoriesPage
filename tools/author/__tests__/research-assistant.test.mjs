import {
    BLOG_INDEX_REL,
    PUBLIC_BLOG_ENTRIES_DIR,
    renderedPath,
    resolvePublicPath,
} from '../../build/asset-sources.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const context = vm.createContext({ window: {}, URL, Date, console });
for (const file of [
    'site/blog-module/taxonomy.js',
    'site/scripts/author/article-index.js',
    'site/scripts/author/research-assistant.js',
]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
    if (file.includes('taxonomy')) context.window.F1S_TAXONOMY = context.F1S_TAXONOMY;
}
const api = context.window.F1S_RESEARCH;
const read = file => JSON.parse(fs.readFileSync(resolvePublicPath(root, file), 'utf8'));

test('related-articles finder reuses compact v2 decoding and actual taxonomy/date/author metadata', () => {
    const posts = api.decodeIndex(read(BLOG_INDEX_REL));
    assert.ok(posts.length > 400);
    const cast = posts.find(post => post.id === '20261010J');
    assert.equal(cast.category, 'Betting');
    assert.equal(cast.date, '2026-10-10');
    assert.equal(cast.author, 'Giannis Poulikidis');
    assert.equal(cast.url, '/blog-module/blog-entries/20261010J/article.html');
    assert.throws(() => api.decodeIndex({ v: 1, p: [] }), /v2/);
});

const base = { categories: ['Analysis'], author: 'Author', date: '2026-10-01', tags: [], excerpt: '' };
const ids = hits => Array.from(hits, hit => hit.post.id).join(',');

test('ranking: more query words first, then headline > specific tag > excerpt > author, newer then ID on ties', () => {
    const posts = [
        { ...base, id: 'author', title: 'Other', author: 'Hamilton' },
        { ...base, id: 'excerpt', title: 'Other', excerpt: 'Hamilton wins' },
        { ...base, id: 'tag', title: 'Other', tags: ['Hamilton'] },
        { ...base, id: 'title', title: 'Hamilton wins' },
        { ...base, id: 'stem', title: 'Hamiltons' },
    ];
    assert.equal(ids(api.search(posts, 'Hamilton')), 'title,stem,tag,excerpt,author');
    assert.equal(
        api.search([{ ...base, id: 'year', title: '2026 review' }], '20261').length,
        0,
        'numbers match exactly'
    );
    const coverage = [
        { ...base, id: 'one', title: 'Pole lap' },
        { ...base, id: 'both', title: 'Other', excerpt: 'pole at the Hungaroring' },
        { ...base, id: 'phrase', title: 'Hungaroring pole' },
        { ...base, id: 'scattered', title: 'Pole, then Hungaroring' },
    ];
    assert.equal(ids(api.search(coverage, 'Hungaroring pole')), 'phrase,scattered,both,one');
    const ties = [
        { ...base, id: 'b', title: 'Brno' },
        { ...base, id: 'a', title: 'Brno' },
        { ...base, id: 'new', title: 'Brno', date: '2026-10-05' },
    ];
    assert.equal(ids(api.search(ties, 'Brno')), 'new,a,b');
    assert.equal(
        ids(api.search(ties.slice().reverse(), 'Brno')),
        ids(api.search(ties, 'Brno')),
        'input order does not matter'
    );
    assert.deepEqual(api.search(ties, 'Brno'), api.search(ties, 'Brno'), 'repeatable');
    assert.equal(
        api.search(
            Array.from({ length: 40 }, (_, i) => ({ ...base, id: String(i), title: 'Hamilton' })),
            'Hamilton'
        ).length,
        24
    );
    assert.equal(
        api.search(
            [
                { ...base, id: 'exact', title: 'Ο τίτλος' },
                { ...base, id: 'x', title: 'Ο τίτλος, και άλλο' },
            ],
            'ο ΤΙΤΛΟΣ'
        )[0].reason,
        'Ακριβής τίτλος'
    );
});

test('Greek and Latin input ignore accents, case and final sigma; endings match by their beginning only', () => {
    const posts = [
        { ...base, id: 'gr', title: 'Grand Prix Ουγγαρίας: η ΝΊΚΗ' },
        { ...base, id: 'lat', title: 'McLaren in BAKU' },
    ];
    for (const query of ['ουγγαρια', 'ΟΥΓΓΑΡΊΑ', 'Ουγγαρίας', 'νικη', 'Νίκη'])
        assert.equal(ids(api.search(posts, query)), 'gr', query);
    for (const query of ['baku', 'Baku', 'mclaren']) assert.equal(ids(api.search(posts, query)), 'lat', query);
    assert.equal(api.search(posts, 'Hungary').length, 0);
    assert.equal(api.search(posts, 'Μπακού').length, 0);
    assert.equal(api.search([{ ...base, id: 'x', title: 'Ferrari' }], 'fer').length, 0);
});

test('generic tags, stop words, categories and article bodies never make a match; empty input finds nothing', () => {
    const posts = [
        {
            ...base,
            id: 'generic',
            title: 'Other',
            tags: ['F1', 'Racing', 'News', '2026', '2026 season', 'GP'],
            categories: ['News'],
        },
        { ...base, id: 'body', title: 'Other', body: 'Hamilton' },
    ];
    for (const query of ['F1', 'Racing', 'News', '2026', 'GP', 'του', 'και', 'the'])
        assert.equal(api.search(posts, query).length, 0, query);
    assert.equal(api.search(posts, 'Hamilton').length, 0);
    for (const query of ['', '   ', '!!!', '—']) assert.deepEqual(Array.from(api.search(posts, query)), []);
    const hit = api.search([{ ...base, id: 'specific', title: 'Other', tags: ['F1', 'Benetton'] }], 'Benetton')[0];
    assert.equal(hit.reason, 'Ετικέτες: Benetton');
    assert.equal(api.search([{ ...base, id: 'none', title: 'Other' }], 'Benetton').length, 0);
});

test('only published stories on the permanent article route are candidates; Greek IDs stay percent-encoded', () => {
    const decode = rows =>
        api.eligible(
            api.decodeIndex({
                v: 2,
                a: ['Author'],
                c: ['News'],
                t: [],
                p: rows.map(([id, date]) => [id, 'Τίτλος ' + id, 0, date, 400, 188, '', '1 min', [0], []]),
            }),
            '2026-10-26'
        );
    const posts = decode([
        ['20261026G', '2026-10-26'],
        ['20261025W', '2026-10-25'],
        ['20261027G', '2026-10-27'],
        ['20261001Λ', '2026-10-01'],
    ]);
    assert.deepEqual(
        posts.map(post => post.id),
        ['20261026G', '20261025W', '20261001Λ'],
        'same day kept, future excluded'
    );
    assert.equal(posts[2].url, '/blog-module/blog-entries/20261001%CE%9B/article.html');
    const forged = { ...posts[0], url: '/generate.html' };
    const foreign = { ...posts[0], url: 'https://example.com/blog-module/blog-entries/x/article.html' };
    assert.deepEqual(
        api.eligible(
            [
                forged,
                foreign,
                { ...posts[0], date: 'soon' },
                { ...posts[0], url: '/blog-module/blog-entries/OTHER/article.html' },
            ],
            '2026-10-26'
        ),
        []
    );
});

test('the real published index holds no retired, future or missing destinations', () => {
    const posts = api.decodeIndex(read(BLOG_INDEX_REL));
    const today = context.F1S_TAXONOMY.athensDay();
    const live = api.eligible(posts, today);
    assert.equal(live.length, posts.filter(post => post.date <= today).length);
    const retired = read('config/editorial/retired-articles.json').retired.map(entry => entry.id);
    assert.deepEqual(retired.slice().sort(), ['20260227Τ', '20260822G']);
    for (const id of retired) {
        assert.equal(
            live.some(post => post.id === id),
            false,
            id
        );
        assert.equal(api.search(live, id).length, 0, id);
    }
    for (const post of live)
        assert.ok(fs.existsSync(renderedPath(root, `${PUBLIC_BLOG_ENTRIES_DIR}/${post.id}/article.html`)), post.id);
});

test('Markdown links use the author-supplied phrase and the exact canonical path, never the old headline', () => {
    const post = api.eligible(
        api.decodeIndex({
            v: 2,
            a: ['A'],
            c: ['News'],
            t: [],
            p: [['20261001Λ', 'Παλιός τίτλος', 0, '2026-10-01', 400, 188, '', '1 min', [0], []]],
        }),
        '2026-10-26'
    )[0];
    assert.equal(
        api.markdownLink('  η νίκη στην Ουγγαρία ', post),
        '[η νίκη στην Ουγγαρία](/blog-module/blog-entries/20261001%CE%9B/article.html)'
    );
    for (const anchor of ['', '   ', null]) assert.throws(() => api.markdownLink(anchor, post), /Φράση συνδέσμου/);
    for (const anchor of ['με [αγκύλη]', 'δύο\nγραμμές', 'x'.repeat(201)])
        assert.throws(() => api.markdownLink(anchor, post), /μία γραμμή/);
    assert.throws(() => api.markdownLink('φράση', { ...post, url: 'javascript:alert(1)' }), /έγκυρη διεύθυνση/);
});

test('accepted targets are found by natural metadata searches', () => {
    const live = api.eligible(api.decodeIndex(read(BLOG_INDEX_REL)), '2026-10-26');
    const rank = (query, id) => api.search(live, query).findIndex(hit => hit.post.id === id) + 1;
    for (const [query, id] of [
        ['Hungary pole', '20260725W'],
        ['νίκη Norris', '20260727G'],
        ['McLaren Baku upgrade', '20260928G'],
        ['Brno Sprint', '20260620W'],
        ['Gridcast Singapore', '20261008J'],
        ['Spa 1995 Schumacher', '20260418W'],
    ])
        assert.equal(rank(query, id), 1, query);
    assert.ok(rank('GridCast', '20261008J') <= 8);
});

test('related-articles script avoids HTML injection sinks and credential/storage access', () => {
    const source = fs.readFileSync(path.join(root, 'site/scripts/author/research-assistant.js'), 'utf8');
    assert.doesNotMatch(
        source,
        /innerHTML|outerHTML|insertAdjacentHTML|document\.write|localStorage|sessionStorage|indexedDB|api\.github\.com/
    );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHubModels } from '../hub-model.mjs';
import { createPublicationModels } from '../hub-publication.mjs';
import { renderHub } from '../hub-render.mjs';

const registry = JSON.parse(readFileSync(new URL('../../../data/race-desk/registry.v1.json', import.meta.url)));
const lock = JSON.parse(readFileSync(new URL('../../../config/ecosystem-sources.json', import.meta.url)));
const models = createHubModels(registry, lock, { currentYear: 2026 });
const model = () => ({
    ...structuredClone(models.find(item => item.raceId === '2026-singapore-gp')),
    stories: [],
    timeline: { status: 'unavailable', reason: 'unmapped' },
    pace: { schemaVersion: 1, raceId: '2026-singapore-gp', status: 'unavailable', reason: 'unmapped' },
});

test('renders static schedule, canonical metadata, includes and tool destinations', () => {
    const race = model(),
        html = renderHub(race);
    for (const partial of ['head-meta', 'nav', 'cookie-banner', 'footer'])
        assert.ok(html.includes(`<!-- @include partials/${partial}.html -->`));
    assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1);
    assert.equal((html.match(/property="og:url"/g) ?? []).length, 1);
    assert.match(html, /<a class="race-desk-skip" href="#main"/);
    assert.match(html, /<caption>Καταγεγραμμένες προγραμματισμένες ενάρξεις/);
    assert.match(
        html,
        /class="race-desk-table-wrap" role="region" tabindex="0" aria-label="Πίνακας προγράμματος" aria-describedby="schedule-scroll-hint"/
    );
    assert.match(html, /id="schedule-scroll-hint"[^>]*>Κύλησε οριζόντια/);
    for (const session of race.sessions) {
        if (session.startUtc) {
            assert.ok(
                html.includes(`<time datetime="${session.startUtc}">${session.utcTime.date} · ${session.utcTime.time}`)
            );
            assert.ok(!html.includes(`>${session.startUtc}</time>`));
        }
        if (session.athensTime) assert.ok(html.includes(session.athensTime.offset));
    }
    for (const tool of race.tools) assert.ok(html.includes(tool.url.replaceAll('&', '&amp;')));
    assert.match(html, /Έλεγχος πηγής/);
    assert.match(html, /<details><summary>Στοιχεία τεκμηρίου<\/summary>/);
    assert.match(html, /Δεδομένα περιόδου: μη συνδεδεμένα σε αυτή τη σελίδα/);
    assert.match(html, /Η λίστα μπορεί να είναι ελλιπής/);
    assert.match(html, /images\/brand\/f1s-og-default\.jpg/);
    assert.match(html, /href="\/styles\/home-fonts\.css"/);
    assert.doesNotMatch(html, /href="\/styles\/fonts\.css"/);
    assert.match(html, /Ελεύθερες δοκιμές 1/);
    assert.match(html, /Κατατακτήριες Sprint/);
    assert.match(html, /Προεπισκόπηση TYRES/);
    assert.doesNotMatch(html, /dateModified|lastmod|<iframe|<noscript|schema\.org/i);
});

test('escapes supplied data and suppresses unsafe links', () => {
    const race = model();
    race.displayName = '<img src=x onerror="bad">';
    race.venue.name = '<Relocated & circuit>';
    race.sources[0].id = '<source>';
    race.sources[0].url = 'javascript:alert(1)';
    race.tools[0].url = 'javascript:alert(2)';
    const html = renderHub(race);
    assert.match(html, /&lt;img src=x onerror=&quot;bad&quot;&gt;/);
    assert.match(html, /&lt;Relocated &amp; circuit&gt;/);
    assert.match(html, /&lt;source&gt;/);
    assert.doesNotMatch(html, /href="javascript:/);
    assert.match(html, /Σύνδεσμος πηγής μη διαθέσιμος/);
});

test('labels each main-repository source by what it is, not by repository', () => {
    const race = model(),
        grid = race.sources.find(source => source.path.startsWith('standings/rounds/'));
    const blob = path =>
        `https://github.com/georgiosbalatzis/f1StoriesPage/blob/0000000000000000000000000000000000000000/${path}`;
    for (const path of ['docs/race-desk-r06-openf1-identity.md', 'data/race-desk/other.json'])
        race.sources.push({ ...grid, id: path, path, url: blob(path) });
    const html = renderHub(race),
        label = path => html.match(new RegExp(`<a href="[^"]*/${path}">([^<]+)</a>`))?.[1];
    assert.equal(label(grid.path), 'Στιγμιότυπο THE GRID');
    assert.equal(label('docs/race-desk-r06-openf1-identity.md'), 'Τεκμηρίωση ταυτότητας OpenF1');
    assert.equal(label('data/race-desk/other.json'), 'Εγγραφή πηγής');
});

test('preserves recorded sprint order, null times and unavailable selections', () => {
    const race = model();
    race.displayName = 'Bahrain GP in Malaysia';
    race.sessions = [
        { kind: 'qualifying', startUtc: null, venueTime: null, athensTime: null },
        { kind: 'sprint', startUtc: null, venueTime: null, athensTime: null },
    ];
    race.tools = race.tools.map(tool => ({ ...tool, kind: 'generic' }));
    const html = renderHub(race);
    assert.match(html, /Bahrain GP in Malaysia/);
    assert.ok(html.indexOf('Κατατακτήριες<small>') < html.indexOf('Sprint<small>'));
    assert.equal((html.match(/Μη διαθέσιμο/g) ?? []).length, 6);
    assert.match(html, /Γενική προβολή · επίλεξε αγώνα/);
    race.sessions = [];
    race.sources = [];
    const empty = renderHub(race);
    assert.match(empty, /Δεν υπάρχουν καταγεγραμμένες περίοδοι διαθέσιμες/);
    assert.match(empty, /Δεν υπάρχουν διαθέσιμες πηγές/);
});

test('gated official capture and local registry retain distinct attribution and dates', () => {
    const evidence = JSON.parse(readFileSync(new URL('../../../data/race-desk/hub-evidence.v1.json', import.meta.url)));
    const race = createPublicationModels(registry, lock, evidence, { currentYear: 2026 }).find(
        item => item.raceId === '2026-japanese-gp'
    );
    race.stories = [];
    race.timeline = { status: 'unavailable', reason: 'unmapped' };
    race.pace = { schemaVersion: 1, raceId: '2026-japanese-gp', status: 'unavailable', reason: 'unmapped' };
    const html = renderHub(race);
    assert.match(html, /<h1>Japanese Grand Prix/);
    assert.match(html, /Suzuka Circuit/);
    assert.ok(html.includes(`href="${race.scheduleEvidence.url}"`));
    assert.ok(html.indexOf('Πρόγραμμα και ονομασία από') < html.indexOf('<h1>'));
    assert.ok(html.includes(`datetime="${race.scheduleEvidence.observedAt}"`));
    assert.match(html, /Ανάγνωση πηγής:/);
    assert.match(html, /Έλεγχος πηγής:/);
    assert.match(html, /Επίσημη πηγή προγράμματος και ονομασίας/);
    assert.match(html, /Τοπικό μητρώο · αντιστοίχιση και ζώνη ώρας/);
    assert.ok(html.includes(race.localIdentity.venue.name));
    assert.ok(html.includes(race.scheduleEvidence.sha256));
    assert.match(html, /ελέγχθηκε μόνο η συμφωνία της απόκλισης ώρας/);
    assert.match(html, /Καταγεγραμμένο πρόγραμμα Formula 1/);
    assert.doesNotMatch(html, /dateModified|lastmod/i);
    race.scheduleEvidence.title = '<unsafe & title>';
    race.localIdentity.eventName = '<unsafe alias>';
    const hostile = renderHub(race);
    assert.match(hostile, /&lt;unsafe &amp; title&gt;/);
    assert.match(hostile, /&lt;unsafe alias&gt;/);
});

test('session rows distinguish captured empty, unmapped and uncaptured results', () => {
    const race = model();
    race.sessions = ['race', 'qualifying', 'sprint'].map(kind => ({ kind }));
    const unavailable = reason => ({ status: 'unavailable', reason, source: null });
    race.results = {
        classifications: {
            race: unavailable('unmapped-race'),
            qualifying: unavailable('uncaptured-session'),
            sprint: unavailable('provider-empty'),
        },
        comparison: unavailable('missing-snapshot'),
    };
    const html = renderHub(race);
    assert.match(html, /Αγώνας<small>Δεν υπάρχει αντιστοίχιση/);
    assert.match(html, /Κατατακτήριες<small>Δεν υπάρχει καταγεγραμμένη απόκριση/);
    assert.match(html, /Sprint<small>Η καταγεγραμμένη απόκριση της πηγής δεν περιέχει αποτελέσματα/);
    for (const heading of [
        '02 / ΑΠΟΤΕΛΕΣΜΑΤΑ',
        '03 / ΧΡΟΝΟΛΟΓΙΟ ΑΓΩΝΑ',
        '04 / ΡΥΘΜΟΣ ΑΓΩΝΑ &amp; STINTS',
        '05 / ΕΡΓΑΛΕΙΑ',
        '06 / ΙΣΤΟΡΙΕΣ',
        '07 / ΤΕΚΜΗΡΙΩΣΗ',
    ])
        assert.ok(html.includes(heading));
    race.results = null;
    const withoutResults = renderHub(race);
    for (const heading of [
        '02 / ΧΡΟΝΟΛΟΓΙΟ ΑΓΩΝΑ',
        '03 / ΡΥΘΜΟΣ ΑΓΩΝΑ &amp; STINTS',
        '04 / ΕΡΓΑΛΕΙΑ',
        '05 / ΙΣΤΟΡΙΕΣ',
        '06 / ΤΕΚΜΗΡΙΩΣΗ',
    ])
        assert.ok(withoutResults.includes(heading));
    assert.doesNotMatch(html, /δεν (?:διεξήχθη|υπήρξε) sprint/i);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extraPagesRefreshDue, freshTyresDeployment } from './race-window.mjs';

function calendar(year, dates) {
    return Response.json({
        MRData: {
            total: String(dates.length),
            RaceTable: {
                season: String(year),
                Races: dates.map(date => ({ date })),
            },
        },
    });
}

test('extra refreshes run from 17 days before the race through the day after', async () => {
    const fetch = async url => {
        assert.match(url, /2028\.json\?limit=100$/);
        return calendar(2028, ['2028-03-07']);
    };
    for (const [day, expected] of [
        ['2028-02-18', false],
        ['2028-02-19', true],
        ['2028-03-08', true],
        ['2028-03-09', false],
    ]) {
        assert.equal(await extraPagesRefreshDue(new Date(`${day}T18:41:00Z`), fetch), expected, day);
    }
});

test('the legacy gate handles New Year and a calendar with no published rounds', async () => {
    const fetch = async url => (url.includes('/2026.json') ? calendar(2026, ['2026-01-03']) : calendar(2025, []));
    assert.equal(await extraPagesRefreshDue(new Date('2025-12-20T12:41:00Z'), fetch), true);
    assert.equal(
        await extraPagesRefreshDue(new Date('2026-01-01T12:41:00Z'), async url =>
            url.includes('/2025.json') ? calendar(2025, ['2025-12-31']) : calendar(2026, [])
        ),
        true
    );
    assert.equal(
        await extraPagesRefreshDue(new Date('2026-01-01T12:41:00Z'), async url =>
            calendar(url.includes('/2025.json') ? 2025 : 2026, [])
        ),
        false
    );
});

test('the checked-in timetable controls 2027 independently of Jolpica', async () => {
    const forbidden = async () => assert.fail('the official season needs no fetch');
    for (const [instant, expected] of [
        ['2027-02-25T11:29:00Z', false],
        ['2027-02-25T11:30:00Z', true],
        ['2027-08-15T12:41:00Z', false],
        ['2027-11-21T14:00:00Z', true],
        ['2027-12-13T13:00:00Z', false],
    ]) {
        assert.equal(await extraPagesRefreshDue(new Date(instant), forbidden), expected, instant);
    }
});

test('an unavailable or malformed calendar preserves the extra refresh', async t => {
    const warning = t.mock.method(console, 'warn', () => {});
    const now = new Date('2026-02-15T12:41:00Z');
    assert.equal(await extraPagesRefreshDue(now, async () => new Response('', { status: 503 })), true);
    assert.equal(await extraPagesRefreshDue(now, async () => calendar(2026, ['2026-02-29'])), true);
    assert.equal(
        await extraPagesRefreshDue(now, async () =>
            Response.json({
                MRData: { total: '24', RaceTable: { season: '2026', Races: [] } },
            })
        ),
        true
    );
    assert.equal(warning.mock.callCount(), 3);
});

test('only a recent deployed TYRES refresh of the current main skips an extra Pages build', async () => {
    const main = 'a'.repeat(40);
    const now = new Date('2027-03-15T00:41:00Z');
    const manifest = (sourceSha, at) => async () =>
        Response.json({
            applications: [
                { application: 'main', sourceSha },
                { application: 'tyres', data: { refresh: { at } } },
            ],
        });
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-14T23:10:00Z')), true);
    assert.equal(await freshTyresDeployment(main, now, manifest('b'.repeat(40), '2027-03-14T23:10:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-14T21:41:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-15T00:42:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, async () => new Response('', { status: 503 })), false);
});

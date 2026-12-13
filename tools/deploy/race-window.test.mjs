import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extraPagesRefreshDue } from './race-window.mjs';

function calendar(year, dates) {
    return Response.json({ MRData: { total: String(dates.length), RaceTable: {
        season: String(year), Races: dates.map(date => ({ date }))
    } } });
}

test('extra refreshes run from 17 days before the race through the day after', async () => {
    const fetch = async url => {
        assert.match(url, /2027\.json\?limit=100$/);
        return calendar(2027, ['2027-03-07']);
    };
    for (const [day, expected] of [['2027-02-17', false], ['2027-02-18', true], ['2027-03-08', true], ['2027-03-09', false]]) {
        assert.equal(await extraPagesRefreshDue(new Date(`${day}T18:41:00Z`), fetch), expected, day);
    }
});

test('the gate handles New Year and a calendar with no published rounds', async () => {
    const fetch = async url => url.includes('/2027.json') ? calendar(2027, ['2027-01-03']) : calendar(2026, []);
    assert.equal(await extraPagesRefreshDue(new Date('2026-12-20T12:41:00Z'), fetch), true);
    assert.equal(await extraPagesRefreshDue(new Date('2027-01-01T12:41:00Z'), async url =>
        url.includes('/2026.json') ? calendar(2026, ['2026-12-31']) : calendar(2027, [])), true);
    assert.equal(await extraPagesRefreshDue(new Date('2027-01-01T12:41:00Z'), async url =>
        calendar(url.includes('/2026.json') ? 2026 : 2027, [])), false);
});

test('an unavailable or malformed calendar preserves the extra refresh', async t => {
    const warning = t.mock.method(console, 'warn', () => {});
    const now = new Date('2027-02-15T12:41:00Z');
    assert.equal(await extraPagesRefreshDue(now, async () => new Response('', { status: 503 })), true);
    assert.equal(await extraPagesRefreshDue(now, async () => calendar(2027, ['2027-02-29'])), true);
    assert.equal(await extraPagesRefreshDue(now, async () => Response.json({
        MRData: { total: '24', RaceTable: { season: '2027', Races: [] } }
    })), true);
    assert.equal(warning.mock.callCount(), 3);
});

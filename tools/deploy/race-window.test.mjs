import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extraPagesRefreshDue, freshTyresDeployment, tyresLookupDates } from './race-window.mjs';

test('2027 lookup dates are 1 day before each round local first session, including Wednesday for Las Vegas', () => {
    assert.deepEqual(tyresLookupDates(), [
        '2027-03-11',
        '2027-03-18',
        '2027-04-01',
        '2027-04-08',
        '2027-04-15',
        '2027-04-29',
        '2027-05-20',
        '2027-06-03',
        '2027-06-17',
        '2027-07-01',
        '2027-07-08',
        '2027-07-22',
        '2027-07-29',
        '2027-09-02',
        '2027-09-09',
        '2027-09-23',
        '2027-09-30',
        '2027-10-07',
        '2027-10-21',
        '2027-10-28',
        '2027-11-04',
        '2027-11-17',
        '2027-12-02',
        '2027-12-09',
    ]);
});

test('scheduled TYRES refreshes run only on the 24 exact 2027 pre-weekend dates and never in 2026', async () => {
    for (const [instant, expected] of [
        ['2026-12-17T11:30:00Z', false],
        ['2026-03-11T11:30:00Z', false],
        ['2027-03-10T11:30:00Z', false],
        ['2027-03-11T11:30:00Z', true],
        ['2027-03-12T11:30:00Z', false],
        ['2027-08-15T11:30:00Z', false],
        ['2027-09-30T11:30:00Z', true],
        ['2027-11-17T11:30:00Z', true],
        ['2027-11-18T11:30:00Z', false],
        ['2027-12-09T11:30:00Z', true],
        ['2027-12-10T11:30:00Z', false],
        ['2028-03-11T11:30:00Z', false],
    ]) {
        assert.equal(await extraPagesRefreshDue(new Date(instant)), expected, instant);
    }
});

test('only a recent deployed TYRES refresh of the current main skips a scheduled Pages build', async () => {
    const main = 'a'.repeat(40);
    const now = new Date('2027-03-11T11:30:00Z');
    const manifest = (sourceSha, at) => async () =>
        Response.json({
            applications: [
                { application: 'main', sourceSha },
                { application: 'tyres', data: { refresh: { at } } },
            ],
        });
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-11T10:00:00Z')), true);
    assert.equal(await freshTyresDeployment(main, now, manifest('b'.repeat(40), '2027-03-11T10:00:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-11T08:30:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, manifest(main, '2027-03-11T11:31:00Z')), false);
    assert.equal(await freshTyresDeployment(main, now, async () => new Response('', { status: 503 })), false);
});

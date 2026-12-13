import assert from 'node:assert/strict';
import { test } from 'node:test';
import { officialCalendar } from './race-calendar.mjs';
import { calendarCron, scheduledStandingsTask } from './standings-schedule.mjs';

const ready = { debrief: () => true, results: () => true };
const missing = { debrief: () => false, results: () => false };
const due = (instant, snapshots = missing) => scheduledStandingsTask(calendarCron, new Date(instant), snapshots);

test('the official calendar has 24 UTC timetables and 10 sprint weekends', () => {
    assert.equal(officialCalendar.rounds.length, 24);
    assert.equal(officialCalendar.rounds.filter(round => round.sessions.sprint).length, 10);
    for (const [index, round] of officialCalendar.rounds.entries()) {
        assert.equal(round.round, index + 1);
        assert.match(round.source, /^https:\/\/www\.formula1\.com\/en\/racing\/2027\//);
        assert.ok(new Intl.DateTimeFormat('en', { timeZone: round.timeZone }));
        assert.equal(Object.keys(round.sessions).length, 5);
        for (const { start, end } of Object.values(round.sessions)) {
            assert.match(start, /^2027-\d\d-\d\dT\d\d:\d\d:00Z$/);
            assert.ok(Number.isFinite(Date.parse(start)));
            if (end) assert.ok(Date.parse(end) > Date.parse(start));
        }
    }
});

test('the gate selects a Friday debrief, sprint-only standings and race recovery', () => {
    assert.equal(due('2027-03-12T18:13:59Z'), '');
    assert.equal(due('2027-03-12T18:14:00Z'), 'debrief');
    assert.equal(due('2027-03-12T18:19:00Z', ready), '');
    assert.equal(due('2027-03-14T00:19:00Z', ready), 'sprint');
    assert.equal(due('2027-03-14T06:19:00Z', ready), '');
    assert.equal(due('2027-03-14T18:19:00Z'), '');
    assert.equal(due('2027-03-14T19:00:00Z'), 'race');
    assert.equal(due('2027-03-15T12:19:00Z', { ...ready, results: () => false }), 'race');
    assert.equal(due('2027-03-15T12:19:00Z', ready), '');
    assert.equal(due('2027-03-16T15:00:00Z'), '');
    assert.equal(due('2027-08-15T12:19:00Z'), '');
});

test('ordinary qualifying, the Mexico FP2 ambiguity, and Saturday-night Las Vegas route correctly', () => {
    assert.equal(due('2027-03-21T00:19:00Z', ready), '');
    assert.equal(due('2027-10-29T23:59:59Z'), '');
    assert.equal(due('2027-10-30T00:00:00Z'), 'debrief');
    assert.equal(due('2027-11-21T06:19:00Z'), '');
    assert.equal(due('2027-11-21T12:19:00Z'), 'race');
    assert.equal(scheduledStandingsTask('59 23 * * 5', new Date('2026-12-18T21:59:00Z'), missing), 'standings');
    assert.equal(scheduledStandingsTask('59 23 * * 5', new Date('2027-03-12T21:59:00Z'), missing), '');
});

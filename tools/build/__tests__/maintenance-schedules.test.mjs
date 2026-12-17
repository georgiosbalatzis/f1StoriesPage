import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { tyresLookupDates } from '../../deploy/race-window.mjs';

const read = file => fs.readFileSync(new URL(`../../../.github/workflows/${file}`, import.meta.url), 'utf8');
const maintenance = read('publish-blog.yml');
const pages = read('deploy-pages.yml');
const job = (workflow, name) => workflow.split(`\n  ${name}:\n`)[1].split(/\n {2}[a-z_]+:\n/)[0];
const schedules = workflow =>
    [...workflow.matchAll(/- cron: '([^']+)'\n\s+timezone: ([^\n]+)/g)].map(([, cron, timezone]) => ({
        cron,
        timezone,
    }));

test('scheduled standings checks use the calendar gate and manual standings skips it', () => {
    const condition = name => job(maintenance, name).match(/if: \$\{\{(.*?)\}\}/)[1];
    const gate = new Function('github', `return (${condition('standings_schedule')});`);
    const refresh = new Function('needs', 'inputs', 'cancelled', `return (${condition('refresh_standings_data')});`);
    assert.equal(gate({ event_name: 'schedule' }), true);
    assert.equal(gate({ event_name: 'workflow_dispatch' }), false);
    assert.equal(gate({ event_name: 'push' }), false);
    assert.match(maintenance, /cron: '19 0,6,12,18 \* \* \*'/);
    const needs = task => ({ standings_schedule: { outputs: { task } } });
    for (const task of ['debrief', 'sprint', 'race', 'standings'])
        assert.equal(
            refresh(needs(task), {}, () => false),
            true
        );
    assert.equal(
        refresh(needs(''), {}, () => false),
        false
    );
    assert.equal(
        refresh(needs(''), { task: 'standings' }, () => false),
        true
    );
    assert.equal(
        refresh(needs(''), { task: 'blog' }, () => false),
        false
    );
    assert.equal(
        refresh(needs('standings'), {}, () => true),
        false
    );
});

const athens = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Athens',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
});
function matches(cron, instant) {
    const parts = Object.fromEntries(athens.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    const [minute, hour, day, month, weekday] = cron.split(' ');
    // These schedules use only numeric lists and wildcards, with no month/day filters.
    assert.equal(day, '*');
    assert.equal(month, '*');
    const accepts = (field, value) => field === '*' || field.split(',').map(Number).includes(Number(value));
    return (
        accepts(minute, parts.minute) &&
        accepts(hour, parts.hour) &&
        accepts(weekday, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday))
    );
}

test('Athens slots keep their local times across spring and autumn DST changes', () => {
    const cases = [
        ['59 23 * * 5', '2026-03-27T21:59:00Z'],
        ['1 7 * * 1,6', '2026-03-28T05:01:00Z'],
        ['1 7 * * 1,6', '2026-03-30T04:01:00Z'],
        ['59 23 * * 5', '2026-10-23T20:59:00Z'],
        ['1 7 * * 1,6', '2026-10-24T04:01:00Z'],
        ['1 7 * * 1,6', '2026-10-26T05:01:00Z'],
    ];
    const crons = schedules(maintenance).map(({ cron }) => cron);
    for (const [cron, instant] of cases) {
        assert.ok(crons.includes(cron));
        assert.equal(matches(cron, instant), true, `${cron}: ${instant}`);
        assert.equal(matches(cron, Date.parse(instant) + 60 * 60 * 1000), false, `${cron}: wrong offset`);
    }
});

test('one legacy week has three data refreshes without offset-only runs', () => {
    for (const start of [
        '2026-01-12T00:00:00Z',
        '2026-07-13T00:00:00Z',
        '2026-03-23T00:00:00Z',
        '2026-10-19T00:00:00Z',
    ]) {
        for (const [workflow, expected] of [[maintenance, 3]]) {
            const entries = schedules(workflow);
            assert.equal(entries.length, 2);
            for (const entry of entries) assert.equal(entry.timezone, 'Europe/Athens');
            const minutes = [...new Set(entries.flatMap(({ cron }) => cron.split(' ')[0].split(',').map(Number)))];
            let count = 0;
            for (let hour = 0; hour < 7 * 24; hour++) {
                for (const minute of minutes) {
                    const instant = Date.parse(start) + hour * 3600000 + minute * 60000;
                    count += entries.filter(({ cron }) => matches(cron, instant)).length;
                }
            }
            assert.equal(count, expected, start);
        }
    }
});

test('TYRES Pages runs only on the 24 exact 2027 pre-weekend dates at 11:30 UTC', () => {
    const crons = [...pages.matchAll(/- cron: '([^']+)'(\n\s+timezone:)?/g)];
    assert.ok(
        crons.every(([, , timezone]) => !timezone),
        'Pages schedules are UTC'
    );
    const expanded = crons
        .flatMap(([, cron]) => {
            const [minute, hour, days, month, weekday] = cron.split(' ');
            assert.equal(minute, '30', cron);
            assert.equal(hour, '11', cron);
            assert.equal(weekday, '*', cron);
            return days.split(',').map(day => `2027-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
        })
        .sort();
    assert.deepEqual(expanded, tyresLookupDates());
    assert.doesNotMatch(job(pages, 'gate'), /slot=daily/);
});

test('TYRES pin updates require manual dispatch', () => {
    const tyresPin = read('tyres-pin.yml');
    assert.match(tyresPin, /^on:\n {2}workflow_dispatch:\n\npermissions:/m);
});

test('every maintenance and Pages runner job has a bounded timeout', () => {
    for (const [workflow, names] of [
        [maintenance, ['changes', 'standings_schedule', 'refresh_standings_data', 'publish_data']],
        [pages, ['build', 'deploy']],
    ])
        for (const name of names) {
            const minutes = Number(job(workflow, name).match(/timeout-minutes: (\d+)/)?.[1]);
            assert.ok(minutes >= 5 && minutes <= 30, `${name} has a timeout between 5 and 30 minutes`);
        }
});

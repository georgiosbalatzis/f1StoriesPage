import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DAY, HOUR, officialCalendar } from './race-calendar.mjs';

export const calendarCron = '19 0,6,12,18 * * *';
const legacyCrons = new Set(['59 23 * * 5', '1 7 * * 1,6']);

const standingsRoot = new URL('../../site/standings/', import.meta.url);

function readSnapshot(file) {
    try {
        return JSON.parse(readFileSync(new URL(file, standingsRoot), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`Could not read ${file}: ${error.message}`);
        return null;
    }
}

function debriefReady(round, session) {
    const snapshot = readSnapshot('debrief-cache.json');
    const expectedSession = round.sessions.sprint ? 'Sprint Qualifying' : 'Practice 2';
    return (
        snapshot?.season === officialCalendar.season &&
        snapshot.rounds?.some(
            item =>
                item.round === round.round &&
                item.date === session.start.slice(0, 10) &&
                item.singleLapSession === expectedSession &&
                item.singleLap?.length &&
                item.longRun?.length
        )
    );
}

function resultsReady(round) {
    const snapshot = readSnapshot('standings-cache.json');
    const drivers = snapshot?.driverStandings?.MRData?.StandingsTable;
    const teams = snapshot?.constructorStandings?.MRData?.StandingsTable;
    if (
        ![drivers, teams].every(
            table => +table?.season === officialCalendar.season && +table.StandingsLists?.[0]?.round >= round.round
        )
    )
        return false;
    if (!existsSync(new URL(`rounds/${officialCalendar.season}-${round.round}.json`, standingsRoot))) return false;
    const dirtyAir = readSnapshot('dirty-air/index.json');
    const race = Date.parse(round.sessions.race.start);
    return (
        dirtyAir?.year === officialCalendar.season &&
        dirtyAir.sessions?.some(
            session => session.maxLaps > 0 && Math.abs(Date.parse(session.date_start) - race) <= 12 * HOUR
        )
    );
}

export function scheduledStandingsTask(schedule, now, ready = { debrief: debriefReady, results: resultsReady }) {
    if (now.getUTCFullYear() !== officialCalendar.season) {
        return legacyCrons.has(schedule) ? 'standings' : '';
    }
    if (schedule !== calendarCron) return '';
    for (const round of officialCalendar.rounds) {
        const { practice2, sprintQualifying, sprint, qualifying, race } = round.sessions;
        const debrief = sprintQualifying || practice2;
        const raceStart = Date.parse(race.start);
        if (now >= raceStart + 4 * HOUR && now < raceStart + 2 * DAY) {
            return !ready.results(round) || !ready.debrief(round, debrief) ? 'race' : '';
        }

        // Sprint points can reach standings before the Grand Prix. Give the providers time after qualifying.
        if (sprint) {
            const sprintReady = Math.max(Date.parse(sprint.end), Date.parse(qualifying.end)) + 2 * HOUR;
            if (now >= sprintReady && now < Math.min(sprintReady + 6 * HOUR, raceStart)) return 'sprint';
        }

        // Mexico's FP2 end matches its start on the published timetable. Use the standard one-hour duration.
        const debriefEnd = debrief.end ? Date.parse(debrief.end) : Date.parse(debrief.start) + HOUR;
        if (now >= debriefEnd + 2 * HOUR && now < raceStart && !ready.debrief(round, debrief)) return 'debrief';
    }
    return '';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    console.log(scheduledStandingsTask(process.env.SCHEDULE, new Date()));
}

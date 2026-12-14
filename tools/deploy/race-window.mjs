import { pathToFileURL } from 'node:url';
import { jolpicaCalendarRows, jolpicaCalendarUrl, jolpicaRaceDay } from '../build/jolpica-calendar.mjs';

import { DAY, HOUR, officialCalendar } from './race-calendar.mjs';

export async function extraPagesRefreshDue(now = new Date(), fetchCalendar = fetch) {
    if (now.getUTCFullYear() === officialCalendar.season) {
        return officialCalendar.rounds.some(
            ({ sessions }) =>
                now >= Date.parse(sessions.practice1.start) - 15 * DAY && now < Date.parse(sessions.race.start) + DAY
        );
    }
    const today = Date.parse(now.toISOString().slice(0, 10));
    // TYRES fetches forecasts 15 days ahead of the weekend. Race day is usually two days after it starts.
    const firstRaceDay = today - DAY;
    const lastRaceDay = today + 17 * DAY;
    const years = new Set([new Date(firstRaceDay).getUTCFullYear(), new Date(lastRaceDay).getUTCFullYear()]);
    try {
        const calendars = await Promise.all(
            [...years].map(async year => {
                const response = await fetchCalendar(jolpicaCalendarUrl(year), {
                    signal: AbortSignal.timeout(10000),
                    headers: { 'User-Agent': 'F1Stories/1.0 (+https://f1-stories.gr)' },
                });
                if (!response.ok) throw new Error(`Jolpica calendar HTTP ${response.status} for ${year}`);
                return jolpicaCalendarRows(await response.json(), year).map(race => jolpicaRaceDay(race?.date, year));
            })
        );
        return calendars.flat().some(day => day >= firstRaceDay && day <= lastRaceDay);
    } catch (error) {
        console.warn(`Race calendar unavailable, keeping the scheduled refresh: ${error.message}`);
        return true;
    }
}

export async function freshTyresDeployment(mainSha, now = new Date(), fetchManifest = fetch) {
    if (!/^[a-f0-9]{40}$/.test(mainSha ?? '')) return false;
    try {
        const response = await fetchManifest('https://f1-stories.gr/deployment-manifest.json', {
            signal: AbortSignal.timeout(8000),
            cache: 'no-store',
        });
        if (!response.ok) return false;
        const { applications } = await response.json();
        if (applications.find(app => app.application === 'main')?.sourceSha !== mainSha) return false;
        const refreshed = Date.parse(applications.find(app => app.application === 'tyres')?.data?.refresh?.at);
        return refreshed <= now && now - refreshed < 3 * HOUR;
    } catch {
        return false;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const now = new Date();
    const due = process.argv[3] === 'daily' || (await extraPagesRefreshDue(now));
    console.log(due && !(await freshTyresDeployment(process.argv[2], now)));
}

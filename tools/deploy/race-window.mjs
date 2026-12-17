import { pathToFileURL } from 'node:url';

import { DAY, HOUR, officialCalendar } from './race-calendar.mjs';

function localDate(instant, timeZone) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        })
            .formatToParts(new Date(instant))
            .map(({ type, value }) => [type, value])
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Exact YYYY-MM-DD lookup dates: 1 calendar day before each round's local first session. */
export function tyresLookupDates(calendar = officialCalendar) {
    return calendar.rounds.map(({ timeZone, sessions }) => {
        const firstDay = Date.parse(`${localDate(sessions.practice1.start, timeZone)}T00:00:00Z`);
        return new Date(firstDay - DAY).toISOString().slice(0, 10);
    });
}

const scheduledDates = new Set(tyresLookupDates());

/** True only on the 24 pre-weekend lookup dates of the checked-in official season (never 2026). */
export async function extraPagesRefreshDue(now = new Date()) {
    if (now.getUTCFullYear() !== officialCalendar.season) return false;
    return scheduledDates.has(now.toISOString().slice(0, 10));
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
    const due = await extraPagesRefreshDue(now);
    console.log(due && !(await freshTyresDeployment(process.argv[2], now)));
}

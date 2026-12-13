import { pathToFileURL } from 'node:url';
import { jolpicaCalendarRows, jolpicaCalendarUrl, jolpicaRaceDay } from '../build/jolpica-calendar.mjs';

const DAY_MS = 86400000;

export async function extraPagesRefreshDue(now = new Date(), fetchCalendar = fetch) {
    const today = Date.parse(now.toISOString().slice(0, 10));
    // TYRES fetches forecasts 15 days ahead of the weekend. Race day is usually two days after it starts.
    const firstRaceDay = today - DAY_MS;
    const lastRaceDay = today + 17 * DAY_MS;
    const years = new Set([new Date(firstRaceDay).getUTCFullYear(), new Date(lastRaceDay).getUTCFullYear()]);
    try {
        const calendars = await Promise.all([...years].map(async year => {
            const response = await fetchCalendar(jolpicaCalendarUrl(year), {
                signal: AbortSignal.timeout(10000),
                headers: { 'User-Agent': 'F1Stories/1.0 (+https://f1-stories.gr)' }
            });
            if (!response.ok) throw new Error(`Jolpica calendar HTTP ${response.status} for ${year}`);
            return jolpicaCalendarRows(await response.json(), year).map(race => jolpicaRaceDay(race?.date, year));
        }));
        return calendars.flat().some(day => day >= firstRaceDay && day <= lastRaceDay);
    } catch (error) {
        console.warn(`Race calendar unavailable, keeping the scheduled refresh: ${error.message}`);
        return true;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    console.log(await extraPagesRefreshDue());
}

export const jolpicaCalendarUrl = year => `https://api.jolpi.ca/ergast/f1/${year}.json?limit=100`;

export function jolpicaCalendarRows(schedule, year) {
    const table = schedule?.MRData?.RaceTable;
    const races = table?.Races;
    if (
        !Array.isArray(races) ||
        races.length > 32 ||
        table.season !== String(year) ||
        schedule.MRData.total !== String(races.length)
    ) {
        throw new Error(`Jolpica returned an incomplete or invalid ${year} calendar`);
    }
    return races;
}

export function jolpicaRaceDay(date, year) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(`${year}-`)) {
        throw new Error(`Jolpica returned an invalid race date for ${year}`);
    }
    const day = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) {
        throw new Error(`Jolpica returned an invalid race date for ${year}`);
    }
    return day;
}

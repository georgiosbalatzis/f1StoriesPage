import { readFileSync } from 'node:fs';

export const officialCalendar = JSON.parse(
    readFileSync(new URL('../../config/f1-calendar-2027.json', import.meta.url), 'utf8')
);
export const HOUR = 3600000;
export const DAY = 24 * HOUR;

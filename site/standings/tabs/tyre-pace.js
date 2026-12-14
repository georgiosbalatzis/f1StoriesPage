import { esc, formatEditorialDate, sessionLabel } from '../core/format.js';
import { normalizeHexColor, hexToRgbChannels, getCanonicalTeamColor } from '../core/teams.js';
import { fetchJSON, fetchOpenF1BySessionKeys } from '../core/fetchers.js';
import { setTrustedHtml } from '../core/rendering.js';
import { isFiniteNumber, parseTimeSeconds } from './_shared.js';
import { loadDriverRoster, supplementDriverRecords } from '../core/roster.js';

const ROSTER_SNAPSHOT_URL = 'standings-cache.json';
const OPENF1 = 'https://api.openf1.org/v1';
const YEAR = new Date().getFullYear();
const TYRE_PACE_SVG_VIEW_HEIGHT = 480;
const TYRE_PACE_SVG_TOP_PAD = 12;
const TYRE_PACE_SVG_PLOT_HEIGHT = 456;

const tyrePaceTable = document.getElementById('tyre-pace-table');

const state = {
    loaded: false,
    loading: false,
    sessions: [],
    selectedSessionKey: '',
    cache: {},
};

let onRendered = null;
let onSessionChange = null;
let listenersBound = false;
let lastRender = null;

export function initTyrePace(options) {
    if (options && typeof options.onRendered === 'function') onRendered = options.onRendered;
    if (options && typeof options.onSessionChange === 'function') onSessionChange = options.onSessionChange;

    if (!listenersBound && tyrePaceTable) {
        tyrePaceTable.addEventListener('change', handleSessionChange, true);
        tyrePaceTable.addEventListener('wheel', handleHorizontalChartWheel, { passive: false });
        listenersBound = true;
    }
}

export function getSelectedSession() {
    return state.selectedSessionKey || '';
}

export function setSelectedSession(sessionKey) {
    const next = sessionKey == null ? '' : String(sessionKey);
    if (next === state.selectedSessionKey) return;
    state.selectedSessionKey = next;
    if (state.loaded && !state.loading) renderSelectedSession(true);
}

export function ensureLoaded(forceReload) {
    if (!tyrePaceTable) return;
    if (state.loading) return;
    if (state.loaded && !forceReload) {
        if (
            lastRender &&
            lastRender.data === state.cache[String(state.selectedSessionKey)] &&
            lastRender.sessionKey === String(state.selectedSessionKey) &&
            tyrePaceTable.firstElementChild === lastRender.node
        ) {
            fireRendered(null);
            return;
        }
        renderSelectedSession(false);
        return;
    }

    state.loading = true;
    setTrustedHtml(tyrePaceTable, createTyrePaceSkeleton(), 'tyre pace skeleton');

    getCompletedRaceAndSprintSessions()
        .then(function (sessions) {
            state.sessions = sessions || [];
            if (!state.sessions.length) return null;
            ensureSelectedSessionExists();
            return loadTyrePaceSessionData(state.selectedSessionKey);
        })
        .then(function (data) {
            if (!state.sessions.length || !data) {
                renderTyrePace(null, null);
                state.loaded = true;
                return;
            }

            const selectedSession = getSelectedSessionRecord();
            renderTyrePace(data, selectedSession);
            state.loaded = true;
        })
        .catch(function (error) {
            console.error('Tyre pace error:', error);
            showTyrePaceError();
        })
        .finally(function () {
            state.loading = false;
        });
}

function fireRendered(animate) {
    if (onRendered) onRendered('tyre-pace', animate);
}

function ensureSelectedSessionExists() {
    if (!state.sessions.length) return '';
    const hasSelected = state.sessions.some(function (session) {
        return String(session.session_key) === String(state.selectedSessionKey);
    });
    if (!state.selectedSessionKey || !hasSelected) {
        state.selectedSessionKey = String(state.sessions[state.sessions.length - 1].session_key);
    }
    return state.selectedSessionKey;
}

function getSelectedSessionRecord() {
    const sessionKey = ensureSelectedSessionExists();
    return (
        state.sessions.filter(function (session) {
            return String(session.session_key) === String(sessionKey);
        })[0] || null
    );
}

function renderSelectedSession(showSkeleton) {
    const selectedSession = getSelectedSessionRecord();
    if (!selectedSession) {
        renderTyrePace(null, null);
        return;
    }

    const cacheKey = String(selectedSession.session_key);
    const cached = state.cache[cacheKey];
    if (cached) {
        renderTyrePace(cached, selectedSession);
        return;
    }

    state.loading = true;
    if (showSkeleton && tyrePaceTable)
        setTrustedHtml(tyrePaceTable, createTyrePaceSkeleton(), 'tyre pace reload skeleton');

    loadTyrePaceSessionData(cacheKey)
        .then(function (data) {
            const currentSession = getSelectedSessionRecord();
            if (!currentSession || String(currentSession.session_key) !== cacheKey) return;
            renderTyrePace(data, currentSession);
        })
        .catch(function (error) {
            console.error('Tyre pace session change error:', error);
            showTyrePaceError();
        })
        .finally(function () {
            state.loading = false;
        });
}

function handleSessionChange(event) {
    const raceSelect = event.target.closest('[data-tyre-pace-select]');
    if (!raceSelect) return;

    event.stopImmediatePropagation();
    if (raceSelect.value === String(state.selectedSessionKey)) return;
    state.selectedSessionKey = raceSelect.value;
    if (onSessionChange) onSessionChange(state.selectedSessionKey);
    renderSelectedSession(true);
}

function handleHorizontalChartWheel(event) {
    const scrollShell = event.target.closest('[data-horizontal-chart-scroll]');
    if (!scrollShell) return;
    if (scrollShell.scrollWidth <= scrollShell.clientWidth + 4) return;

    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;

    scrollShell.scrollLeft += delta;
    event.preventDefault();
}

function isCompletedSession(session) {
    if (!session || session.is_cancelled) return false;
    const dateValue = session.date_end || session.date_start || session.date;
    return dateValue ? new Date(dateValue) <= new Date() : false;
}

function isSprintRaceSession(session) {
    const text = [session && session.session_type, session && session.session_name].join(' ').toLowerCase();
    if (text.indexOf('shootout') !== -1 || text.indexOf('qualifying') !== -1 || text.indexOf('practice') !== -1)
        return false;
    return text.indexOf('sprint') !== -1;
}

function getCompletedRaceAndSprintSessions() {
    return fetchJSON(OPENF1 + '/sessions?year=' + YEAR).then(function (sessions) {
        return (sessions || [])
            .filter(function (session) {
                const text = [session && session.session_type, session && session.session_name].join(' ').toLowerCase();
                if (!isCompletedSession(session)) return false;
                if (
                    text.indexOf('shootout') !== -1 ||
                    text.indexOf('qualifying') !== -1 ||
                    text.indexOf('practice') !== -1 ||
                    text.indexOf('test') !== -1
                )
                    return false;
                return text.indexOf('race') !== -1 || isSprintRaceSession(session);
            })
            .sort(function (a, b) {
                return new Date(a.date_start || a.date || 0) - new Date(b.date_start || b.date || 0);
            });
    });
}

function getSessionLabel(session) {
    const meeting = session.meeting_name || session.country_name || session.location || 'Session';
    const sessionName = sessionLabel(session.session_name || session.session_type || 'Qualifying');
    return meeting + ' · ' + sessionName;
}

function formatSessionDateShort(session) {
    return formatEditorialDate(session && (session.date_start || session.date || session.date_end));
}

function getDriverDisplayName(driver) {
    return (
        driver.fullName ||
        [driver.firstName, driver.lastName].filter(Boolean).join(' ') ||
        'Οδηγός #' + (driver.driverNumber || '?')
    );
}

function deriveAcronym(driver) {
    if (driver.acronym) return driver.acronym;
    const name = getDriverDisplayName(driver).split(/\s+/).filter(Boolean);
    if (name.length >= 2)
        return (name[0].charAt(0) + name[name.length - 1].charAt(0) + name[name.length - 1].charAt(1))
            .toUpperCase()
            .slice(0, 3);
    return (name[0] || 'DRV').substring(0, 3).toUpperCase();
}

function buildDriverLookup(drivers) {
    const lookup = {};
    (drivers || []).forEach(function (driver) {
        if (!driver || driver.session_key == null || driver.driver_number == null) return;
        const sessionKey = String(driver.session_key);
        if (!lookup[sessionKey]) lookup[sessionKey] = {};
        lookup[sessionKey][driver.driver_number] = {
            driverNumber: driver.driver_number,
            fullName: driver.full_name || [driver.first_name, driver.last_name].filter(Boolean).join(' '),
            firstName: driver.first_name || '',
            lastName: driver.last_name || '',
            acronym: (driver.name_acronym || '').toUpperCase(),
            teamName: driver.team_name || '',
            teamColor: getCanonicalTeamColor('', driver.team_name || '', driver.team_colour || ''),
        };
    });
    return lookup;
}

function formatLapTime(seconds, forceMinutes) {
    if (!isFiniteNumber(seconds)) return 'n/a';
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds - minutes * 60;
    let secText = remaining.toFixed(3);
    if (remaining < 10) secText = '0' + secText;
    if (forceMinutes || minutes > 0) return minutes + ':' + secText;
    return remaining.toFixed(3);
}

function getCompoundMeta(compound) {
    const key = String(compound || '').toUpperCase();
    const map = {
        SOFT: { label: 'Soft', hex: 'EF4444' },
        MEDIUM: { label: 'Medium', hex: 'FACC15' },
        HARD: { label: 'Hard', hex: 'F5F5F7' },
        INTERMEDIATE: { label: 'Intermediate', hex: '10B981' },
        WET: { label: 'Wet', hex: '41B6E6' },
    };
    return map[key] || { label: key || 'Unknown', hex: 'A1A1AA' };
}

export function buildLapTimeAxisValues(minTime, maxTime) {
    if (!isFiniteNumber(minTime) || !isFiniteNumber(maxTime)) return [];
    const range = Math.max(1, maxTime - minTime);
    const roughStep = Math.max(1, range / 8);
    const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const step =
        [1, 2, 5, 10].find(function (value) {
            return value * magnitude >= roughStep;
        }) * magnitude;
    const start = Math.floor(minTime / step) * step;
    const end = Math.ceil(maxTime / step) * step;
    const values = [];
    for (let value = start; value <= end + 0.0001; value += step) values.push(value);
    if (!values.length || values[values.length - 1] < maxTime) values.push(end + step);
    return values;
}

function getCompoundForLap(lapNumber, stints) {
    for (let i = 0; i < (stints || []).length; i++) {
        const stint = stints[i];
        const lapEnd = stint && stint.lap_end != null ? stint.lap_end : Number.MAX_SAFE_INTEGER;
        if (stint && stint.lap_start <= lapNumber && lapEnd >= lapNumber) {
            return String(stint.compound || '').toUpperCase() || 'UNKNOWN';
        }
    }
    return 'UNKNOWN';
}

export function buildTyrePaceSvg(laps, minTime, maxTime, teamColor) {
    if (!laps || !laps.length) return '';

    const viewWidth = 84;
    const viewHeight = TYRE_PACE_SVG_VIEW_HEIGHT;
    const centerX = viewWidth / 2;
    const topPad = TYRE_PACE_SVG_TOP_PAD;
    const plotHeight = TYRE_PACE_SVG_PLOT_HEIGHT;
    const range = getTyrePaceTimeRange(minTime, maxTime);
    const sorted = laps.slice().sort(function (a, b) {
        return a.duration - b.duration || a.lapNumber - b.lapNumber;
    });
    const durations = sorted.map(function (lap) {
        return lap.duration;
    });
    const low = durations[0];
    const high = durations[durations.length - 1];
    const middle = Math.floor(durations.length / 2);
    const median = durations.length % 2 ? durations[middle] : (durations[middle - 1] + durations[middle]) / 2;
    const color = '#' + normalizeHexColor(teamColor || '41B6E6');

    function timeToY(value) {
        return topPad + ((maxTime - value) / range) * plotHeight;
    }

    // Gaussian density, clipped to the driver's observed range. A robust
    // bandwidth keeps isolated slow laps from flattening the main distribution.
    let silhouette = '';
    if (high > low) {
        const mean =
            durations.reduce(function (sum, value) {
                return sum + value;
            }, 0) / durations.length;
        const deviation = Math.sqrt(
            durations.reduce(function (sum, value) {
                return sum + Math.pow(value - mean, 2);
            }, 0) /
                (durations.length - 1)
        );
        const iqr =
            durations[Math.floor((durations.length - 1) * 0.75)] - durations[Math.floor((durations.length - 1) * 0.25)];
        const spread = iqr > 0 ? Math.min(deviation, iqr / 1.34) : deviation;
        const bandwidth = Math.max(0.08, 0.9 * spread * Math.pow(durations.length, -0.2));
        const profile = [];
        let peak = 0;
        for (let index = 0; index <= 96; index++) {
            const time = low + ((high - low) * index) / 96;
            let density = durations.reduce(function (sum, value) {
                return sum + Math.exp(-0.5 * Math.pow((time - value) / bandwidth, 2));
            }, 0);
            density *= Math.min(1, (time - low) / bandwidth, (high - time) / bandwidth);
            peak = Math.max(peak, density);
            profile.push({ time: time, density: density });
        }
        const left = [];
        const right = [];
        profile.forEach(function (sample) {
            const width = peak ? (30 * sample.density) / peak : 0;
            const y = timeToY(sample.time).toFixed(2);
            left.push((centerX - width).toFixed(2) + ',' + y);
            right.unshift((centerX + width).toFixed(2) + ',' + y);
        });
        silhouette =
            '<path class="tyre-pace-violin" d="M ' +
            left.join(' L ') +
            ' L ' +
            right.join(' L ') +
            ' Z" fill="' +
            esc(color) +
            '"></path>';
    }

    // Move points horizontally only: their vertical position is always the
    // actual lap time. Prefer the centre, then pack alternating sides.
    const placed = [];
    const offsets = [0];
    const spacing = 5.4;
    for (let step = 1; step <= 5; step++) offsets.push(step * spacing, -step * spacing);
    let circles = '';
    sorted.forEach(function (lap) {
        const y = timeToY(lap.duration);
        const neighbours = placed.filter(function (point) {
            return Math.abs(point.y - y) < spacing;
        });
        let bestOffset = 0;
        let leastOverlap = Infinity;
        offsets.forEach(function (offset) {
            const overlap = neighbours.reduce(function (sum, point) {
                return sum + Math.max(0, spacing - Math.hypot(offset - point.x, y - point.y));
            }, 0);
            if (overlap < leastOverlap) {
                leastOverlap = overlap;
                bestOffset = offset;
            }
        });
        placed.push({ x: bestOffset, y: y });
        const meta = getCompoundMeta(lap.compound);
        circles +=
            '<circle class="tyre-pace-dot" cx="' +
            (centerX + bestOffset).toFixed(2) +
            '" cy="' +
            y.toFixed(2) +
            '" r="2.3" fill="rgb(' +
            esc(hexToRgbChannels(meta.hex)) +
            ')">' +
            '<title>' +
            esc(meta.label + ' · Γύρος ' + lap.lapNumber + ' · ' + formatLapTime(lap.duration, true)) +
            '</title></circle>';
    });

    return (
        '<svg class="tyre-pace-svg" viewBox="0 0 ' +
        viewWidth +
        ' ' +
        viewHeight +
        '" preserveAspectRatio="none" role="img" aria-label="' +
        esc(laps.length + ' γύροι · Διάμεσος ' + formatLapTime(median, true)) +
        '">' +
        silhouette +
        '<line class="tyre-pace-median" x1="12" x2="72" y1="' +
        timeToY(median).toFixed(2) +
        '" y2="' +
        timeToY(median).toFixed(2) +
        '"><title>' +
        esc('Διάμεσος · ' + formatLapTime(median, true)) +
        '</title></line>' +
        circles +
        '</svg>'
    );
}

function getTyrePaceTimeRange(minTime, maxTime) {
    return Math.max(0.4, maxTime - minTime);
}

function getTyrePaceAxisFraction(value, minTime, maxTime) {
    const range = getTyrePaceTimeRange(minTime, maxTime);
    return (
        (TYRE_PACE_SVG_TOP_PAD + ((maxTime - value) / range) * TYRE_PACE_SVG_PLOT_HEIGHT) / TYRE_PACE_SVG_VIEW_HEIGHT
    );
}

export function buildTyrePaceSessionData(session, drivers, laps, stints) {
    const sessionKey = String(session.session_key);
    const driverLookup = buildDriverLookup(drivers)[sessionKey] || {};
    const lapsByDriver = {};
    const stintsByDriver = {};
    const allRows = [];
    let validLapCount = 0;
    const compoundsPresent = {};

    (laps || []).forEach(function (lap) {
        if (!lap || lap.driver_number == null) return;
        const key = String(lap.driver_number);
        if (!lapsByDriver[key]) lapsByDriver[key] = [];
        lapsByDriver[key].push(lap);
    });

    (stints || []).forEach(function (stint) {
        if (!stint || stint.driver_number == null) return;
        const key = String(stint.driver_number);
        if (!stintsByDriver[key]) stintsByDriver[key] = [];
        stintsByDriver[key].push(stint);
    });

    Object.keys(stintsByDriver).forEach(function (driverKey) {
        stintsByDriver[driverKey].sort(function (a, b) {
            return a.stint_number - b.stint_number || a.lap_start - b.lap_start;
        });
    });

    Object.keys(driverLookup).forEach(function (driverKey) {
        const driver = driverLookup[driverKey];
        const driverLaps = (lapsByDriver[String(driver.driverNumber)] || []).slice().sort(function (a, b) {
            return a.lap_number - b.lap_number;
        });
        const driverStints = stintsByDriver[String(driver.driverNumber)] || [];
        const usableLaps = [];

        driverLaps.forEach(function (lap, lapIndex) {
            const duration = parseTimeSeconds(lap.lap_duration);
            const nextLap = driverLaps[lapIndex + 1];
            const isPitInLap = !!(nextLap && nextLap.is_pit_out_lap);
            const sectorFields = ['duration_sector_1', 'duration_sector_2', 'duration_sector_3'];
            const hasSectorData = sectorFields.some(function (field) {
                return Object.hasOwn(lap, field);
            });
            const completeSectors =
                !hasSectorData ||
                sectorFields.every(function (field) {
                    const seconds = parseTimeSeconds(lap[field]);
                    return isFiniteNumber(seconds) && seconds > 0;
                });
            if (
                !isFiniteNumber(duration) ||
                duration <= 0 ||
                lap.lap_number <= 1 ||
                !completeSectors ||
                lap.is_pit_out_lap ||
                isPitInLap
            )
                return;

            usableLaps.push({
                lapNumber: lap.lap_number,
                duration: duration,
                compound: getCompoundForLap(lap.lap_number, driverStints),
            });
        });

        let filteredLaps = usableLaps.slice();
        if (usableLaps.length) {
            // Wet-tyre laps must not be judged against a later dry-tyre best.
            const bestByCompound = {};
            usableLaps.forEach(function (lap) {
                bestByCompound[lap.compound] = Math.min(bestByCompound[lap.compound] ?? Infinity, lap.duration);
            });
            filteredLaps = usableLaps.filter(function (lap) {
                return lap.duration <= bestByCompound[lap.compound] + 12;
            });
            if (!filteredLaps.length) filteredLaps = usableLaps.slice();
        }

        filteredLaps.forEach(function (lap) {
            validLapCount += 1;
            compoundsPresent[lap.compound] = true;
        });

        allRows.push({
            driverNumber: driver.driverNumber,
            acronym: deriveAcronym(driver),
            fullName: getDriverDisplayName(driver),
            teamName: driver.teamName || '',
            teamColor: getCanonicalTeamColor('', driver.teamName || '', driver.teamColor || ''),
            laps: filteredLaps,
            bestLap: filteredLaps.length
                ? filteredLaps.reduce(function (best, lap) {
                      return Math.min(best, lap.duration);
                  }, filteredLaps[0].duration)
                : NaN,
        });
    });

    allRows.sort(function (a, b) {
        const aHas = isFiniteNumber(a.bestLap);
        const bHas = isFiniteNumber(b.bestLap);
        if (aHas && bHas && a.bestLap !== b.bestLap) return a.bestLap - b.bestLap;
        if (aHas !== bHas) return aHas ? -1 : 1;
        return a.acronym.localeCompare(b.acronym);
    });

    const allDurations = [];
    allRows.forEach(function (row) {
        row.laps.forEach(function (lap) {
            allDurations.push(lap.duration);
        });
    });

    return {
        rows: allRows,
        validLapCount: validLapCount,
        driverCount: allRows.length,
        compounds: Object.keys(compoundsPresent),
        minTime: allDurations.length ? Math.min.apply(null, allDurations) : NaN,
        maxTime: allDurations.length ? Math.max.apply(null, allDurations) : NaN,
    };
}

function renderTyrePace(data, session) {
    if (!tyrePaceTable) return;
    const sessionKey = String(session?.session_key);
    if (
        lastRender &&
        lastRender.data === data &&
        lastRender.sessionKey === sessionKey &&
        tyrePaceTable.firstElementChild === lastRender.node
    ) {
        fireRendered(null);
        return;
    }

    if (!data || !session || !data.rows || !data.rows.length) {
        setTrustedHtml(
            tyrePaceTable,
            '<div class="tyre-pace-empty-card">' +
                '<svg class="icon" aria-hidden="true"><use href="#fa-wave-square"/></svg>' +
                '<p>Δεν υπάρχουν ακόμη διαθέσιμα lap distributions για το επιλεγμένο session.</p>' +
                '<p style="font-size:0.82rem;margin:0.35rem 0 0;">Το tab ενεργοποιείται μόλις υπάρξουν race ή sprint laps μαζί με stint data.</p>' +
                '</div>',
            'tyre pace empty state'
        );
        fireRendered();
        return;
    }

    const axisValues = buildLapTimeAxisValues(data.minTime, data.maxTime);
    const minTime = axisValues[0];
    const maxTime = axisValues[axisValues.length - 1];
    const chartMinWidth = Math.max(1360, 96 + data.rows.length * 80);
    const compounds = data.compounds.length
        ? data.compounds.slice().sort(function (a, b) {
              const order = { SOFT: 0, MEDIUM: 1, HARD: 2, INTERMEDIATE: 3, WET: 4 };
              return (order[a] != null ? order[a] : 10) - (order[b] != null ? order[b] : 10);
          })
        : ['SOFT', 'MEDIUM', 'HARD'];

    const selectOptions = state.sessions
        .slice()
        .reverse()
        .map(function (race) {
            return (
                '<option value="' +
                esc(race.session_key) +
                '"' +
                (String(race.session_key) === String(session.session_key) ? ' selected' : '') +
                '>' +
                esc(
                    (race.circuit_short_name || race.location || race.country_name || 'Session') +
                        ' · ' +
                        sessionLabel(race.session_name || race.session_type || 'Race') +
                        (formatSessionDateShort(race) ? ' · ' + formatSessionDateShort(race) : '')
                ) +
                '</option>'
            );
        })
        .join('');

    let html =
        '<div class="tyre-pace-card">' +
        '<div class="tyre-pace-head"><div class="tyre-pace-head-copy"><h3 class="tyre-pace-head-title">Κατανομές χρόνων γύρου ανά γόμα</h3><p class="tyre-pace-head-note">Κάθε σχήμα δείχνει την κατανομή ρυθμού ενός οδηγού στο χρώμα της ομάδας του. Κάθε τελεία είναι ένας γύρος, με χρώμα ανά γόμα· η διακεκομμένη γραμμή δείχνει τη διάμεσο. Αφαιρούνται ο πρώτος γύρος, οι γύροι με ελλιπείς χρόνους τομέων και οι γύροι εξόδου ή εισόδου. Εξαιρούνται επίσης γύροι πάνω από 12 δευτερόλεπτα πιο αργοί από τον καλύτερο του οδηγού με την ίδια γόμα.</p></div><label class="tyre-pace-controls"><span class="tyre-pace-controls-label">Διαθέσιμες συνεδρίες</span><select class="tyre-pace-select" data-tyre-pace-select aria-label="Επιλογή συνεδρίας για το Tyre Pace">' +
        selectOptions +
        '</select></label></div>' +
        '<div class="tyre-pace-summary"><div><div class="tyre-pace-summary-title">' +
        esc(session.meeting_name || getSessionLabel(session)) +
        '</div><div class="tyre-pace-summary-sub">' +
        esc(
            formatSessionDateShort(session) +
                ' · ' +
                sessionLabel(session.session_name || session.session_type || 'Αγώνας')
        ) +
        '</div></div><div class="tyre-pace-summary-stats"><div class="tyre-pace-summary-stat"><span class="tyre-pace-summary-label">Οδηγοί</span><span class="tyre-pace-summary-value">' +
        esc(String(data.driverCount)) +
        '</span></div><div class="tyre-pace-summary-stat"><span class="tyre-pace-summary-label">Έγκυροι γύροι</span><span class="tyre-pace-summary-value">' +
        esc(String(data.validLapCount)) +
        '</span></div><div class="tyre-pace-summary-stat"><span class="tyre-pace-summary-label">Καλύτερος γύρος</span><span class="tyre-pace-summary-value">' +
        esc(formatLapTime(data.rows[0] && data.rows[0].bestLap, true)) +
        '</span></div></div></div>' +
        '<div class="tyre-pace-legend"><span class="tyre-pace-legend-title">Γόμα ελαστικών</span>';

    compounds.forEach(function (compound) {
        const meta = getCompoundMeta(compound);
        html +=
            '<span class="tyre-pace-legend-item"><span class="tyre-pace-legend-dot" style="--compound-color:' +
            esc(hexToRgbChannels(meta.hex)) +
            ';"></span>' +
            esc(meta.label.toUpperCase()) +
            '</span>';
    });

    html +=
        '</div>' +
        '<div class="st-motion tyre-pace-chart-scroll" data-horizontal-chart-scroll><div class="tyre-pace-chart-shell" style="min-width:' +
        chartMinWidth +
        'px;">' +
        '<div class="tyre-pace-axis"><span class="tyre-pace-axis-title">Χρόνος γύρου (s)</span><div class="tyre-pace-axis-layer">';

    axisValues.forEach(function (value) {
        const top = getTyrePaceAxisFraction(value, minTime, maxTime) * 100;
        html +=
            '<span class="tyre-pace-axis-label" style="top:' +
            top.toFixed(2) +
            '%;">' +
            esc(formatLapTime(value, true)) +
            '</span>';
    });

    html += '</div></div><div class="tyre-pace-chart-body"><div class="tyre-pace-grid-layer">';

    axisValues.forEach(function (value) {
        const top = getTyrePaceAxisFraction(value, minTime, maxTime) * 100;
        html += '<div class="tyre-pace-grid-line" style="top:' + top.toFixed(2) + '%;"></div>';
    });

    html +=
        '</div><div class="tyre-pace-columns" style="grid-template-columns:repeat(' +
        data.rows.length +
        ', minmax(68px, 1fr));">';

    data.rows.forEach(function (row) {
        html += '<article class="tyre-pace-col" aria-label="' + esc(row.fullName + ' · ' + row.teamName) + '">';
        if (row.laps.length) {
            html +=
                '<div class="tyre-pace-plot">' +
                buildTyrePaceSvg(row.laps, minTime, maxTime, row.teamColor) +
                '</div>' +
                '<div class="tyre-pace-best">' +
                esc(formatLapTime(row.bestLap, true)) +
                '</div>';
        } else {
            html += '<div class="tyre-pace-no-data">Χωρίς γύρους</div><div class="tyre-pace-best">—</div>';
        }
        html +=
            '<div class="tyre-pace-code">' +
            esc(row.acronym) +
            '</div><div class="tyre-pace-name">' +
            esc(row.fullName) +
            '</div></article>';
    });

    html +=
        '</div></div></div></div><p class="tyre-pace-footnote">Πηγή: OpenF1. Οι γόμες αντιστοιχίζονται από τα διαστήματα των stint σε κάθε έγκυρο γύρο αγώνα.</p></div>';

    setTrustedHtml(tyrePaceTable, html, 'tyre pace report template');
    lastRender = { data: data, sessionKey: sessionKey, node: tyrePaceTable.firstElementChild };
    fireRendered();
}

function showTyrePaceError() {
    if (!tyrePaceTable) return;
    setTrustedHtml(
        tyrePaceTable,
        '<div class="tyre-pace-empty-card">' +
            '<svg class="icon" aria-hidden="true"><use href="#fa-exclamation-triangle"/></svg>' +
            '<p>Δεν ήταν δυνατή η φόρτωση του tyre pace chart.</p>' +
            '<p style="font-size:0.82rem;margin:0.35rem 0 0;">Το OpenF1 endpoint ίσως να μην είναι διαθέσιμο προσωρινά.</p>' +
            '<button class="retry-btn" type="button" data-standings-retry="__retryTyrePace"><svg class="icon" aria-hidden="true"><use href="#fa-redo"/></svg> Νέα προσπάθεια</button>' +
            '</div>',
        'tyre pace error state'
    );
    fireRendered();
}

function createTyrePaceSkeleton() {
    return (
        '<div class="tyre-pace-skeleton-card">' +
        '<div class="tyre-pace-skeleton-head"><div><div class="skel" style="width:210px;height:18px;"></div><div class="skel" style="width:260px;height:11px;margin-top:0.5rem;"></div></div><div class="skel" style="width:220px;height:46px;border-radius:12px;"></div></div>' +
        '<div class="skel" style="width:320px;height:12px;margin-bottom:1rem;"></div>' +
        '<div class="skel tyre-pace-skeleton-chart"></div>' +
        '<div class="skel" style="width:68%;height:10px;margin-top:0.9rem;"></div>' +
        '</div>'
    );
}

function loadTyrePaceSessionData(sessionKey) {
    const session = state.sessions.filter(function (item) {
        return String(item.session_key) === String(sessionKey);
    })[0];
    if (!session) return Promise.reject(new Error('Unknown race session'));

    const cacheKey = String(sessionKey);
    if (state.cache[cacheKey]) return Promise.resolve(state.cache[cacheKey]);

    return Promise.all([
        fetchOpenF1BySessionKeys(OPENF1, 'drivers', [session.session_key]),
        fetchOpenF1BySessionKeys(OPENF1, 'laps', [session.session_key]),
        fetchOpenF1BySessionKeys(OPENF1, 'stints', [session.session_key]),
        loadDriverRoster(fetchJSON, ROSTER_SNAPSHOT_URL),
    ]).then(function (payload) {
        const built = buildTyrePaceSessionData(
            session,
            supplementDriverRecords(payload[0], [session.session_key], payload[3], payload[1]),
            payload[1],
            payload[2]
        );
        state.cache[cacheKey] = built;
        return built;
    });
}

window.__retryTyrePace = function () {
    state.loaded = false;
    ensureLoaded(true);
};

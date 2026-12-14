import { getCanonicalTeamColor, getCanonicalTeamName } from './teams.js';
import { parseNumberValue, isFiniteNumber, parseTimeSeconds } from '../tabs/_shared.js';

export const DIRTY_AIR_CATEGORIES = [
    { key: 'drs', label: 'DRS', range: '<= 1.0s', color: 'ef4444' },
    { key: 'heavy', label: 'Βαριά', range: '1.0-2.0s', color: 'f97316' },
    { key: 'low', label: 'Ήπια', range: '2.0-4.0s', color: 'eab308' },
    { key: 'clean', label: 'Καθαρός αέρας', range: '> 4.0s', color: '22c55e' },
];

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
        const fullName = driver.full_name || [driver.first_name, driver.last_name].filter(Boolean).join(' ');
        lookup[sessionKey][driver.driver_number] = {
            driverNumber: driver.driver_number,
            fullName: fullName,
            firstName: driver.first_name || '',
            lastName: driver.last_name || '',
            acronym: (driver.name_acronym || '').toUpperCase(),
            headshot: driver.headshot_url || '',
            teamName: driver.team_name || '',
            teamColor: getCanonicalTeamColor('', driver.team_name || '', driver.team_colour || ''),
            meetingKey: driver.meeting_key || '',
        };
    });
    return lookup;
}

export function getDirtyAirCategoryMeta(categoryKey) {
    for (let index = 0; index < DIRTY_AIR_CATEGORIES.length; index++) {
        if (DIRTY_AIR_CATEGORIES[index].key === categoryKey) return DIRTY_AIR_CATEGORIES[index];
    }
    return DIRTY_AIR_CATEGORIES[DIRTY_AIR_CATEGORIES.length - 1];
}

export function getDirtyAirCategoryKey(gapSeconds) {
    if (!isFiniteNumber(gapSeconds) || gapSeconds > 4) return 'clean';
    if (gapSeconds <= 1) return 'drs';
    if (gapSeconds <= 2) return 'heavy';
    return 'low';
}

function buildDirtyAirLapWindow(lap, extraMs) {
    const start = lap && lap.date_start ? new Date(lap.date_start) : null;
    const duration = parseTimeSeconds(lap && lap.lap_duration);
    if (!start || isNaN(start.getTime()) || !isFiniteNumber(duration) || duration <= 0) return null;
    const padding = typeof extraMs === 'number' ? extraMs : 900;
    return {
        start: start.getTime() - padding,
        end: start.getTime() + Math.round(duration * 1000) + padding,
    };
}

function groupDirtyAirLocationSamples(records) {
    const grouped = {};

    (records || []).forEach(function (record) {
        if (!record || record.driver_number == null || !record.date) return;

        const time = new Date(record.date).getTime();
        const x = parseNumberValue(record.x);
        const y = parseNumberValue(record.y);
        if (!isFiniteNumber(time) || !isFiniteNumber(x) || !isFiniteNumber(y)) return;

        const driverKey = String(record.driver_number);
        if (!grouped[driverKey]) grouped[driverKey] = [];
        grouped[driverKey].push({ time: time, x: x, y: y });
    });

    Object.keys(grouped).forEach(function (driverKey) {
        grouped[driverKey].sort(function (a, b) {
            return a.time - b.time;
        });
    });

    return grouped;
}

function buildTrackDominanceSeries(samples, lapDuration) {
    const filtered = (samples || [])
        .map(function (sample) {
            const dateValue = sample && (sample.date || sample.time);
            return {
                x: parseNumberValue(sample && sample.x),
                y: parseNumberValue(sample && sample.y),
                date: dateValue ? new Date(dateValue) : null,
            };
        })
        .filter(function (sample) {
            return isFiniteNumber(sample.x) && isFiniteNumber(sample.y) && sample.date && !isNaN(sample.date.getTime());
        })
        .sort(function (a, b) {
            return a.date - b.date;
        });

    if (filtered.length < 6 || !isFiniteNumber(lapDuration) || lapDuration <= 0) return null;

    const baseTime = filtered[0].date.getTime();
    let cumulative = 0;
    const totalRawTime = Math.max((filtered[filtered.length - 1].date.getTime() - baseTime) / 1000, 0.001);
    const series = [];

    filtered.forEach(function (point, index) {
        if (index > 0) {
            const prev = filtered[index - 1];
            cumulative += Math.hypot(point.x - prev.x, point.y - prev.y);
        }

        series.push({
            x: point.x,
            y: point.y,
            progress: 0,
            time: ((point.date.getTime() - baseTime) / 1000 / totalRawTime) * lapDuration,
        });
    });

    if (cumulative <= 0.001) return null;

    let distance = 0;
    series.forEach(function (point, index) {
        if (index > 0) distance += Math.hypot(point.x - series[index - 1].x, point.y - series[index - 1].y);
        point.progress = distance / cumulative;
    });

    series[0].progress = 0;
    series[series.length - 1].progress = 1;
    return series;
}

function buildDirtyAirReferenceTrack(laps, locationMap) {
    const candidates = (laps || [])
        .filter(function (lap) {
            const duration = parseTimeSeconds(lap && lap.lap_duration);
            return (
                lap &&
                lap.driver_number != null &&
                lap.date_start &&
                isFiniteNumber(duration) &&
                duration > 45 &&
                duration < 220 &&
                !lap.is_pit_out_lap
            );
        })
        .sort(function (a, b) {
            return parseTimeSeconds(a.lap_duration) - parseTimeSeconds(b.lap_duration);
        });

    for (let index = 0; index < candidates.length; index++) {
        const lap = candidates[index];
        const window = buildDirtyAirLapWindow(lap, 1000);
        const samples = (locationMap[String(lap.driver_number)] || []).filter(function (sample) {
            return sample.time >= window.start && sample.time <= window.end;
        });
        const series = buildTrackDominanceSeries(samples, parseTimeSeconds(lap.lap_duration));
        if (!series || series.length < 16) continue;

        const bounds = series.reduce(
            function (acc, point) {
                return {
                    minX: Math.min(acc.minX, point.x),
                    maxX: Math.max(acc.maxX, point.x),
                    minY: Math.min(acc.minY, point.y),
                    maxY: Math.max(acc.maxY, point.y),
                };
            },
            { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
        );
        const width = Math.max(1, bounds.maxX - bounds.minX);
        const height = Math.max(1, bounds.maxY - bounds.minY);

        return {
            points: series.map(function (point) {
                return {
                    x: point.x,
                    y: point.y,
                    progress: point.progress,
                };
            }),
            maxProjectionDistance: Math.max(width, height) * 0.18,
        };
    }

    return null;
}

function projectDirtyAirPointToReference(reference, x, y, hintIndex) {
    if (!reference || !reference.points || reference.points.length < 2) return null;

    const points = reference.points;
    const segmentCount = points.length - 1;
    let best = null;

    function evaluateSegment(segmentIndex) {
        if (segmentIndex < 0 || segmentIndex >= segmentCount) return;

        const start = points[segmentIndex];
        const end = points[segmentIndex + 1];
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const segmentLengthSq = dx * dx + dy * dy;
        if (segmentLengthSq <= 0.000001) return;

        const ratio = clampNumber(((x - start.x) * dx + (y - start.y) * dy) / segmentLengthSq, 0, 1);
        const projectedX = start.x + dx * ratio;
        const projectedY = start.y + dy * ratio;
        const distSq = Math.pow(x - projectedX, 2) + Math.pow(y - projectedY, 2);
        if (best && distSq >= best.distSq) return;

        best = {
            distSq: distSq,
            progress: start.progress + (end.progress - start.progress) * ratio,
            index: segmentIndex,
        };
    }

    function scanRange(from, to) {
        for (let segmentIndex = from; segmentIndex <= to; segmentIndex++) {
            evaluateSegment(segmentIndex);
        }
    }

    if (typeof hintIndex === 'number' && isFiniteNumber(hintIndex)) {
        const windowStart = Math.max(0, Math.floor(hintIndex) - 14);
        const windowEnd = Math.min(segmentCount - 1, Math.floor(hintIndex) + 14);
        scanRange(windowStart, windowEnd);
        if (!best || Math.sqrt(best.distSq) > reference.maxProjectionDistance) {
            scanRange(0, segmentCount - 1);
        }
    } else {
        scanRange(0, segmentCount - 1);
    }

    return best
        ? {
              progress: best.progress,
              index: best.index,
              distance: Math.sqrt(best.distSq),
          }
        : null;
}

function buildDirtyAirProjectedSamples(reference, samples) {
    if (!reference || !samples || !samples.length) return [];

    const projected = [];
    let hintIndex = 0;

    samples.forEach(function (sample) {
        const projection = projectDirtyAirPointToReference(reference, sample.x, sample.y, hintIndex);
        if (!projection || projection.distance > reference.maxProjectionDistance) return;
        hintIndex = projection.index;

        projected.push({
            time: sample.time,
            progress: projection.progress,
        });
    });

    return projected;
}

function buildDirtyAirLapCells(lap, lapSamples, minisectors) {
    if (!lap || !lapSamples || lapSamples.length < 6) {
        return {
            lapNumber: parseInt(lap && lap.lap_number, 10) || 0,
            cells: [],
        };
    }

    const usable = lapSamples.slice().sort(function (a, b) {
        return a.time - b.time;
    });
    const normalized = [];
    let wrapOffset = 0;
    let previousUnwrapped = usable[0].progress;

    usable.forEach(function (sample, index) {
        let progress = sample.progress;
        if (index > 0 && progress + wrapOffset < previousUnwrapped - 0.45) {
            wrapOffset += 1;
        }

        let unwrapped = progress + wrapOffset;
        if (unwrapped < previousUnwrapped) unwrapped = previousUnwrapped;
        previousUnwrapped = unwrapped;

        normalized.push({
            time: sample.time,
            progress: unwrapped,
        });
    });

    const firstProgress = normalized[0].progress;
    const lastProgress = normalized[normalized.length - 1].progress;
    const span = lastProgress - firstProgress;
    if (!isFiniteNumber(span) || span < 0.55) {
        return {
            lapNumber: parseInt(lap.lap_number, 10) || 0,
            cells: [],
        };
    }

    const rescaled = normalized.map(function (sample) {
        return {
            time: sample.time,
            progress: clampNumber((sample.progress - firstProgress) / span, 0, 1),
        };
    });

    const boundaryTimes = [];
    let cursor = 0;

    for (let boundaryIndex = 0; boundaryIndex <= minisectors; boundaryIndex++) {
        const target = boundaryIndex / minisectors;
        if (boundaryIndex === 0) {
            boundaryTimes.push(rescaled[0].time);
            continue;
        }
        if (boundaryIndex === minisectors) {
            boundaryTimes.push(rescaled[rescaled.length - 1].time);
            continue;
        }

        while (cursor < rescaled.length - 2 && rescaled[cursor + 1].progress < target) cursor += 1;
        const start = rescaled[cursor];
        const end = rescaled[Math.min(cursor + 1, rescaled.length - 1)];
        const delta = end.progress - start.progress;
        if (!isFiniteNumber(delta) || delta <= 0) {
            return {
                lapNumber: parseInt(lap.lap_number, 10) || 0,
                cells: [],
            };
        }

        const ratio = clampNumber((target - start.progress) / delta, 0, 1);
        boundaryTimes.push(start.time + (end.time - start.time) * ratio);
    }

    const cells = [];
    for (let minisectorIndex = 0; minisectorIndex < minisectors; minisectorIndex++) {
        const startTime = boundaryTimes[minisectorIndex];
        const endTime = boundaryTimes[minisectorIndex + 1];
        if (!isFiniteNumber(startTime) || !isFiniteNumber(endTime) || endTime <= startTime) continue;

        cells.push({
            minisector: minisectorIndex,
            time: (startTime + endTime) / 2,
            startTime: startTime,
            endTime: endTime,
            gapSeconds: Infinity,
            categoryKey: 'clean',
        });
    }

    return {
        lapNumber: parseInt(lap.lap_number, 10) || 0,
        cells: cells,
    };
}

function buildDirtyAirDriverLapCells(laps, projectedSamples, minisectors) {
    const sortedLaps = (laps || [])
        .filter(function (lap) {
            return (
                lap && lap.lap_number != null && lap.date_start && isFiniteNumber(parseTimeSeconds(lap.lap_duration))
            );
        })
        .sort(function (a, b) {
            return (a.lap_number || 0) - (b.lap_number || 0);
        });

    const rows = [];
    let sampleCursor = 0;

    sortedLaps.forEach(function (lap) {
        const window = buildDirtyAirLapWindow(lap, 450);
        if (!window) return;

        while (sampleCursor < projectedSamples.length && projectedSamples[sampleCursor].time < window.start)
            sampleCursor += 1;

        const lapSamples = [];
        let captureIndex = sampleCursor;
        while (captureIndex < projectedSamples.length && projectedSamples[captureIndex].time <= window.end) {
            lapSamples.push(projectedSamples[captureIndex]);
            captureIndex += 1;
        }

        rows.push(buildDirtyAirLapCells(lap, lapSamples, minisectors));
    });

    return rows;
}

function annotateDirtyAirLapCells(driverLapMap, minisectors) {
    const timelines = [];
    for (let minisectorIndex = 0; minisectorIndex < minisectors; minisectorIndex++) timelines.push([]);

    Object.keys(driverLapMap || {}).forEach(function (driverNumber) {
        (driverLapMap[driverNumber] || []).forEach(function (lap) {
            (lap.cells || []).forEach(function (cell) {
                timelines[cell.minisector].push({
                    driverNumber: String(driverNumber),
                    time: cell.time,
                    cell: cell,
                });
            });
        });
    });

    timelines.forEach(function (events) {
        events.sort(function (a, b) {
            return a.time - b.time;
        });

        events.forEach(function (event, index) {
            let gapSeconds = Infinity;
            for (let back = index - 1; back >= 0; back--) {
                if (events[back].driverNumber === event.driverNumber) continue;
                gapSeconds = (event.time - events[back].time) / 1000;
                break;
            }

            event.cell.gapSeconds = gapSeconds;
            event.cell.categoryKey = getDirtyAirCategoryKey(gapSeconds);
        });
    });
}

function getDirtyAirResultPosition(result) {
    const position = parseInt(
        result && (result.position || result.position_classified || result.classified_position || result.position_text),
        10
    );
    return isFiniteNumber(position) && position > 0 ? position : 999;
}

export function buildDirtyAirSummary(row) {
    const counts = {};
    let totalCells = 0;
    let offset = 0;

    DIRTY_AIR_CATEGORIES.forEach(function (category) {
        counts[category.key] = 0;
    });

    (row.laps || []).forEach(function (lap) {
        (lap.cells || []).forEach(function (cell) {
            if (!cell.categoryKey) return;
            counts[cell.categoryKey] += 1;
            totalCells += 1;
        });
    });

    return {
        totalCells: totalCells,
        counts: counts,
        segments: DIRTY_AIR_CATEGORIES.map(function (category) {
            const percentage = totalCells ? (counts[category.key] / totalCells) * 100 : 0;
            const segment = {
                key: category.key,
                label: category.label,
                color: category.color,
                percentage: percentage,
                offset: offset,
            };
            offset += percentage;
            return segment;
        }).filter(function (segment) {
            return segment.percentage > 0;
        }),
    };
}

export function buildDirtyAirTimelineSegments(row, minisectors) {
    const segments = [];
    let current = null;

    (row.laps || []).forEach(function (lap) {
        (lap.cells || []).forEach(function (cell) {
            if (!cell.categoryKey) return;

            const startIndex = ((lap.lapNumber || 1) - 1) * minisectors + cell.minisector;
            if (current && current.key === cell.categoryKey && current.endIndex === startIndex) {
                current.endIndex += 1;
                return;
            }

            current = {
                key: cell.categoryKey,
                color: getDirtyAirCategoryMeta(cell.categoryKey).color,
                startIndex: startIndex,
                endIndex: startIndex + 1,
            };
            segments.push(current);
        });
    });

    return segments;
}

function buildDirtyAirSafetyCarSpans(messages, maxLaps) {
    const laps = [];

    (messages || []).forEach(function (message) {
        const lapNumber = parseInt(message && message.lap_number, 10);
        const text = [message && message.category, message && message.message].join(' ').toUpperCase();
        if (!isFiniteNumber(lapNumber) || lapNumber <= 0) return;
        if (text.indexOf('SAFETY CAR') === -1 || text.indexOf('VIRTUAL') !== -1) return;
        laps.push(lapNumber);
    });

    const uniqueLaps = Array.from(new Set(laps)).sort(function (a, b) {
        return a - b;
    });
    if (!uniqueLaps.length) return [];

    const spans = [];
    let current = { startLap: uniqueLaps[0], endLap: uniqueLaps[0] };

    for (let index = 1; index < uniqueLaps.length; index++) {
        if (uniqueLaps[index] <= current.endLap + 1) {
            current.endLap = uniqueLaps[index];
            continue;
        }
        spans.push(current);
        current = { startLap: uniqueLaps[index], endLap: uniqueLaps[index] };
    }
    spans.push(current);

    return spans
        .map(function (span) {
            return {
                startLap: clampNumber(span.startLap, 1, Math.max(maxLaps, 1)),
                endLap: clampNumber(span.endLap, 1, Math.max(maxLaps, 1)),
            };
        })
        .filter(function (span) {
            return span.endLap >= span.startLap;
        });
}

function buildDirtyAirRows(sessionKey, drivers, results, driverLapMap) {
    const driverLookup = buildDriverLookup(drivers)[sessionKey] || {};
    const resultLookup = {};

    (results || []).forEach(function (result) {
        if (!result || result.driver_number == null) return;
        resultLookup[String(result.driver_number)] = result;
    });

    return Object.keys(driverLapMap || {})
        .map(function (driverNumber) {
            const driver = driverLookup[driverNumber] || {};
            const result = resultLookup[driverNumber] || {};
            const teamName =
                getCanonicalTeamName(driver.teamName || result.team_name || '') ||
                driver.teamName ||
                result.team_name ||
                '';
            const teamColor = getCanonicalTeamColor('', teamName, driver.teamColor || result.team_colour || '');
            const laps = (driverLapMap[driverNumber] || []).sort(function (a, b) {
                return a.lapNumber - b.lapNumber;
            });
            const completedLaps = laps.reduce(function (maxLap, lap) {
                return Math.max(maxLap, lap.lapNumber || 0);
            }, 0);

            return {
                driverNumber: driverNumber,
                position: getDirtyAirResultPosition(result),
                acronym: deriveAcronym(driver),
                fullName: getDriverDisplayName(driver),
                headshot: driver.headshot || '',
                teamName: teamName || 'Team',
                teamColor: teamColor,
                laps: laps,
                completedLaps: completedLaps,
                summary: null,
                timelineSegments: [],
            };
        })
        .filter(function (row) {
            return row.completedLaps > 0;
        })
        .sort(function (a, b) {
            if (a.position !== b.position) return a.position - b.position;
            if (a.completedLaps !== b.completedLaps) return b.completedLaps - a.completedLaps;
            return a.acronym.localeCompare(b.acronym);
        });
}

export function buildDirtyAirSessionData(session, drivers, laps, results, raceControl, locations, minisectors) {
    const sessionKey = String(session.session_key);
    const locationMap = groupDirtyAirLocationSamples(locations);
    const referenceTrack = buildDirtyAirReferenceTrack(laps, locationMap);
    if (!referenceTrack) {
        return {
            session: session,
            rows: [],
            maxLaps: 0,
            safetyCarSpans: [],
        };
    }

    const lapsByDriver = {};
    (laps || []).forEach(function (lap) {
        if (!lap || lap.driver_number == null || lap.lap_number == null || !lap.date_start) return;
        const duration = parseTimeSeconds(lap.lap_duration);
        if (!isFiniteNumber(duration) || duration <= 0 || duration > 400) return;

        const driverKey = String(lap.driver_number);
        if (!lapsByDriver[driverKey]) lapsByDriver[driverKey] = [];
        lapsByDriver[driverKey].push(lap);
    });

    const driverLapMap = {};
    Object.keys(lapsByDriver).forEach(function (driverKey) {
        const projectedSamples = buildDirtyAirProjectedSamples(referenceTrack, locationMap[driverKey] || []);
        driverLapMap[driverKey] = buildDirtyAirDriverLapCells(lapsByDriver[driverKey], projectedSamples, minisectors);
    });

    annotateDirtyAirLapCells(driverLapMap, minisectors);

    const rows = buildDirtyAirRows(sessionKey, drivers, results, driverLapMap);
    const maxLaps = rows.reduce(function (maxLap, row) {
        return Math.max(maxLap, row.completedLaps);
    }, 0);

    rows.forEach(function (row) {
        row.summary = buildDirtyAirSummary(row);
        row.timelineSegments = buildDirtyAirTimelineSegments(row, minisectors);
    });

    return {
        session: session,
        rows: rows,
        maxLaps: maxLaps,
        safetyCarSpans: buildDirtyAirSafetyCarSpans(raceControl, maxLaps),
    };
}

function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

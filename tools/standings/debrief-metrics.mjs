let MIN_LONG_RUN_LAPS = 5;
let TEAM_CODES = {
    mclaren: 'MCL',
    red_bull: 'RBR',
    ferrari: 'FER',
    mercedes: 'MER',
    aston_martin: 'AMR',
    alpine: 'ALP',
    haas: 'HAA',
    rb: 'RB',
    williams: 'WIL',
    audi: 'AUD',
    cadillac: 'CAD',
};
let TEAM_NAMES = {
    mclaren: 'McLaren',
    red_bull: 'Red Bull Racing',
    ferrari: 'Ferrari',
    mercedes: 'Mercedes',
    aston_martin: 'Aston Martin',
    alpine: 'Alpine',
    haas: 'Haas F1 Team',
    rb: 'Racing Bulls',
    williams: 'Williams',
    audi: 'Audi',
    cadillac: 'Cadillac',
};

function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
}

function parseNumber(value) {
    let num = Number(value);
    return isFiniteNumber(num) ? num : NaN;
}

function normalizeKey(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function normalizeTeamName(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function resolveTeamKey(teamName) {
    let normalized = normalizeTeamName(teamName);
    if (!normalized) return '';
    if (normalized.indexOf('audi') !== -1 || normalized.indexOf('sauber') !== -1 || normalized.indexOf('stake') !== -1)
        return 'audi';
    if (normalized.indexOf('mercedes') !== -1) return 'mercedes';
    if (normalized.indexOf('red bull') !== -1) return 'red_bull';
    if (normalized.indexOf('ferrari') !== -1) return 'ferrari';
    if (normalized.indexOf('mclaren') !== -1) return 'mclaren';
    if (normalized.indexOf('aston') !== -1) return 'aston_martin';
    if (normalized.indexOf('alpine') !== -1) return 'alpine';
    if (normalized.indexOf('haas') !== -1) return 'haas';
    if (normalized.indexOf('racing bulls') !== -1 || normalized === 'rb' || normalized.indexOf('visa cash app') !== -1)
        return 'rb';
    if (normalized.indexOf('williams') !== -1) return 'williams';
    if (normalized.indexOf('cadillac') !== -1) return 'cadillac';
    return '';
}

function formatPersonName(value) {
    return String(value || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(function (part) {
            return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join(' ');
}

function formatCompound(value) {
    let upper = String(value || '').toUpperCase();
    if (upper === 'SOFT') return 'Soft';
    if (upper === 'MEDIUM') return 'Medium';
    if (upper === 'HARD') return 'Hard';
    return upper ? upper.charAt(0) + upper.slice(1).toLowerCase() : '';
}

function formatLapTime(seconds) {
    let value = parseFloat(seconds);
    if (!isFiniteNumber(value) || value <= 0) return '';
    let minutes = Math.floor(value / 60);
    let remain = value - minutes * 60;
    let whole = Math.floor(remain);
    let millis = Math.round((remain - whole) * 1000);

    if (millis === 1000) {
        whole += 1;
        millis = 0;
    }
    if (whole === 60) {
        minutes += 1;
        whole = 0;
    }

    if (minutes > 0) {
        return minutes + ':' + String(whole).padStart(2, '0') + '.' + String(millis).padStart(3, '0');
    }
    return whole + '.' + String(millis).padStart(3, '0');
}

function formatGap(seconds) {
    let value = parseFloat(seconds);
    if (!isFiniteNumber(value) || value <= 0.0004) return null;
    return '+' + value.toFixed(3);
}

function formatDeg(secondsPerLap) {
    let value = parseFloat(secondsPerLap);
    return isFiniteNumber(value) ? value.toFixed(3) : '';
}

function mean(values) {
    if (!values.length) return NaN;
    let sum = 0;
    values.forEach(function (value) {
        sum += value;
    });
    return sum / values.length;
}

function linearSlope(values) {
    if (!values || values.length < 2) return NaN;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    let count = values.length;
    let i;

    for (i = 0; i < count; i += 1) {
        let x = i + 1;
        let y = values[i];
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumXX += x * x;
    }

    let denom = count * sumXX - sumX * sumX;
    if (!denom) return NaN;
    return (count * sumXY - sumX * sumY) / denom;
}

function buildDriverMap(drivers) {
    let map = {};
    (drivers || []).forEach(function (driver) {
        if (!driver || driver.driver_number == null) return;
        let key = String(driver.driver_number);
        let teamKey = resolveTeamKey(driver.team_name || '');
        let teamName = TEAM_NAMES[teamKey] || String(driver.team_name || '');
        let fullName = formatPersonName(driver.full_name || (driver.first_name || '') + ' ' + (driver.last_name || ''));
        let code = String(driver.name_acronym || '').toUpperCase();
        let headshot = String(driver.headshot_url || '');

        map[key] = {
            driverNumber: key,
            driverId: normalizeKey(fullName),
            code: code,
            fullName: fullName,
            teamKey: teamKey,
            teamName: teamName,
            teamColor: String(driver.team_colour || '').toUpperCase(),
            headshot: headshot,
        };
    });
    return map;
}

function groupByDriver(rows) {
    let grouped = {};
    (rows || []).forEach(function (row) {
        if (!row || row.driver_number == null) return;
        let key = String(row.driver_number);
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(row);
    });
    return grouped;
}

function sortByLapNumber(a, b) {
    return (parseInt(a.lap_number, 10) || 0) - (parseInt(b.lap_number, 10) || 0);
}

function buildStintLookup(stintsByDriver) {
    let lookup = {};
    Object.keys(stintsByDriver || {}).forEach(function (driverNumber) {
        lookup[driverNumber] = (stintsByDriver[driverNumber] || []).slice().sort(function (a, b) {
            return (parseInt(a.lap_start, 10) || 0) - (parseInt(b.lap_start, 10) || 0);
        });
    });
    return lookup;
}

function findStintForLap(stints, lapNumber) {
    let target = parseInt(lapNumber, 10) || 0;
    let i;
    for (i = 0; i < (stints || []).length; i += 1) {
        let stint = stints[i];
        let start = parseInt(stint.lap_start, 10) || 0;
        let end = parseInt(stint.lap_end, 10) || 0;
        if (target >= start && target <= end) return stint;
    }
    return null;
}

function buildSessionData(bundle) {
    let drivers = buildDriverMap(bundle.drivers);
    let lapsByDriver = groupByDriver(bundle.laps);
    let stintsByDriver = buildStintLookup(groupByDriver(bundle.stints));

    Object.keys(lapsByDriver).forEach(function (driverNumber) {
        lapsByDriver[driverNumber].sort(sortByLapNumber);
    });

    return {
        session: bundle.session,
        drivers: drivers,
        lapsByDriver: lapsByDriver,
        stintsByDriver: stintsByDriver,
    };
}

function buildSingleLapCandidate(sessionData, driverNumber) {
    let driver = sessionData.drivers[driverNumber];
    let laps = sessionData.lapsByDriver[driverNumber] || [];
    let bestLap = null;
    let bestS1 = Infinity;
    let bestS2 = Infinity;
    let bestS3 = Infinity;
    let i;

    if (!driver) return null;

    for (i = 0; i < laps.length; i += 1) {
        let lap = laps[i];
        let lapSeconds = parseNumber(lap && lap.lap_duration);
        let s1 = parseNumber(lap && lap.duration_sector_1);
        let s2 = parseNumber(lap && lap.duration_sector_2);
        let s3 = parseNumber(lap && lap.duration_sector_3);

        if (!isFiniteNumber(lapSeconds) || lapSeconds <= 0 || (lap && lap.is_pit_out_lap)) continue;

        if (isFiniteNumber(s1) && s1 > 0 && s1 < bestS1) bestS1 = s1;
        if (isFiniteNumber(s2) && s2 > 0 && s2 < bestS2) bestS2 = s2;
        if (isFiniteNumber(s3) && s3 > 0 && s3 < bestS3) bestS3 = s3;

        if (!bestLap || lapSeconds < bestLap.seconds) {
            bestLap = {
                seconds: lapSeconds,
                lapNumber: parseInt(lap.lap_number, 10) || 0,
            };
        }
    }

    if (!bestLap) return null;

    let stint = findStintForLap(sessionData.stintsByDriver[driverNumber], bestLap.lapNumber);
    let tyreLaps = 0;
    let idealSeconds = NaN;

    if (stint) {
        tyreLaps =
            (parseInt(stint.tyre_age_at_start, 10) || 0) +
            Math.max(0, bestLap.lapNumber - (parseInt(stint.lap_start, 10) || bestLap.lapNumber)) +
            1;
    }
    if (isFiniteNumber(bestS1) && isFiniteNumber(bestS2) && isFiniteNumber(bestS3)) {
        idealSeconds = bestS1 + bestS2 + bestS3;
    }

    return {
        driverId: driver.driverId,
        code: driver.code,
        fullName: driver.fullName,
        teamKey: driver.teamKey,
        teamName: driver.teamName,
        teamColor: driver.teamColor,
        headshot: driver.headshot,
        seconds: bestLap.seconds,
        lapTime: formatLapTime(bestLap.seconds),
        compound: stint ? formatCompound(stint.compound) : '',
        laps: tyreLaps,
        sector1Seconds: isFiniteNumber(bestS1) ? bestS1 : NaN,
        sector2Seconds: isFiniteNumber(bestS2) ? bestS2 : NaN,
        sector3Seconds: isFiniteNumber(bestS3) ? bestS3 : NaN,
        s1: isFiniteNumber(bestS1) ? formatLapTime(bestS1) : '',
        s2: isFiniteNumber(bestS2) ? formatLapTime(bestS2) : '',
        s3: isFiniteNumber(bestS3) ? formatLapTime(bestS3) : '',
        idealSeconds: idealSeconds,
        idealLap: isFiniteNumber(idealSeconds) ? formatLapTime(idealSeconds) : '',
        sourceSession: String((sessionData.session && sessionData.session.session_name) || ''),
    };
}

function sortFiniteRows(a, b, key) {
    let aValue = a && a[key];
    let bValue = b && b[key];
    let aFinite = isFiniteNumber(aValue);
    let bFinite = isFiniteNumber(bValue);
    if (aFinite && bFinite) return aValue - bValue;
    if (aFinite) return -1;
    if (bFinite) return 1;
    return String(a.code || a.fullName || '').localeCompare(String(b.code || b.fullName || ''));
}

function buildSingleLapRows(sessionDataList, rosterMap) {
    let selectedByDriver = {};
    let rows;
    let finiteRows;
    let leaderSeconds;

    (sessionDataList || []).forEach(function (sessionData) {
        Object.keys(sessionData.drivers || {}).forEach(function (driverNumber) {
            if (rosterMap && !rosterMap[driverNumber]) return;
            if (selectedByDriver[driverNumber]) return;
            let candidate = buildSingleLapCandidate(sessionData, driverNumber);
            if (candidate) selectedByDriver[driverNumber] = candidate;
        });
    });

    Object.keys(rosterMap || {}).forEach(function (driverNumber) {
        if (selectedByDriver[driverNumber]) return;
        let driver = rosterMap[driverNumber];
        selectedByDriver[driverNumber] = {
            driverId: driver.driverId,
            code: driver.code,
            fullName: driver.fullName,
            teamKey: driver.teamKey,
            teamName: driver.teamName,
            teamColor: driver.teamColor,
            headshot: driver.headshot,
            seconds: NaN,
            lapTime: '',
            compound: '',
            laps: 0,
            sector1Seconds: NaN,
            sector2Seconds: NaN,
            sector3Seconds: NaN,
            s1: '',
            s2: '',
            s3: '',
            idealSeconds: NaN,
            idealLap: '',
            sourceSession: '',
        };
    });

    rows = Object.keys(selectedByDriver)
        .map(function (driverNumber) {
            return selectedByDriver[driverNumber];
        })
        .sort(function (a, b) {
            return sortFiniteRows(a, b, 'seconds');
        });

    finiteRows = rows.filter(function (row) {
        return isFiniteNumber(row.seconds);
    });
    leaderSeconds = finiteRows.length ? finiteRows[0].seconds : NaN;

    rows.forEach(function (row) {
        row.gap =
            isFiniteNumber(row.seconds) && isFiniteNumber(leaderSeconds) ? formatGap(row.seconds - leaderSeconds) : '';
    });

    return rows;
}

function trimUsableLongRunLaps(laps, minLaps) {
    if (!laps || !laps.length) return [];
    let sortedDurations = laps
        .map(function (lap) {
            return lap.seconds;
        })
        .slice()
        .sort(function (a, b) {
            return a - b;
        });
    let median = sortedDurations[Math.floor(sortedDurations.length / 2)];
    let filtered = laps.filter(function (lap) {
        return lap.seconds <= median + 3.5 && lap.seconds >= median - 2;
    });
    if (filtered.length >= 10) filtered = filtered.slice(1, filtered.length - 1);
    else if (filtered.length >= 8) filtered = filtered.slice(1);
    if (filtered.length < minLaps) return laps.slice();
    return filtered;
}

function buildLongRunCandidatesForThreshold(sessionDataList, rosterMap, minLaps) {
    let bestByDriver = {};

    (sessionDataList || []).forEach(function (sessionData, sessionIndex) {
        Object.keys(sessionData.stintsByDriver).forEach(function (driverNumber) {
            let driver = sessionData.drivers[driverNumber];
            let driverLaps = sessionData.lapsByDriver[driverNumber] || [];
            if (rosterMap && !rosterMap[driverNumber]) return;
            if (!driver) return;

            sessionData.stintsByDriver[driverNumber].forEach(function (stint) {
                let start = parseInt(stint.lap_start, 10) || 0;
                let end = parseInt(stint.lap_end, 10) || 0;
                let valid = driverLaps
                    .filter(function (lap) {
                        let lapNumber = parseInt(lap && lap.lap_number, 10) || 0;
                        let lapSeconds = parseNumber(lap && lap.lap_duration);
                        return (
                            lapNumber >= start &&
                            lapNumber <= end &&
                            isFiniteNumber(lapSeconds) &&
                            lapSeconds > 0 &&
                            !(lap && lap.is_pit_out_lap)
                        );
                    })
                    .map(function (lap) {
                        return {
                            lapNumber: parseInt(lap.lap_number, 10) || 0,
                            seconds: parseNumber(lap.lap_duration),
                        };
                    })
                    .sort(function (a, b) {
                        return a.lapNumber - b.lapNumber;
                    });

                let usable = trimUsableLongRunLaps(valid, minLaps);
                if (usable.length < minLaps) return;

                let durations = usable.map(function (lap) {
                    return lap.seconds;
                });
                let average = mean(durations);
                let deg = linearSlope(durations);
                let candidate = {
                    driverId: driver.driverId,
                    code: driver.code,
                    fullName: driver.fullName,
                    teamKey: driver.teamKey,
                    teamName: driver.teamName,
                    teamColor: driver.teamColor,
                    headshot: driver.headshot,
                    avgSeconds: average,
                    avgLap: formatLapTime(average),
                    compound: formatCompound(stint.compound),
                    stintLaps: usable.length,
                    window: 'Laps ' + usable[0].lapNumber + '-' + usable[usable.length - 1].lapNumber,
                    degSeconds: deg,
                    sessionIndex: sessionIndex,
                    sourceSession: String((sessionData.session && sessionData.session.session_name) || ''),
                };

                if (
                    !bestByDriver[driverNumber] ||
                    candidate.stintLaps > bestByDriver[driverNumber].stintLaps ||
                    (candidate.stintLaps === bestByDriver[driverNumber].stintLaps &&
                        candidate.sessionIndex < bestByDriver[driverNumber].sessionIndex) ||
                    (candidate.stintLaps === bestByDriver[driverNumber].stintLaps &&
                        candidate.sessionIndex === bestByDriver[driverNumber].sessionIndex &&
                        candidate.avgSeconds < bestByDriver[driverNumber].avgSeconds)
                ) {
                    bestByDriver[driverNumber] = candidate;
                }
            });
        });
    });

    return Object.keys(bestByDriver).map(function (driverNumber) {
        return bestByDriver[driverNumber];
    });
}

function buildBestLongRunCandidates(sessionDataList, rosterMap) {
    let thresholds = [5, 4, 3, 2, 1];
    let desiredCount = Object.keys(rosterMap || {}).length;
    let best = [];
    let i;

    for (i = 0; i < thresholds.length; i += 1) {
        let candidates = buildLongRunCandidatesForThreshold(sessionDataList, rosterMap, thresholds[i]);
        if (candidates.length > best.length) best = candidates;
        if (candidates.length >= desiredCount) {
            best = candidates;
            break;
        }
    }

    let byDriver = {};
    best.forEach(function (candidate) {
        byDriver[candidate.driverId] = candidate;
    });

    Object.keys(rosterMap || {}).forEach(function (driverNumber) {
        let driver = rosterMap[driverNumber];
        if (byDriver[driver.driverId]) return;
        best.push({
            driverId: driver.driverId,
            code: driver.code,
            fullName: driver.fullName,
            teamKey: driver.teamKey,
            teamName: driver.teamName,
            teamColor: driver.teamColor,
            headshot: driver.headshot,
            avgSeconds: NaN,
            avgLap: '',
            compound: '',
            stintLaps: 0,
            window: '',
            degSeconds: NaN,
            sessionIndex: 999,
            sourceSession: '',
        });
    });

    return best;
}

function buildLongRunRows(candidates) {
    let rows = (candidates || []).slice().sort(function (a, b) {
        return sortFiniteRows(a, b, 'avgSeconds');
    });
    let finite = rows.filter(function (row) {
        return isFiniteNumber(row.avgSeconds);
    });
    let leader = finite.length ? finite[0].avgSeconds : NaN;
    rows.forEach(function (row) {
        row.delta = isFiniteNumber(row.avgSeconds) && isFiniteNumber(leader) ? formatGap(row.avgSeconds - leader) : '';
    });
    return rows.map(function (row) {
        return {
            driverId: row.driverId,
            code: row.code,
            fullName: row.fullName,
            teamKey: row.teamKey,
            teamName: row.teamName,
            teamColor: row.teamColor,
            avgLap: row.avgLap,
            delta: row.delta,
            compound: row.compound,
            stintLaps: row.stintLaps,
            sourceSession: row.sourceSession,
        };
    });
}

function buildTyreDegRows(candidates) {
    let rows = (candidates || []).slice().sort(function (a, b) {
        return sortFiniteRows(a, b, 'degSeconds');
    });
    let finite = rows.filter(function (row) {
        return isFiniteNumber(row.degSeconds);
    });
    let leader = finite.length ? finite[0].degSeconds : NaN;
    return rows.map(function (row) {
        return {
            driverId: row.driverId,
            code: row.code,
            fullName: row.fullName,
            teamKey: row.teamKey,
            teamName: row.teamName,
            teamColor: row.teamColor,
            compound: row.compound,
            deg: isFiniteNumber(row.degSeconds) ? formatDeg(row.degSeconds) : '',
            delta: isFiniteNumber(row.degSeconds) && isFiniteNumber(leader) ? formatGap(row.degSeconds - leader) : '',
            stintLaps: row.stintLaps,
            window: row.window,
            sourceSession: row.sourceSession,
        };
    });
}

function buildCompoundUsageRows(sessionData, singleLapRows) {
    let usageByDriver = {};
    let orderMap = {};

    (singleLapRows || []).forEach(function (row, index) {
        orderMap[row.driverId] = index;
    });

    Object.keys(sessionData.drivers).forEach(function (driverNumber) {
        let driver = sessionData.drivers[driverNumber];
        usageByDriver[driverNumber] = {
            driverId: driver.driverId,
            code: driver.code,
            fullName: driver.fullName,
            teamKey: driver.teamKey,
            teamName: driver.teamName,
            teamColor: driver.teamColor,
            soft: 0,
            medium: 0,
            hard: 0,
            order:
                typeof orderMap[driver.driverId] === 'number'
                    ? orderMap[driver.driverId]
                    : 999 + Object.keys(usageByDriver).length,
        };
    });

    Object.keys(sessionData.stintsByDriver).forEach(function (driverNumber) {
        let usage = usageByDriver[driverNumber];
        if (!usage) return;

        sessionData.stintsByDriver[driverNumber].forEach(function (stint) {
            let laps = Math.max(0, (parseInt(stint.lap_end, 10) || 0) - (parseInt(stint.lap_start, 10) || 0) + 1);
            let compound = String(stint.compound || '').toUpperCase();
            if (!laps) return;
            if (compound === 'SOFT') usage.soft += laps;
            if (compound === 'MEDIUM') usage.medium += laps;
            if (compound === 'HARD') usage.hard += laps;
        });
    });

    return Object.keys(usageByDriver)
        .map(function (driverNumber) {
            return usageByDriver[driverNumber];
        })
        .filter(function (row) {
            return row.soft || row.medium || row.hard;
        })
        .sort(function (a, b) {
            return a.order - b.order;
        })
        .map(function (row) {
            delete row.order;
            return row;
        });
}

function buildTeamIdealRows(singleLapRows) {
    let teamMap = {};

    (singleLapRows || []).forEach(function (row) {
        let lapSeconds = row.seconds;
        let s1 = row.sector1Seconds;
        let s2 = row.sector2Seconds;
        let s3 = row.sector3Seconds;
        let team;

        if (!row || !row.teamKey) return;
        if (!isFiniteNumber(lapSeconds) || !isFiniteNumber(s1) || !isFiniteNumber(s2) || !isFiniteNumber(s3)) return;

        team = teamMap[row.teamKey];
        if (!team) {
            team = teamMap[row.teamKey] = {
                teamKey: row.teamKey,
                teamName: row.teamName,
                teamColor: row.teamColor,
                code: TEAM_CODES[row.teamKey] || row.teamName.substring(0, 3).toUpperCase(),
                lapSeconds: Infinity,
                s1: Infinity,
                s2: Infinity,
                s3: Infinity,
            };
        }

        if (lapSeconds < team.lapSeconds) team.lapSeconds = lapSeconds;
        if (s1 < team.s1) team.s1 = s1;
        if (s2 < team.s2) team.s2 = s2;
        if (s3 < team.s3) team.s3 = s3;
    });

    let rows = Object.keys(teamMap)
        .map(function (teamKey) {
            let row = teamMap[teamKey];
            row.idealSeconds = row.s1 + row.s2 + row.s3;
            return row;
        })
        .sort(function (a, b) {
            return a.lapSeconds - b.lapSeconds;
        });

    let bestIdeal = rows.length
        ? rows
              .map(function (row) {
                  return row.idealSeconds;
              })
              .sort(function (a, b) {
                  return a - b;
              })[0]
        : NaN;

    return rows.map(function (row, index) {
        return {
            pos: index + 1,
            teamKey: row.teamKey,
            teamName: row.teamName,
            teamColor: row.teamColor,
            code: row.code,
            lapSeconds: row.lapSeconds,
            idealSeconds: row.idealSeconds,
            sector1Seconds: row.s1,
            sector2Seconds: row.s2,
            sector3Seconds: row.s3,
            lapTime: formatLapTime(row.lapSeconds),
            s1: formatLapTime(row.s1),
            s2: formatLapTime(row.s2),
            s3: formatLapTime(row.s3),
            idealLap: formatLapTime(row.idealSeconds),
            gapToFirst: formatGap(row.idealSeconds - bestIdeal),
        };
    });
}

function buildCornerPerformanceRows(teamIdealRows) {
    let rows = (teamIdealRows || [])
        .map(function (row) {
            return {
                teamKey: row.teamKey,
                teamName: row.teamName,
                teamColor: row.teamColor,
                code: row.code,
                s1Seconds: parseNumber(row.sector1Seconds),
                s2Seconds: parseNumber(row.sector2Seconds),
                s3Seconds: parseNumber(row.sector3Seconds),
                idealSeconds: parseNumber(row.idealSeconds),
            };
        })
        .filter(function (row) {
            return (
                isFiniteNumber(row.s1Seconds) &&
                isFiniteNumber(row.s2Seconds) &&
                isFiniteNumber(row.s3Seconds) &&
                isFiniteNumber(row.idealSeconds)
            );
        });

    let bestS1 = rows.length
        ? rows
              .map(function (row) {
                  return row.s1Seconds;
              })
              .sort(function (a, b) {
                  return a - b;
              })[0]
        : NaN;
    let bestS2 = rows.length
        ? rows
              .map(function (row) {
                  return row.s2Seconds;
              })
              .sort(function (a, b) {
                  return a - b;
              })[0]
        : NaN;
    let bestS3 = rows.length
        ? rows
              .map(function (row) {
                  return row.s3Seconds;
              })
              .sort(function (a, b) {
                  return a - b;
              })[0]
        : NaN;
    let bestOverall = rows.length
        ? rows
              .map(function (row) {
                  return row.idealSeconds;
              })
              .sort(function (a, b) {
                  return a - b;
              })[0]
        : NaN;

    return rows
        .sort(function (a, b) {
            return a.idealSeconds - b.idealSeconds;
        })
        .map(function (row) {
            return {
                teamKey: row.teamKey,
                teamName: row.teamName,
                teamColor: row.teamColor,
                code: row.code,
                slowCorners: formatGap(row.s1Seconds - bestS1),
                mediumCorners: formatGap(row.s2Seconds - bestS2),
                fastCorners: formatGap(row.s3Seconds - bestS3),
                overall: formatGap(row.idealSeconds - bestOverall),
            };
        });
}

function buildRacePaceSessionCandidates(sessionData, rosterMap, minLaps) {
    let teamMap = {};

    Object.keys(sessionData.stintsByDriver).forEach(function (driverNumber) {
        let driver = sessionData.drivers[driverNumber];
        let driverLaps = sessionData.lapsByDriver[driverNumber] || [];

        if (rosterMap && !rosterMap[driverNumber]) return;
        if (!driver || !driver.teamKey) return;

        sessionData.stintsByDriver[driverNumber].forEach(function (stint) {
            let start = parseInt(stint.lap_start, 10) || 0;
            let end = parseInt(stint.lap_end, 10) || 0;
            let valid = driverLaps
                .filter(function (lap) {
                    let lapNumber = parseInt(lap && lap.lap_number, 10) || 0;
                    let lapSeconds = parseNumber(lap && lap.lap_duration);
                    return (
                        lapNumber >= start &&
                        lapNumber <= end &&
                        isFiniteNumber(lapSeconds) &&
                        lapSeconds > 0 &&
                        !(lap && lap.is_pit_out_lap)
                    );
                })
                .map(function (lap) {
                    return {
                        lapNumber: parseInt(lap.lap_number, 10) || 0,
                        seconds: parseNumber(lap.lap_duration),
                    };
                })
                .sort(function (a, b) {
                    return a.lapNumber - b.lapNumber;
                });
            let usable = trimUsableLongRunLaps(valid, minLaps);
            let durations;
            let average;
            let candidate;
            let current;

            if (usable.length < minLaps) return;

            durations = usable.map(function (lap) {
                return lap.seconds;
            });
            average = mean(durations);
            candidate = {
                teamKey: driver.teamKey,
                teamName: driver.teamName,
                teamColor: driver.teamColor,
                avgSeconds: average,
                compound: formatCompound(stint.compound),
                stintLaps: usable.length,
                sourceSession: String((sessionData.session && sessionData.session.session_name) || ''),
            };
            current = teamMap[driver.teamKey];

            if (
                !current ||
                candidate.avgSeconds < current.avgSeconds ||
                (candidate.avgSeconds === current.avgSeconds && candidate.stintLaps > current.stintLaps)
            ) {
                teamMap[driver.teamKey] = candidate;
            }
        });
    });

    let rows = Object.keys(teamMap)
        .map(function (teamKey) {
            return teamMap[teamKey];
        })
        .filter(function (row) {
            return isFiniteNumber(row.avgSeconds);
        })
        .sort(function (a, b) {
            return a.avgSeconds - b.avgSeconds;
        });
    let leader = rows.length ? rows[0].avgSeconds : NaN;

    return rows.map(function (row) {
        row.sessionGap = isFiniteNumber(leader) ? Math.max(0, row.avgSeconds - leader) : NaN;
        return row;
    });
}

function buildRacePaceRowsForThreshold(sessionDataList, rosterMap, minLaps) {
    let selectedByTeam = {};
    let primaryLeader = NaN;
    let sessionPenalty = 0.2;

    (sessionDataList || []).forEach(function (sessionData, sessionIndex) {
        let candidates = buildRacePaceSessionCandidates(sessionData, rosterMap, minLaps);

        if (!candidates.length) return;
        if (!isFiniteNumber(primaryLeader)) primaryLeader = candidates[0].avgSeconds;

        candidates.forEach(function (candidate) {
            let score = candidate.sessionGap + sessionIndex * sessionPenalty;
            let existing = selectedByTeam[candidate.teamKey];
            let next = {
                teamKey: candidate.teamKey,
                teamName: candidate.teamName,
                teamColor: candidate.teamColor,
                avgSeconds: candidate.avgSeconds,
                compound: candidate.compound,
                stintLaps: candidate.stintLaps,
                sourceSession: candidate.sourceSession,
                sessionGap: candidate.sessionGap,
                sessionIndex: sessionIndex,
                score: score,
            };
            let existingPrimaryUsable;

            if (!existing) {
                selectedByTeam[candidate.teamKey] = next;
                return;
            }

            existingPrimaryUsable =
                existing.sessionIndex === 0 && isFiniteNumber(existing.sessionGap) && existing.sessionGap <= 12;
            if (existingPrimaryUsable && sessionIndex > 0) return;

            if (
                next.score + 0.001 < existing.score ||
                (next.score - 0.001 <= existing.score &&
                    next.score + 0.001 >= existing.score &&
                    (next.sessionIndex < existing.sessionIndex ||
                        (next.sessionIndex === existing.sessionIndex && next.avgSeconds < existing.avgSeconds) ||
                        (next.sessionIndex === existing.sessionIndex &&
                            next.avgSeconds === existing.avgSeconds &&
                            next.stintLaps > existing.stintLaps)))
            ) {
                selectedByTeam[candidate.teamKey] = next;
            }
        });
    });

    if (!isFiniteNumber(primaryLeader)) return [];

    let rows = Object.keys(selectedByTeam)
        .map(function (teamKey) {
            let row = selectedByTeam[teamKey];
            row.normalizedSeconds = primaryLeader + row.score;
            return row;
        })
        .sort(function (a, b) {
            return a.normalizedSeconds - b.normalizedSeconds;
        });
    let leader = rows.length ? rows[0].normalizedSeconds : NaN;

    return rows.map(function (row, index) {
        return {
            pos: index + 1,
            teamKey: row.teamKey,
            teamName: row.teamName,
            teamColor: row.teamColor,
            code: TEAM_CODES[row.teamKey] || row.teamName.substring(0, 3).toUpperCase(),
            predictedLap: formatLapTime(row.normalizedSeconds),
            strategy: String(row.compound || '').toUpperCase(),
            gapToFirst: formatGap(row.normalizedSeconds - leader),
        };
    });
}

function buildRacePaceRows(sessionDataList, rosterMap) {
    let thresholds = [MIN_LONG_RUN_LAPS, 4, 3];
    let teamMap = {};
    let desiredCount;
    let bestRows = [];
    let i;

    Object.keys(rosterMap || {}).forEach(function (driverNumber) {
        let driver = rosterMap[driverNumber];
        if (!driver || !driver.teamKey) return;
        teamMap[driver.teamKey] = true;
    });
    desiredCount = Object.keys(teamMap).length;

    for (i = 0; i < thresholds.length; i += 1) {
        let rows = buildRacePaceRowsForThreshold(sessionDataList, rosterMap, thresholds[i]);
        if (rows.length > bestRows.length) bestRows = rows;
        if (rows.length >= desiredCount) {
            bestRows = rows;
            break;
        }
    }

    return bestRows;
}

function buildRoundLabel(session) {
    let location = String(session.location || session.country_name || session.circuit_short_name || 'Unknown');
    return location + ' GP';
}

function summarizeRound({ meeting, roundNumber, selection, singleLapBundles, longRunBundles, raceRosterBundle }) {
    let singleLapData = singleLapBundles.map(buildSessionData);
    let longRunData = longRunBundles.map(buildSessionData);
    let rosterMap = buildSessionData({
        session: meeting.raceSession,
        drivers: raceRosterBundle.drivers,
        laps: [],
        stints: [],
    }).drivers;
    let singleLapRows = buildSingleLapRows(singleLapData, rosterMap);
    let longRunCandidates = buildBestLongRunCandidates(longRunData, rosterMap);
    let teamIdealRows = buildTeamIdealRows(singleLapRows);

    return {
        round: roundNumber,
        grandPrix: buildRoundLabel(meeting.raceSession),
        location: String(meeting.raceSession.location || meeting.raceSession.circuit_short_name || ''),
        date: String(
            selection.singleLapSession.date_start ||
                selection.longRunSession.date_start ||
                meeting.raceSession.date_start ||
                ''
        ).slice(0, 10),
        singleLapSession: String(selection.singleLapSession.session_name || ''),
        longRunSession: String(selection.longRunSession.session_name || ''),
        singleLap: singleLapRows,
        longRun: buildLongRunRows(longRunCandidates),
        tyreDeg: buildTyreDegRows(longRunCandidates),
        compoundUsage: buildCompoundUsageRows(longRunData[0], singleLapRows),
        teamIdealLap: teamIdealRows,
        cornerPerformance: buildCornerPerformanceRows(teamIdealRows),
        racePacePrediction: buildRacePaceRows(longRunData, rosterMap),
    };
}

export { summarizeRound };

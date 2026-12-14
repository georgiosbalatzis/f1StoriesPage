#!/usr/bin/env node
var fs = require('fs');
var path = require('path');
var { summarizeRound } = require('../../tools/standings/debrief-metrics.js');

var OPENF1 = 'https://api.openf1.org/v1';
var DEFAULT_YEAR = new Date().getFullYear();
var OUTPUT_PATH = path.join(__dirname, 'debrief-cache.json');
var REQUEST_TIMEOUT_MS = 15000;

function sleep(ms) {
    return new Promise(function (resolve) {
        setTimeout(resolve, ms);
    });
}

function parseDateValue(value) {
    var timestamp = Date.parse(value || '');
    return Number.isFinite(timestamp) ? timestamp : 0;
}

function readExistingCache(expectedYear) {
    if (!fs.existsSync(OUTPUT_PATH)) return null;
    try {
        var parsed = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
        if (!parsed || parsed.version !== 2 || parseInt(parsed.season, 10) !== parseInt(expectedYear, 10)) {
            return null;
        }
        return parsed;
    } catch (_) {
        return null;
    }
}

function writeAtomic(file, data) {
    var temp = file + '.' + process.pid + '.tmp';
    try {
        fs.writeFileSync(temp, data, 'utf8');
        fs.renameSync(temp, file);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
}

var metricFields = {
    singleLap: ['lapTime'],
    longRun: ['avgLap'],
    tyreDeg: ['deg'],
    compoundUsage: ['soft', 'medium', 'hard'],
    teamIdealLap: ['idealLap'],
    cornerPerformance: ['slowCorners', 'mediumCorners', 'fastCorners', 'overall'],
    racePacePrediction: ['predictedLap'],
};
function hasMetric(round, metric) {
    return ((round && round[metric]) || []).some(function (row) {
        return (
            row &&
            metricFields[metric].some(function (field) {
                return row[field] !== null && row[field] !== undefined && row[field] !== '';
            })
        );
    });
}

function sameJsonExceptKey(left, right, key) {
    if (!left || !right) return false;
    var a = Object.assign({}, left);
    var b = Object.assign({}, right);
    delete a[key];
    delete b[key];
    return JSON.stringify(a) === JSON.stringify(b);
}

function isCompletedSession(session) {
    if (!session || session.is_cancelled) return false;
    var d = parseDateValue(session.date_end || session.date_start || session.date);
    return d > 0 && d <= Date.now();
}

async function fetchJSON(url, attempt) {
    var tries = typeof attempt === 'number' ? attempt : 0;
    var response;
    var data;
    var retryAfter;
    var delay;
    var controller;
    var timeoutId;

    if (typeof fetch !== 'function') {
        throw new Error('This script requires a Node.js version with fetch support.');
    }

    try {
        if (typeof AbortController === 'function') {
            controller = new AbortController();
            timeoutId = setTimeout(function () {
                controller.abort();
            }, REQUEST_TIMEOUT_MS);
        }
        response = await fetch(url, {
            headers: {
                'user-agent': 'f1stories-debrief-cache/1.0',
            },
            signal: controller ? controller.signal : undefined,
        });
    } catch (error) {
        if (tries < 3) {
            await sleep((tries + 1) * 800);
            return fetchJSON(url, tries + 1);
        }
        throw error;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }

    if (response.status === 429 || response.status >= 500) {
        if (tries < 5) {
            retryAfter = parseInt(response.headers.get('retry-after'), 10) || 0;
            delay = retryAfter > 0 ? retryAfter * 1000 : (tries + 1) * 1500;
            await sleep(delay);
            return fetchJSON(url, tries + 1);
        }
    }

    if (!response.ok) {
        throw new Error('HTTP ' + response.status + ' for ' + url);
    }

    data = await response.json();
    await sleep(220);
    return data;
}

function buildMeetings(sessions) {
    var grouped = {};
    var keys;
    var meetings = [];

    (sessions || []).forEach(function (session) {
        if (!session || session.meeting_key == null || !isCompletedSession(session)) return;
        var key = String(session.meeting_key);
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(session);
    });

    keys = Object.keys(grouped);
    keys.forEach(function (key) {
        var list = grouped[key].slice().sort(function (a, b) {
            return (
                parseDateValue(a.date_start || a.date_end || a.date) -
                parseDateValue(b.date_start || b.date_end || b.date)
            );
        });
        var raceSession = null;
        var i;

        for (i = 0; i < list.length; i += 1) {
            if ((list[i].session_name || '').toLowerCase() === 'race') {
                raceSession = list[i];
                break;
            }
        }

        if (!raceSession) return;

        meetings.push({
            meetingKey: key,
            sessions: list,
            raceSession: raceSession,
        });
    });

    meetings.sort(function (a, b) {
        return (
            parseDateValue(a.raceSession.date_start || a.raceSession.date_end || a.raceSession.date) -
            parseDateValue(b.raceSession.date_start || b.raceSession.date_end || b.raceSession.date)
        );
    });

    return meetings;
}

function chooseDebriefSessions(meeting) {
    var byName = {};
    var sessions = (meeting && meeting.sessions) || [];
    var i;

    for (i = 0; i < sessions.length; i += 1) {
        var name = String(sessions[i].session_name || '').toLowerCase();
        if (!byName[name]) byName[name] = [];
        byName[name].push(sessions[i]);
    }

    var practice1 = (byName['practice 1'] || [])[0] || null;
    var practice2 = (byName['practice 2'] || [])[0] || null;
    var practice3 = (byName['practice 3'] || [])[0] || null;
    var sprintQualifying = (byName['sprint qualifying'] || [])[0] || null;
    var qualifying = (byName['qualifying'] || [])[0] || null;
    var singleLapSession = practice2 || sprintQualifying || practice1 || practice3 || qualifying || meeting.raceSession;
    var longRunSession = practice2 || practice1 || practice3 || singleLapSession;

    if (sprintQualifying && !practice2) {
        singleLapSession = sprintQualifying;
    }

    return {
        singleLapSession: singleLapSession,
        longRunSession: longRunSession,
    };
}

function pushUniqueSession(list, session) {
    var key;
    var i;
    if (!session || session.session_key == null) return;
    key = String(session.session_key);
    for (i = 0; i < list.length; i += 1) {
        if (String(list[i].session_key) === key) return;
    }
    list.push(session);
}

function buildSingleLapSessionList(meeting, primarySession) {
    var sessions = [];
    var preferred = ['Practice 2', 'Sprint Qualifying', 'Practice 1', 'Practice 3', 'Qualifying'];

    pushUniqueSession(sessions, primarySession);
    preferred.forEach(function (name) {
        (meeting.sessions || []).forEach(function (session) {
            if (session && session.session_name === name) pushUniqueSession(sessions, session);
        });
    });

    return sessions;
}

function buildLongRunSessionList(meeting, primarySession) {
    var sessions = [];
    var preferred = ['Practice 2', 'Practice 1', 'Practice 3'];

    pushUniqueSession(sessions, primarySession);
    preferred.forEach(function (name) {
        (meeting.sessions || []).forEach(function (session) {
            if (session && session.session_name === name) pushUniqueSession(sessions, session);
        });
    });

    return sessions;
}

async function getSessionBundle(session, cache) {
    var key = String(session.session_key);
    var drivers;
    var laps;
    var stints;
    if (cache[key]) return cache[key];

    drivers = await fetchJSON(OPENF1 + '/drivers?session_key=' + encodeURIComponent(key));
    laps = await fetchJSON(OPENF1 + '/laps?session_key=' + encodeURIComponent(key));
    stints = await fetchJSON(OPENF1 + '/stints?session_key=' + encodeURIComponent(key));

    cache[key] = {
        session: session,
        drivers: Array.isArray(drivers) ? drivers : [],
        laps: Array.isArray(laps) ? laps : [],
        stints: Array.isArray(stints) ? stints : [],
    };

    return cache[key];
}

async function getSessionBundles(sessions, cache) {
    var bundles = [];
    var i;
    for (i = 0; i < (sessions || []).length; i += 1) {
        bundles.push(await getSessionBundle(sessions[i], cache));
    }
    return bundles;
}

async function buildRound(meeting, roundNumber, cache) {
    var selection = chooseDebriefSessions(meeting);
    var singleLapSessions = buildSingleLapSessionList(meeting, selection.singleLapSession);
    var longRunSessions = buildLongRunSessionList(meeting, selection.longRunSession);
    var singleLapBundles = await getSessionBundles(singleLapSessions, cache);
    var longRunBundles = await getSessionBundles(longRunSessions, cache);
    var raceRosterBundle = await getSessionBundle(meeting.raceSession, cache);
    return summarizeRound({ meeting, roundNumber, selection, singleLapBundles, longRunBundles, raceRosterBundle });
}

function parseCliOptions(argv) {
    var args = Array.isArray(argv) ? argv : [];
    var options = { force: false };
    var i;

    for (i = 2; i < args.length; i += 1) {
        if (args[i] === '--force' || args[i] === '-f') {
            options.force = true;
        } else if (args[i] === '--year') {
            options.year = parseInt(args[i + 1], 10);
            i += 1;
        }
    }

    return options;
}

async function updateDebriefCache(options) {
    var year = parseInt(options && options.year, 10) || DEFAULT_YEAR;
    var existing = readExistingCache(year);
    var sessions = await fetchJSON(OPENF1 + '/sessions?year=' + encodeURIComponent(year));
    var meetings = buildMeetings(sessions);
    var rounds = [];
    var cache = {};
    var i;

    for (i = 0; i < meetings.length; i += 1) {
        rounds.push(await buildRound(meetings[i], i + 1, cache));
    }

    if (
        options &&
        options.requireMetrics &&
        !rounds.some(function (round) {
            return hasMetric(round, 'singleLap') || hasMetric(round, 'longRun');
        })
    ) {
        throw new Error('debrief: practice and sprint qualifying data are not available');
    }
    var payload = {
        version: 2,
        season: year,
        generatedAt: new Date().toISOString(),
        source: {
            label: 'OpenF1 Friday Debrief cache',
            upstream: 'https://api.openf1.org/v1',
            note: 'Derived from completed OpenF1 Friday sessions. Single Lap and Team Ideal use Practice 2 or Sprint Qualifying; Long Run, Tyre Deg and Race Pace use Practice 2 or Practice 1 on sprint weekends.',
        },
        rounds: rounds,
    };
    if (sameJsonExceptKey(existing, payload, 'generatedAt') && existing.generatedAt) {
        payload.generatedAt = existing.generatedAt;
    }

    // Every round is rebuilt on each run, so an upstream gap would otherwise blank rounds already published.
    var missing = [];
    ((existing && existing.rounds) || []).forEach(function (oldRound) {
        var newRound = rounds.find(function (round) {
            return oldRound.grandPrix ? round.grandPrix === oldRound.grandPrix : round.round === oldRound.round;
        });
        Object.keys(metricFields).forEach(function (metric) {
            if (hasMetric(oldRound, metric) && !hasMetric(newRound, metric)) {
                missing.push((oldRound.grandPrix || oldRound.round) + ' ' + metric);
            }
        });
    });
    if (missing.length) {
        var message = 'debrief: removing populated rounds or metrics: ' + missing.join(', ');
        if (!(options && options.force)) throw new Error(message);
        console.warn(message);
    }

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    writeAtomic(OUTPUT_PATH, JSON.stringify(payload) + '\n');

    return {
        outputPath: OUTPUT_PATH,
        season: year,
        roundCount: rounds.length,
    };
}

async function main() {
    var result = await updateDebriefCache(parseCliOptions(process.argv));
    process.stdout.write('Updated ' + result.outputPath + ' with ' + result.roundCount + ' rounds.\n');
}

if (require.main === module) {
    main().catch(function (error) {
        process.stderr.write(error && error.stack ? error.stack + '\n' : String(error) + '\n');
        process.exit(1);
    });
}

module.exports = {
    DEBRIEF_CACHE_OUTPUT_PATH: OUTPUT_PATH,
    updateDebriefCache: updateDebriefCache,
};

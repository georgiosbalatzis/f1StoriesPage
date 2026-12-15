import { esc, formatEditorialDate, sessionLabel } from '../core/format.js';
import {
    DIRTY_AIR_CATEGORIES,
    getDirtyAirCategoryMeta,
    getDirtyAirCategoryKey,
    buildDirtyAirSummary,
    buildDirtyAirTimelineSegments,
    buildDirtyAirSessionData,
} from '../core/dirty-air-model.js';
import {
    fetchJSON,
    fetchJSONWithTimeout,
    fetchOpenF1BySessionKeys,
    fetchOpenF1ByDriverNumbers,
} from '../core/fetchers.js';
import { setTrustedHtml } from '../core/rendering.js';
import { isFiniteNumber } from './_shared.js';
import { loadDriverRoster, supplementDriverRecords } from '../core/roster.js';

const ROSTER_SNAPSHOT_URL = 'standings-cache.json';
const OPENF1 = 'https://api.openf1.org/v1';
// A small session index, then one cached file per session, fetched when it is shown.
const DIRTY_AIR_CACHE_URL = 'dirty-air/index.json';
const YEAR = new Date().getFullYear();

const dirtyAirTable = document.getElementById('dirty-air-table');

const state = {
    loaded: false,
    loading: false,
    pendingReload: false,
    sessions: [],
    selectedSessionKey: '',
    activeView: 'summary',
    sessionCache: {},
    cacheBundle: null,
    cachePromise: null,
    cacheAttempted: false,
};

let DIRTY_AIR_MINISECTORS = 30;

let onRendered = null;
let onSessionChange = null;
// The last full report render: revisiting the tab with the same data, session and view keeps
// this DOM instead of rebuilding it (the rebuild cost several dropped frames on mobile).
let lastRender = null;
// Builder for a timeline view that has not been shown yet (see renderDirtyAir).
let pendingTimeline = null;

function renderKey() {
    return String(state.selectedSessionKey) + '|' + sanitizeView(state.activeView) + '|' + state.sessions.length;
}
let listenersBound = false;

export function initDirtyAir(options) {
    if (options && typeof options.onRendered === 'function') onRendered = options.onRendered;
    if (options && typeof options.onSessionChange === 'function') onSessionChange = options.onSessionChange;

    if (!listenersBound && dirtyAirTable) {
        dirtyAirTable.addEventListener('click', handleTableClick, true);
        dirtyAirTable.addEventListener('change', handleSessionChange, true);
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
    if (state.loading) {
        state.pendingReload = true;
        return;
    }
    if (state.loaded) renderSelectedSession(true);
}

export function ensureLoaded(forceReload) {
    if (!dirtyAirTable) return;
    if (state.loading) return;
    if (state.loaded && !forceReload) {
        const cached = state.sessionCache[String(state.selectedSessionKey)];
        const selectedSession = getSelectedSessionRecord();
        if (cached && selectedSession) {
            if (
                lastRender &&
                lastRender.data === cached &&
                lastRender.key === renderKey() &&
                dirtyAirTable.firstElementChild === lastRender.node
            ) {
                fireRendered(null);
                return;
            }
            renderDirtyAir(cached, selectedSession);
            return;
        }
    }
    loadAndRenderDirtyAir(true);
}

function fireRendered(animate, revealPending) {
    if (onRendered) onRendered('dirty-air', animate, revealPending);
}

function sanitizeView(value) {
    return value === 'timeline' ? 'timeline' : 'summary';
}

function applyViewState() {
    if (!dirtyAirTable) return;
    const activeView = sanitizeView(state.activeView);
    dirtyAirTable.querySelectorAll('[data-dirty-air-view]').forEach(function (btn) {
        const isActive = btn.getAttribute('data-dirty-air-view') === activeView;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    dirtyAirTable.querySelectorAll('[data-dirty-air-panel]').forEach(function (panel) {
        const isActive = panel.getAttribute('data-dirty-air-panel') === activeView;
        if (isActive && pendingTimeline && activeView === 'timeline') {
            setTrustedHtml(panel, pendingTimeline(), 'dirty air timeline template');
            pendingTimeline = null;
        }
        panel.classList.toggle('active', isActive);
    });
}

function ensureSelectedSessionExists() {
    if (!state.sessions.length) return '';
    const hasSelected = state.sessions.some(function (item) {
        return String(item.session_key) === String(state.selectedSessionKey);
    });
    if (!state.selectedSessionKey || !hasSelected) {
        state.selectedSessionKey = String(state.sessions[state.sessions.length - 1].session_key);
    }
    return state.selectedSessionKey;
}

function getSelectedSessionRecord() {
    const selectedSessionKey = ensureSelectedSessionExists();
    return (
        state.sessions.filter(function (item) {
            return String(item.session_key) === String(selectedSessionKey);
        })[0] || null
    );
}

function renderSelectedSession(useSkeleton) {
    if (!dirtyAirTable) return;
    if (state.loading) {
        state.pendingReload = true;
        return;
    }

    const selectedSession = getSelectedSessionRecord();
    if (!selectedSession) {
        renderDirtyAir(null, null);
        return;
    }

    const cacheKey = String(selectedSession.session_key);
    const cached = state.sessionCache[cacheKey];
    if (cached && shouldReuseDirtyAirSessionCache(cached)) {
        renderDirtyAir(cached, selectedSession);
        return;
    }

    state.loaded = false;
    loadAndRenderDirtyAir(useSkeleton);
}

function handleTableClick(event) {
    const viewTab = event.target.closest('[data-dirty-air-view]');
    if (!viewTab) return;

    const nextView = sanitizeView(viewTab.getAttribute('data-dirty-air-view'));
    if (nextView === state.activeView) return;

    event.stopImmediatePropagation();
    state.activeView = nextView;
    applyViewState();
    // The existing report now represents this view; keep it on the next tab visit.
    if (lastRender && dirtyAirTable.firstElementChild === lastRender.node) lastRender.key = renderKey();
    fireRendered(true, true);
}

function handleSessionChange(event) {
    const raceSelect = event.target.closest('[data-dirty-air-select]');
    if (!raceSelect) return;

    event.stopImmediatePropagation();
    if (raceSelect.value === String(state.selectedSessionKey)) return;
    state.selectedSessionKey = raceSelect.value;
    state.loaded = false;
    if (onSessionChange) onSessionChange(state.selectedSessionKey);
    loadAndRenderDirtyAir(true);
}

function isCompletedSession(session) {
    if (!session || session.is_cancelled) return false;
    const dateValue = session.date_end || session.date_start || session.date;
    return dateValue ? new Date(dateValue) <= new Date() : false;
}

function getSessionLabel(session) {
    const meeting = session.meeting_name || session.country_name || session.location || 'Session';
    const sessionName = sessionLabel(session.session_name || session.session_type || 'Qualifying');
    return meeting + ' · ' + sessionName;
}

function formatSessionDateShort(session) {
    return formatEditorialDate(session && (session.date_start || session.date || session.date_end));
}

function getCompletedRaceSessions() {
    return fetchJSON(OPENF1 + '/sessions?year=' + YEAR + '&session_type=Race').then(function (sessions) {
        return (sessions || [])
            .filter(function (session) {
                const sessionName = ((session && session.session_name) || '').toLowerCase();
                return isCompletedSession(session) && sessionName.indexOf('sprint') === -1;
            })
            .sort(function (a, b) {
                return new Date(a.date_start || a.date || 0) - new Date(b.date_start || b.date || 0);
            });
    });
}

function getDirtyAirAxisStep(maxLaps) {
    if (maxLaps <= 18) return 2;
    if (maxLaps <= 40) return 4;
    if (maxLaps <= 70) return 4;
    return 5;
}

function buildDirtyAirSummarySegments(totalCells, counts) {
    const safeCounts = counts || {};
    const resolvedTotal = isFiniteNumber(totalCells)
        ? totalCells
        : DIRTY_AIR_CATEGORIES.reduce(function (sum, category) {
              return sum + (parseInt(safeCounts[category.key], 10) || 0);
          }, 0);
    let offset = 0;

    return DIRTY_AIR_CATEGORIES.map(function (category) {
        const categoryCount = parseInt(safeCounts[category.key], 10) || 0;
        const percentage = resolvedTotal ? (categoryCount / resolvedTotal) * 100 : 0;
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
    });
}

function parseDirtyAirInteger(value) {
    const parsed = parseInt(value, 10);
    return isFinite(parsed) ? parsed : 0;
}

function normalizeDirtyAirCachedLaps(laps) {
    return (laps || [])
        .map(function (lap) {
            const lapNumber = parseDirtyAirInteger(lap && (lap.lapNumber != null ? lap.lapNumber : lap.lap_number));
            const cells = ((lap && lap.cells) || [])
                .map(function (cell) {
                    const rawCategoryKey = cell && (cell.categoryKey || cell.category_key || cell.bucket);
                    const gapSeconds = parseFloat(
                        cell && (cell.gapSeconds != null ? cell.gapSeconds : cell.gap_seconds)
                    );

                    return {
                        minisector: parseDirtyAirInteger(
                            cell && (cell.minisector != null ? cell.minisector : cell.minisector_index)
                        ),
                        categoryKey: rawCategoryKey
                            ? getDirtyAirCategoryMeta(String(rawCategoryKey)).key
                            : getDirtyAirCategoryKey(gapSeconds),
                    };
                })
                .filter(function (cell) {
                    return cell.minisector >= 0 && cell.minisector < DIRTY_AIR_MINISECTORS;
                })
                .sort(function (a, b) {
                    return a.minisector - b.minisector;
                });

            return {
                lapNumber: lapNumber,
                cells: cells,
            };
        })
        .filter(function (lap) {
            return lap.lapNumber > 0 && lap.cells.length;
        })
        .sort(function (a, b) {
            return a.lapNumber - b.lapNumber;
        });
}

function normalizeDirtyAirSummaryData(summary, counts, totalCells, cachedLaps) {
    const safeCounts = {};
    const derivedFromLaps = cachedLaps && cachedLaps.length ? buildDirtyAirSummary({ laps: cachedLaps }) : null;
    const summarySegments = (summary && summary.segments) || [];
    let resolvedTotal = parseDirtyAirInteger(summary && summary.totalCells) || parseDirtyAirInteger(totalCells);

    DIRTY_AIR_CATEGORIES.forEach(function (category) {
        let count =
            parseInt(summary && summary.counts ? summary.counts[category.key] : counts && counts[category.key], 10) ||
            0;

        if (!count) {
            summarySegments.some(function (segment) {
                const segmentKey = segment && segment.key ? String(segment.key) : '';
                if (segmentKey !== category.key) return false;
                count = parseDirtyAirInteger(segment && (segment.count != null ? segment.count : segment.totalCells));
                return count > 0;
            });
        }

        if (!count && derivedFromLaps) count = derivedFromLaps.counts[category.key] || 0;
        safeCounts[category.key] = count;
    });

    if (!resolvedTotal && summarySegments.length) {
        resolvedTotal = DIRTY_AIR_CATEGORIES.reduce(function (sum, category) {
            return sum + safeCounts[category.key];
        }, 0);
    }

    if (!resolvedTotal && derivedFromLaps) resolvedTotal = derivedFromLaps.totalCells || 0;

    if (!resolvedTotal) {
        resolvedTotal = DIRTY_AIR_CATEGORIES.reduce(function (sum, category) {
            return sum + safeCounts[category.key];
        }, 0);
    }

    if (
        resolvedTotal &&
        !DIRTY_AIR_CATEGORIES.some(function (category) {
            return safeCounts[category.key] > 0;
        })
    ) {
        summarySegments.forEach(function (segment) {
            const segmentKey = segment && segment.key ? String(segment.key) : '';
            const percentage = parseFloat(segment && (segment.percentage != null ? segment.percentage : segment.share));
            if (!segmentKey || !isFinite(percentage) || percentage <= 0) return;
            safeCounts[segmentKey] = Math.round((percentage / 100) * resolvedTotal);
        });
    }

    return {
        totalCells: resolvedTotal,
        counts: safeCounts,
        segments: buildDirtyAirSummarySegments(resolvedTotal, safeCounts),
    };
}

function normalizeDirtyAirTimelineSegments(segments, cachedLaps) {
    const normalized = (segments || [])
        .map(function (segment) {
            const key = segment && segment.key ? segment.key : 'clean';
            return {
                key: key,
                color: segment && segment.color ? segment.color : getDirtyAirCategoryMeta(key).color,
                startIndex: parseInt(segment && segment.startIndex, 10) || 0,
                endIndex: parseInt(segment && segment.endIndex, 10) || 0,
            };
        })
        .filter(function (segment) {
            return segment.endIndex > segment.startIndex;
        });

    if (normalized.length || !cachedLaps || !cachedLaps.length) return normalized;
    return buildDirtyAirTimelineSegments({ laps: cachedLaps }, DIRTY_AIR_MINISECTORS);
}

function normalizeDirtyAirCacheSession(session) {
    if (!session || session.session_key == null || !(session.rows && session.rows.length)) return null;

    const normalized = {
        session_key: session.session_key,
        meeting_name: session.meeting_name || '',
        circuit_short_name: session.circuit_short_name || '',
        location: session.location || '',
        country_name: session.country_name || '',
        session_name: session.session_name || '',
        session_type: session.session_type || '',
        date_start: session.date_start || session.date || '',
        date_end: session.date_end || '',
        maxLaps: parseInt(session.maxLaps, 10) || 0,
        safetyCarSpans: (session.safetyCarSpans || [])
            .map(function (span) {
                return {
                    startLap: parseInt(span && span.startLap, 10) || 0,
                    endLap: parseInt(span && span.endLap, 10) || 0,
                };
            })
            .filter(function (span) {
                return span.startLap > 0 && span.endLap >= span.startLap;
            }),
        rows: [],
    };

    normalized.rows = (session.rows || [])
        .map(function (row) {
            const cachedLaps = normalizeDirtyAirCachedLaps(row && row.laps);
            const timelineSegments = normalizeDirtyAirTimelineSegments(row && row.timelineSegments, cachedLaps);
            const completedLaps =
                parseDirtyAirInteger(row && row.completedLaps) ||
                cachedLaps.reduce(function (maxLap, lap) {
                    return Math.max(maxLap, lap.lapNumber || 0);
                }, 0) ||
                timelineSegments.reduce(function (maxLap, segment) {
                    return Math.max(maxLap, Math.ceil((segment.endIndex || 0) / DIRTY_AIR_MINISECTORS));
                }, 0);

            return {
                driverNumber: row && row.driverNumber != null ? String(row.driverNumber) : '',
                position: parseInt(row && row.position, 10) || 999,
                acronym: row && row.acronym ? String(row.acronym).toUpperCase() : 'DRV',
                fullName: row && row.fullName ? String(row.fullName) : '',
                headshot: row && row.headshot ? String(row.headshot) : '',
                teamName: row && row.teamName ? String(row.teamName) : 'Team',
                teamColor: row && row.teamColor ? String(row.teamColor) : '41B6E6',
                completedLaps: completedLaps,
                summary: normalizeDirtyAirSummaryData(
                    row && row.summary,
                    row && row.counts,
                    row && row.totalCells,
                    cachedLaps
                ),
                timelineSegments: timelineSegments,
            };
        })
        .sort(function (a, b) {
            if (a.position !== b.position) return a.position - b.position;
            if (a.completedLaps !== b.completedLaps) return b.completedLaps - a.completedLaps;
            return a.acronym.localeCompare(b.acronym);
        });

    if (!normalized.maxLaps) {
        normalized.maxLaps = normalized.rows.reduce(function (maxLap, row) {
            return Math.max(maxLap, row.completedLaps || 0);
        }, 0);
    }

    return normalized;
}

function hasRenderableDirtyAirRows(sessionData) {
    return !!((sessionData && sessionData.rows) || []).some(function (row) {
        return (
            row &&
            ((row.summary && row.summary.totalCells > 0) || (row.timelineSegments && row.timelineSegments.length > 0))
        );
    });
}

function shouldReuseDirtyAirSessionCache(sessionData) {
    if (!sessionData) return false;
    if (hasRenderableDirtyAirRows(sessionData)) return true;

    const rows = sessionData.rows || [];
    if (!rows.length) return false;

    return rows.some(function (row) {
        return (
            row &&
            ((row.completedLaps || 0) > 0 ||
                (row.summary && row.summary.totalCells > 0) ||
                (row.timelineSegments && row.timelineSegments.length > 0))
        );
    });
}

function loadDirtyAirCacheBundle() {
    if (state.cacheBundle) return Promise.resolve(state.cacheBundle);
    if (state.cacheAttempted) return Promise.resolve(null);
    if (state.cachePromise) return state.cachePromise;

    state.cacheAttempted = true;
    state.cachePromise = fetchJSONWithTimeout(DIRTY_AIR_CACHE_URL, 12000)
        .then(function (bundle) {
            if (parseDirtyAirInteger(bundle && bundle.minisectors) > 0) {
                DIRTY_AIR_MINISECTORS = parseDirtyAirInteger(bundle.minisectors);
            }
            const sessions = ((bundle && bundle.sessions) || []).filter(function (session) {
                return session && session.session_key != null;
            });
            state.cacheBundle = {
                version: bundle && bundle.version,
                year: bundle && bundle.year,
                generatedAt: bundle && bundle.generatedAt,
                minisectors: bundle && bundle.minisectors,
                sessions: sessions,
            };

            if (sessions.length) state.sessions = sessions;

            return state.cacheBundle;
        })
        .catch(function (error) {
            console.warn('Dirty air cache unavailable:', error);
            return null;
        });

    return state.cachePromise;
}

function createDirtyAirSkeleton() {
    let summaryRows = '';
    let timelineRows = '';

    for (let i = 0; i < 8; i++) {
        summaryRows +=
            '<div class="dirty-air-summary-row">' +
            '<div class="skel" style="width:44px;height:16px;border-radius:999px;"></div>' +
            '<div class="skel" style="width:100%;height:18px;border-radius:999px;"></div>' +
            '</div>';
    }

    for (let j = 0; j < 8; j++) {
        timelineRows +=
            '<div class="dirty-air-timeline-row">' +
            '<div class="skel" style="width:44px;height:16px;border-radius:999px;"></div>' +
            '<div class="skel" style="width:100%;height:20px;border-radius:999px;"></div>' +
            '</div>';
    }

    return (
        '<div class="dirty-air-skeleton-card">' +
        '<div class="dirty-air-skeleton-head"><div><div class="skel" style="width:220px;height:18px;"></div><div class="skel" style="width:280px;height:11px;margin-top:0.5rem;"></div></div><div class="skel" style="width:220px;height:46px;border-radius:12px;"></div></div>' +
        '<div class="skel" style="width:100%;height:88px;border-radius:16px;margin-bottom:1rem;"></div>' +
        '<div class="dirty-air-skeleton-block">' +
        summaryRows +
        '</div>' +
        '<div class="dirty-air-skeleton-block">' +
        timelineRows +
        '</div>' +
        '</div>'
    );
}

function renderDirtyAir(sessionData, session) {
    if (!dirtyAirTable) return;
    const key = renderKey();
    if (
        lastRender &&
        lastRender.data === sessionData &&
        lastRender.key === key &&
        dirtyAirTable.firstElementChild === lastRender.node
    ) {
        fireRendered(null);
        return;
    }
    pendingTimeline = null;

    const sessionOptions = state.sessions
        .slice()
        .reverse()
        .map(function (item) {
            return (
                '<option value="' +
                esc(item.session_key) +
                '"' +
                (String(item.session_key) === String(state.selectedSessionKey) ? ' selected' : '') +
                '>' +
                esc(
                    (item.meeting_name || item.circuit_short_name || item.location || 'Race') +
                        ' · ' +
                        (formatSessionDateShort(item) ? formatSessionDateShort(item) : getSessionLabel(item))
                ) +
                '</option>'
            );
        })
        .join('');

    if (!sessionData || !session) {
        setTrustedHtml(
            dirtyAirTable,
            '<div class="dirty-air-empty-card">' +
                '<svg class="icon" aria-hidden="true"><use href="#fa-wind"/></svg>' +
                '<p>Δεν υπάρχουν ακόμη ολοκληρωμένοι αγώνες για την ανάλυση Dirty Air.</p>' +
                '<p style="font-size:0.82rem;margin:0.35rem 0 0;">Η καρτέλα ενεργοποιείται μόλις υπάρχουν διαθέσιμα δείγματα τηλεμετρίας αγώνα.</p>' +
                '</div>',
            'dirty air empty state'
        );
        fireRendered();
        return;
    }

    if (!hasRenderableDirtyAirRows(sessionData)) {
        setTrustedHtml(
            dirtyAirTable,
            '<div class="dirty-air-card">' +
                '<div class="dirty-air-head"><div class="dirty-air-head-copy"><h3 class="dirty-air-head-title">Ανάλυση εγγύτητας Dirty Air</h3><p class="dirty-air-head-note">Καθαρός αέρας σημαίνει ότι δεν υπάρχει μονοθέσιο μπροστά μέσα σε 4.0s στο ίδιο minisector. Τα backmarkers που ετοιμάζονται να δεχτούν γύρο υπολογίζονται κανονικά ως κίνηση.</p></div><label class="dirty-air-controls"><span class="dirty-air-controls-label">Διαθέσιμοι αγώνες</span><select class="dirty-air-select" data-dirty-air-select aria-label="Επιλογή αγώνα για την ανάλυση Dirty Air">' +
                sessionOptions +
                '</select></label></div>' +
                '<div class="dirty-air-summary"><div><div class="dirty-air-summary-title">' +
                esc(session.meeting_name || getSessionLabel(session)) +
                '</div><div class="dirty-air-summary-sub">' +
                esc(formatSessionDateShort(session) + ' · ' + sessionLabel(session.session_name || 'Αγώνας')) +
                '</div></div><div class="dirty-air-summary-stats"><div class="dirty-air-summary-stat"><span class="dirty-air-summary-label">Οδηγοί</span><span class="dirty-air-summary-value">0</span></div><div class="dirty-air-summary-stat"><span class="dirty-air-summary-label">Minisectors</span><span class="dirty-air-summary-value">' +
                esc(String(DIRTY_AIR_MINISECTORS)) +
                '</span></div></div></div>' +
                '<div class="dirty-air-empty-card">' +
                '<svg class="icon" aria-hidden="true"><use href="#fa-wind"/></svg>' +
                '<p>Δεν υπάρχουν ακόμη αρκετά δείγματα τηλεμετρίας για τον συγκεκριμένο αγώνα.</p>' +
                '<p style="font-size:0.82rem;margin:0.35rem 0 0;">Διάλεξε άλλο ολοκληρωμένο Grand Prix ή δοκίμασε ξανά αργότερα, όταν το OpenF1 θα έχει περισσότερα δείγματα θέσης.</p>' +
                '</div>' +
                '</div>',
            'dirty air no-data report state'
        );
        fireRendered();
        return;
    }

    const legendHTML = DIRTY_AIR_CATEGORIES.map(function (category) {
        return (
            '<span class="dirty-air-legend-item"><span class="dirty-air-legend-swatch" style="background:#' +
            esc(category.color) +
            ';"></span>' +
            esc(category.label) +
            ' <em>' +
            esc(category.range) +
            '</em></span>'
        );
    }).join('');

    const summaryRowsHTML = sessionData.rows
        .map(function (row) {
            const segmentsHTML = row.summary.segments
                .map(function (segment) {
                    return (
                        '<span class="dirty-air-summary-segment" style="left:' +
                        segment.offset.toFixed(4) +
                        '%;width:' +
                        segment.percentage.toFixed(4) +
                        '%;background:#' +
                        esc(segment.color) +
                        ';" title="' +
                        esc(segment.label + ' · ' + segment.percentage.toFixed(1) + '%') +
                        '"></span>'
                    );
                })
                .join('');

            return (
                '<div class="dirty-air-summary-row">' +
                '<div class="dirty-air-driver-tag"><span class="dirty-air-driver-dot" style="background:#' +
                esc(row.teamColor) +
                ';"></span><span class="dirty-air-driver-code">' +
                esc(row.acronym) +
                '</span></div>' +
                '<div class="dirty-air-summary-bar">' +
                segmentsHTML +
                '</div>' +
                '</div>'
            );
        })
        .join('');

    // The timeline view holds ~90% of the report's nodes; build it only when it is first shown.
    const buildTimeline = function () {
        const maxLaps = Math.max(sessionData.maxLaps, 1);
        const chartWidth = Math.max(780, maxLaps * (maxLaps > 60 ? 24 : 28));
        const chartUnits = maxLaps * DIRTY_AIR_MINISECTORS;
        let lapGridHTML = '';
        for (let lapGrid = 1; lapGrid < maxLaps; lapGrid++) {
            lapGridHTML +=
                '<span class="dirty-air-lap-line" style="left:' +
                ((lapGrid / maxLaps) * 100).toFixed(4) +
                '%;"></span>';
        }

        const scBandsHTML = (sessionData.safetyCarSpans || [])
            .map(function (span) {
                const startPct = (((span.startLap - 1) * DIRTY_AIR_MINISECTORS) / chartUnits) * 100;
                const widthPct = (((span.endLap - span.startLap + 1) * DIRTY_AIR_MINISECTORS) / chartUnits) * 100;
                return (
                    '<span class="dirty-air-sc-band" style="left:' +
                    startPct.toFixed(4) +
                    '%;width:' +
                    widthPct.toFixed(4) +
                    '%;"></span>'
                );
            })
            .join('');
        const scOverlayHTML = scBandsHTML
            ? '<div class="dirty-air-timeline-overlays st-static">' + scBandsHTML + '</div>'
            : '';
        const scMarkerBandsHTML = (sessionData.safetyCarSpans || [])
            .map(function (span) {
                const startPct = (((span.startLap - 1) * DIRTY_AIR_MINISECTORS) / chartUnits) * 100;
                const widthPct = (((span.endLap - span.startLap + 1) * DIRTY_AIR_MINISECTORS) / chartUnits) * 100;
                return (
                    '<span class="dirty-air-sc-band" style="left:' +
                    startPct.toFixed(4) +
                    '%;width:' +
                    widthPct.toFixed(4) +
                    '%;"><em>SC</em></span>'
                );
            })
            .join('');
        const scMarkerRowHTML = scMarkerBandsHTML
            ? '<div class="dirty-air-timeline-row dirty-air-sc-row st-static">' +
              '<div class="dirty-air-driver-tag sticky dirty-air-sc-marker"><span class="dirty-air-driver-code">SC</span></div>' +
              '<div class="dirty-air-timeline-bar dirty-air-sc-marker-bar">' +
              scMarkerBandsHTML +
              '</div>' +
              '</div>'
            : '';

        const timelineRowsHTML = sessionData.rows
            .map(function (row) {
                const segmentsHTML = row.timelineSegments
                    .map(function (segment) {
                        const startPct = (segment.startIndex / chartUnits) * 100;
                        const widthPct = ((segment.endIndex - segment.startIndex) / chartUnits) * 100;
                        return (
                            '<span class="dirty-air-timeline-segment" style="left:' +
                            startPct.toFixed(4) +
                            '%;width:' +
                            widthPct.toFixed(4) +
                            '%;background:#' +
                            esc(segment.color) +
                            ';"></span>'
                        );
                    })
                    .join('');

                return (
                    '<div class="dirty-air-timeline-row">' +
                    '<div class="dirty-air-driver-tag sticky"><span class="dirty-air-driver-dot" style="background:#' +
                    esc(row.teamColor) +
                    ';"></span><span class="dirty-air-driver-code">' +
                    esc(row.acronym) +
                    '</span></div>' +
                    '<div class="dirty-air-timeline-bar">' +
                    lapGridHTML +
                    segmentsHTML +
                    '</div>' +
                    '</div>'
                );
            })
            .join('');

        const axisStep = getDirtyAirAxisStep(maxLaps);
        let axisLabels = '<span class="dirty-air-axis-label start" style="left:0%;">0</span>';
        for (let lap = axisStep; lap <= maxLaps; lap += axisStep) {
            axisLabels +=
                '<span class="dirty-air-axis-label" style="left:' +
                ((lap / maxLaps) * 100).toFixed(4) +
                '%;">' +
                esc(String(lap)) +
                '</span>';
        }
        if (maxLaps % axisStep !== 0) {
            axisLabels +=
                '<span class="dirty-air-axis-label end" style="left:100%;">' + esc(String(maxLaps)) + '</span>';
        }
        return (
            '<section class="dirty-air-section"><div class="dirty-air-section-head"><div><h4 class="dirty-air-section-title">Χρονολόγιο ανά γύρο</h4><p class="dirty-air-section-note">Κάθε γύρος χωρίζεται σε 30 ίσα minisectors. Οι γύροι με Safety Car επισημαίνονται στο γράφημα.</p></div></div><div class="dirty-air-timeline-scroll"><div class="dirty-air-timeline-body" style="--dirty-air-chart-width:' +
            chartWidth +
            'px;"><div class="st-motion dirty-air-timeline-track">' +
            scOverlayHTML +
            scMarkerRowHTML +
            timelineRowsHTML +
            '</div><div class="dirty-air-axis-row"><div class="dirty-air-axis-spacer"></div><div class="dirty-air-axis-track">' +
            axisLabels +
            '</div></div></div></div></section>'
        );
    };

    const activeView = sanitizeView(state.activeView);
    const viewSwitchHTML =
        '<div class="dirty-air-view-switch"><div class="dirty-air-view-tabs" role="tablist" aria-label="Προβολές Dirty Air">' +
        '<button class="dirty-air-view-tab' +
        (activeView === 'summary' ? ' active' : '') +
        '" type="button" data-dirty-air-view="summary" role="tab" aria-selected="' +
        (activeView === 'summary' ? 'true' : 'false') +
        '">% ανά απόσταση</button>' +
        '<button class="dirty-air-view-tab' +
        (activeView === 'timeline' ? ' active' : '') +
        '" type="button" data-dirty-air-view="timeline" role="tab" aria-selected="' +
        (activeView === 'timeline' ? 'true' : 'false') +
        '">Χρονολόγιο ανά γύρο</button>' +
        '</div></div>';

    const html =
        '<div class="dirty-air-card">' +
        '<div class="dirty-air-head"><div class="dirty-air-head-copy"><h3 class="dirty-air-head-title">Ανάλυση εγγύτητας Dirty Air</h3><p class="dirty-air-head-note">Καθαρός αέρας σημαίνει ότι δεν υπάρχει μονοθέσιο μπροστά μέσα σε 4.0s στο ίδιο minisector. Τα backmarkers που ετοιμάζονται να δεχτούν γύρο υπολογίζονται κανονικά ως κίνηση.</p></div><label class="dirty-air-controls"><span class="dirty-air-controls-label">Διαθέσιμοι αγώνες</span><select class="dirty-air-select" data-dirty-air-select aria-label="Επιλογή αγώνα για την ανάλυση Dirty Air">' +
        sessionOptions +
        '</select></label></div>' +
        '<div class="dirty-air-summary"><div><div class="dirty-air-summary-title">' +
        esc(session.meeting_name || getSessionLabel(session)) +
        '</div><div class="dirty-air-summary-sub">' +
        esc(
            formatSessionDateShort(session) +
                ' · ' +
                sessionLabel(session.session_name || 'Αγώνας') +
                ' · ' +
                sessionData.maxLaps +
                ' γύροι'
        ) +
        '</div></div><div class="dirty-air-summary-stats"><div class="dirty-air-summary-stat"><span class="dirty-air-summary-label">Οδηγοί</span><span class="dirty-air-summary-value">' +
        esc(String(sessionData.rows.length)) +
        '</span></div><div class="dirty-air-summary-stat"><span class="dirty-air-summary-label">Minisectors</span><span class="dirty-air-summary-value">' +
        esc(String(DIRTY_AIR_MINISECTORS)) +
        '</span></div><div class="dirty-air-summary-stat"><span class="dirty-air-summary-label">Περίοδοι SC</span><span class="dirty-air-summary-value">' +
        esc(String((sessionData.safetyCarSpans || []).length)) +
        '</span></div></div></div>' +
        '<div class="dirty-air-legend">' +
        legendHTML +
        '</div>' +
        viewSwitchHTML +
        '<div class="dirty-air-view-panel' +
        (activeView === 'summary' ? ' active' : '') +
        '" data-dirty-air-panel="summary"><section class="dirty-air-section"><div class="dirty-air-section-head"><div><h4 class="dirty-air-section-title">Ποσοστό αγώνα ανά απόσταση</h4><p class="dirty-air-section-note">Ποσοστό των έγκυρων minisectors αγώνα που δαπανήθηκαν σε κάθε κατηγορία κίνησης.</p></div></div><div class="st-motion dirty-air-summary-list">' +
        summaryRowsHTML +
        '</div></section></div>' +
        '<div class="dirty-air-view-panel' +
        (activeView === 'timeline' ? ' active' : '') +
        '" data-dirty-air-panel="timeline">' +
        (activeView === 'timeline' ? buildTimeline() : '') +
        '</div>' +
        '<p class="dirty-air-footnote">Πηγή: OpenF1. Η απόσταση από το πλησιέστερο μονοθέσιο μπροστά μετριέται ανά minisector, με το πιο πρόσφατο πέρασμα από το ίδιο κομμάτι της πίστας.</p>' +
        '</div>';

    setTrustedHtml(dirtyAirTable, html, 'dirty air report template');
    pendingTimeline = activeView === 'timeline' ? null : buildTimeline;
    lastRender = { data: sessionData, key: key, node: dirtyAirTable.firstElementChild };
    fireRendered();
}

function showDirtyAirError() {
    if (!dirtyAirTable) return;
    setTrustedHtml(
        dirtyAirTable,
        '<div class="dirty-air-empty-card">' +
            '<svg class="icon" aria-hidden="true"><use href="#fa-exclamation-triangle"/></svg>' +
            '<p>Δεν ήταν δυνατή η φόρτωση του dirty air analysis.</p>' +
            '<p style="font-size:0.82rem;margin:0.35rem 0 0;">Το OpenF1 telemetry endpoint ίσως να μην είναι διαθέσιμο προσωρινά.</p>' +
            '<button class="retry-btn" type="button" data-standings-retry="__retryDirtyAir"><svg class="icon" aria-hidden="true"><use href="#fa-redo"/></svg> Νέα προσπάθεια</button>' +
            '</div>',
        'dirty air error state'
    );
    fireRendered();
}

function loadDirtyAirSessionData(sessionKey) {
    const cacheKey = String(sessionKey);
    const session = (state.sessions || []).filter(function (item) {
        return String(item.session_key) === cacheKey;
    })[0];
    if (!session) return Promise.reject(new Error('Unknown dirty air session'));
    if (shouldReuseDirtyAirSessionCache(state.sessionCache[cacheKey])) {
        return Promise.resolve(state.sessionCache[cacheKey]);
    }

    return fetchJSONWithTimeout('dirty-air/' + encodeURIComponent(cacheKey) + '.json', 12000)
        .then(function (cached) {
            const normalized = normalizeDirtyAirCacheSession(cached);
            if (!shouldReuseDirtyAirSessionCache(normalized)) throw new Error('Dirty air session cache not renderable');
            state.sessionCache[cacheKey] = normalized;
            return normalized;
        })
        .catch(function () {
            return loadDirtyAirSessionFromOpenF1(session, cacheKey);
        });
}

function loadDirtyAirSessionFromOpenF1(session, cacheKey) {
    return Promise.all([
        fetchOpenF1BySessionKeys(OPENF1, 'drivers', [session.session_key]),
        loadDriverRoster(fetchJSON, ROSTER_SNAPSHOT_URL),
    ])
        .then(function (first) {
            return fetchOpenF1BySessionKeys(OPENF1, 'laps', [session.session_key]).then(function (lapsPayload) {
                const driversPayload = supplementDriverRecords(first[0], [session.session_key], first[1], lapsPayload);
                return fetchOpenF1BySessionKeys(OPENF1, 'session_result', [session.session_key]).then(
                    function (resultsPayload) {
                        return fetchOpenF1BySessionKeys(OPENF1, 'race_control', [session.session_key]).then(
                            function (raceControlPayload) {
                                return [driversPayload, lapsPayload, resultsPayload, raceControlPayload];
                            }
                        );
                    }
                );
            });
        })
        .then(function (payload) {
            const driverNumbers = Array.from(
                new Set(
                    (payload[1] || [])
                        .map(function (lap) {
                            return lap && lap.driver_number != null ? String(lap.driver_number) : '';
                        })
                        .filter(Boolean)
                )
            );

            return fetchOpenF1ByDriverNumbers(OPENF1, 'location', session.session_key, driverNumbers).then(
                function (locations) {
                    const built = buildDirtyAirSessionData(
                        session,
                        payload[0],
                        payload[1],
                        payload[2],
                        payload[3],
                        locations,
                        DIRTY_AIR_MINISECTORS
                    );
                    state.sessionCache[cacheKey] = built;
                    return built;
                }
            );
        });
}

function loadAndRenderDirtyAir(useSkeleton) {
    if (!dirtyAirTable) return;
    if (state.loading) {
        state.pendingReload = true;
        return;
    }

    state.loading = true;
    state.pendingReload = false;
    if (useSkeleton) setTrustedHtml(dirtyAirTable, createDirtyAirSkeleton(), 'dirty air skeleton');

    const sessionsPromise = state.sessions.length
        ? Promise.resolve(state.sessions)
        : loadDirtyAirCacheBundle().then(function () {
              if (state.sessions.length) return state.sessions;
              return getCompletedRaceSessions().then(function (sessions) {
                  state.sessions = sessions;
                  return sessions;
              });
          });

    sessionsPromise
        .then(function (sessions) {
            if (!sessions.length) return { session: null, sessionData: null };

            if (
                !state.selectedSessionKey ||
                !sessions.some(function (item) {
                    return String(item.session_key) === String(state.selectedSessionKey);
                })
            ) {
                state.selectedSessionKey = String(sessions[sessions.length - 1].session_key);
            }

            const selectedSession = sessions.filter(function (item) {
                return String(item.session_key) === String(state.selectedSessionKey);
            })[0];

            return loadDirtyAirSessionData(state.selectedSessionKey).then(function (sessionData) {
                return {
                    session: selectedSession,
                    sessionData: sessionData,
                };
            });
        })
        .then(function (payload) {
            renderDirtyAir(payload.sessionData, payload.session);
            state.loaded = true;
        })
        .catch(function (error) {
            console.error('Dirty air error:', error);
            showDirtyAirError();
        })
        .finally(function () {
            state.loading = false;
            if (state.pendingReload) {
                state.pendingReload = false;
                loadAndRenderDirtyAir(true);
            }
        });
}

window.__retryDirtyAir = function () {
    state.loaded = false;
    loadAndRenderDirtyAir(true);
};

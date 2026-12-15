const VALID_STANDINGS_TABS = [
    'drivers',
    'constructors',
    'quali-gaps',
    'lap1-gains',
    'tyre-pace',
    'dirty-air',
    'track-dominance',
    'pit-stops',
    'debrief',
];
// height: fallback for the pasted iframe (the article resizes it to the real content height); measured at 680px.
export const SHARE_TARGETS = {
    'panel-drivers': { tab: 'drivers', title: 'Βαθμολογία οδηγών', height: 1310 },
    'drivers-table': { tab: 'drivers', title: 'Πίνακας βαθμολογίας οδηγών', height: 910 },
    'drivers-chart': { tab: 'drivers', title: 'Γράφημα βαθμών οδηγών', height: 490 },
    'panel-constructors': { tab: 'constructors', title: 'Βαθμολογία κατασκευαστών', height: 1360 },
    'constructors-table': { tab: 'constructors', title: 'Πίνακας βαθμολογίας κατασκευαστών', height: 940 },
    'constructors-chart': { tab: 'constructors', title: 'Γράφημα βαθμών κατασκευαστών', height: 520 },
    'panel-quali-gaps': { tab: 'quali-gaps', title: 'Κενά κατατακτήριων συμπαικτών', height: 1000 },
    'panel-lap1-gains': { tab: 'lap1-gains', title: 'Κέρδη 1ου γύρου', height: 1440 },
    'panel-tyre-pace': { tab: 'tyre-pace', title: 'Ρυθμός ελαστικών', height: 1020 },
    'panel-dirty-air': { tab: 'dirty-air', title: 'Ανάλυση Dirty Air', height: 1320 },
    'panel-track-dominance': { tab: 'track-dominance', title: 'Κυριαρχία πίστας', height: 1730 },
    'panel-pit-stops': { tab: 'pit-stops', title: 'Ταχύτερα pit stop', height: 1330 },
    'panel-debrief': { tab: 'debrief', title: 'Debrief Παρασκευής', height: 1200 },
};

export function sanitizeStandingsTab(value) {
    return VALID_STANDINGS_TABS.indexOf(value) !== -1 ? value : 'drivers';
}

export function sanitizeShareTarget(value) {
    return value && SHARE_TARGETS[value] ? value : '';
}

function sanitizePitStopsView(value) {
    return value === 'season' ? 'season' : 'race';
}

function sanitizePitStopsRound(value) {
    if (value == null) return '';
    const trimmed = String(value).trim();
    return /^\d+$/.test(trimmed) ? trimmed : '';
}

function sanitizeDetailView(value) {
    return value === 'race-detail' ? 'race-detail' : 'overview';
}

function sanitizeSelection(value) {
    return value == null ? '' : String(value);
}

function sanitizeDebriefView(value) {
    const valid = ['single-lap', 'long-run', 'tyre-deg', 'team-ideal', 'corners', 'race-pace'];
    return valid.indexOf(value) !== -1 ? value : 'single-lap';
}

export function readStandingsURLState(search) {
    const params = new URLSearchParams(search);
    const focus = sanitizeShareTarget(params.get('focus'));
    let tab = sanitizeStandingsTab(params.get('tab'));
    if (focus && SHARE_TARGETS[focus]) tab = SHARE_TARGETS[focus].tab;
    return {
        tab: tab,
        focus: focus,
        embed: params.get('embed') === '1',
        pitView: sanitizePitStopsView(params.get('pitView')),
        pitRound: sanitizePitStopsRound(params.get('pitRound')),
        qualiView: sanitizeDetailView(params.get('qualiView')),
        qualiSession: sanitizeSelection(params.get('qualiSession')),
        lap1View: sanitizeDetailView(params.get('lap1View')),
        lap1Session: sanitizeSelection(params.get('lap1Session')),
        tyreSession: sanitizeSelection(params.get('tyreSession')),
        dirtyAirSession: sanitizeSelection(params.get('dirtyAirSession')),
        trackSession: sanitizeSelection(params.get('trackSession')),
        trackTeamA: sanitizeSelection(params.get('trackTeamA')),
        trackTeamB: sanitizeSelection(params.get('trackTeamB')),
        debriefRound: sanitizeSelection(params.get('debriefRound')),
        debriefView: sanitizeDebriefView(params.get('debriefView')),
    };
}

// Read a loaded tab's selection when available. Lazy tabs still use their initial URL values.
export function standingsURL(href, target, embed, { activeTab, modules, pending, pinnedRound, season, round }) {
    const shareTarget = sanitizeShareTarget(target);
    const tabName = sanitizeStandingsTab(shareTarget ? SHARE_TARGETS[shareTarget].tab : activeTab);
    const url = new URL(href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('tab', tabName);
    if (shareTarget) url.searchParams.set('focus', shareTarget);
    if (embed) url.searchParams.set('embed', '1');
    // A copied embed of the standings keeps showing the round it was copied at, not whatever is live later.
    if (pinnedRound) {
        url.searchParams.set('season', pinnedRound.season);
        url.searchParams.set('round', pinnedRound.round);
    } else if (embed && (tabName === 'drivers' || tabName === 'constructors') && round) {
        url.searchParams.set('season', season);
        url.searchParams.set('round', round);
    }
    const mod = modules[tabName];
    const viewFor = fallback => (mod?.getActiveView ? mod.getActiveView() : fallback);
    const roundFor = fallback => (mod?.getSelectedRound ? mod.getSelectedRound() : fallback);
    const sessionFor = fallback => (mod?.getSelectedSession ? mod.getSelectedSession() : fallback);
    if (tabName === 'pit-stops') {
        const view = viewFor(pending.pitView);
        if (view && view !== 'race') url.searchParams.set('pitView', view);
        const round = roundFor(pending.pitRound);
        if (round) url.searchParams.set('pitRound', round);
    }
    if (tabName === 'quali-gaps') {
        const view = viewFor(pending.qualiView);
        if (view && view !== 'overview') url.searchParams.set('qualiView', view);
        const session = sessionFor(pending.qualiSession);
        if (session) url.searchParams.set('qualiSession', session);
    }
    if (tabName === 'lap1-gains') {
        const view = viewFor(pending.lap1View);
        if (view && view !== 'overview') url.searchParams.set('lap1View', view);
        const session = sessionFor(pending.lap1Session);
        if (session) url.searchParams.set('lap1Session', session);
    }
    if (tabName === 'tyre-pace') {
        const session = sessionFor(pending.tyreSession);
        if (session) url.searchParams.set('tyreSession', session);
    }
    if (tabName === 'dirty-air') {
        const session = sessionFor(pending.dirtyAirSession);
        if (session) url.searchParams.set('dirtyAirSession', session);
    }
    if (tabName === 'track-dominance') {
        const session = sessionFor(pending.trackSession);
        const driverKeys = mod?.getSelectedDriverKeys?.() ?? {
            leftDriverKey: pending.trackTeamA,
            rightDriverKey: pending.trackTeamB,
        };
        if (session) url.searchParams.set('trackSession', session);
        if (driverKeys.leftDriverKey) url.searchParams.set('trackTeamA', driverKeys.leftDriverKey);
        if (driverKeys.rightDriverKey) url.searchParams.set('trackTeamB', driverKeys.rightDriverKey);
    }
    if (tabName === 'debrief') {
        const round = roundFor(pending.debriefRound);
        const view = viewFor(pending.debriefView);
        if (round) url.searchParams.set('debriefRound', round);
        if (view && view !== 'single-lap') url.searchParams.set('debriefView', view);
    }
    return url.toString();
}

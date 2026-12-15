// Initial loads let each tab choose its default session. History navigation must
// also clear a previous selection when the new URL omits it.
export function applyTabSelection(tab, mod, state, { initial = false } = {}) {
    switch (tab) {
        case 'pit-stops':
            mod.setActiveView(state.pitView);
            if (state.pitRound) mod.setSelectedRound(state.pitRound);
            break;
        case 'quali-gaps':
            mod.setActiveView(state.qualiView);
            if (!initial || state.qualiSession) mod.setSelectedSession(state.qualiSession);
            break;
        case 'lap1-gains':
            mod.setActiveView(state.lap1View);
            if (!initial || state.lap1Session) mod.setSelectedSession(state.lap1Session);
            break;
        case 'tyre-pace':
            if (!initial || state.tyreSession) mod.setSelectedSession(state.tyreSession);
            break;
        case 'dirty-air':
            if (!initial || state.dirtyAirSession) mod.setSelectedSession(state.dirtyAirSession);
            break;
        case 'track-dominance':
            mod.setSelection({
                sessionKey: state.trackSession,
                leftDriverKey: state.trackTeamA,
                rightDriverKey: state.trackTeamB,
            });
            break;
        case 'debrief':
            if (!initial || state.debriefRound) mod.setSelectedRound(state.debriefRound);
            mod.setActiveView(state.debriefView);
            break;
    }
}

export function initTab(tab, mod, state, onRendered, onChange) {
    const onViewChange = onChange;
    const onSessionChange = onChange;
    const onRoundChange = onChange;
    switch (tab) {
        case 'pit-stops':
            mod.initPitStops({ onRendered, onViewChange, onRoundChange });
            break;
        case 'quali-gaps':
            mod.initQualiGaps({ onRendered, onViewChange, onSessionChange });
            break;
        case 'lap1-gains':
            mod.initLap1Gains({ onRendered, onViewChange, onSessionChange });
            break;
        case 'tyre-pace':
            mod.initTyrePace({ onRendered, onSessionChange });
            break;
        case 'dirty-air':
            mod.initDirtyAir({ onRendered, onSessionChange });
            break;
        case 'track-dominance':
            mod.initTrackDominance({ onRendered, onSelectionChange: onChange });
            break;
        case 'debrief':
            mod.initDebrief({ onRendered, onRoundChange, onViewChange });
            break;
    }
    applyTabSelection(tab, mod, state, { initial: true });
}

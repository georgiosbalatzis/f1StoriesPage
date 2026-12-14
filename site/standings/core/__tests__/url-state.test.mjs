import assert from 'node:assert/strict';
import test from 'node:test';
import { readStandingsURLState, standingsURL } from '../url-state.js';

const href = 'https://f1-stories.gr/standings/?ignored=1#old';

test('a focused panel owns the link even before the tab has loaded', () => {
    const pending = readStandingsURLState('?tab=drivers&focus=panel-track-dominance&trackSession=123&trackTeamA=44&trackTeamB=16&pitRound=4');
    assert.equal(pending.tab, 'track-dominance');
    const state = { activeTab: 'drivers', pending, modules: {} };
    const link = () => new URL(standingsURL(href, pending.focus, false, state));
    assert.equal(link().hash, '');
    assert.deepEqual(Object.fromEntries(link().searchParams), {
        tab: 'track-dominance', focus: pending.focus, trackSession: '123', trackTeamA: '44', trackTeamB: '16'
    });

    state.modules[pending.tab] = {
        getSelectedSession: () => '456',
        getSelectedDriverKeys: () => ({ leftDriverKey: '81', rightDriverKey: '' })
    };
    assert.deepEqual(Object.fromEntries(link().searchParams), {
        tab: 'track-dominance', focus: pending.focus, trackSession: '456', trackTeamA: '81'
    });
});

test('a cleared selection overrides the initial round and default views stay out of links', () => {
    const pending = readStandingsURLState('?pitView=season&pitRound=6');
    const state = { activeTab: 'pit-stops', pending, modules: {} };
    assert.equal(standingsURL(href, '', false, state), 'https://f1-stories.gr/standings/?tab=pit-stops&pitView=season&pitRound=6');
    state.modules['pit-stops'] = { getActiveView: () => 'race', getSelectedRound: () => '' };
    assert.equal(standingsURL(href, '', false, state), 'https://f1-stories.gr/standings/?tab=pit-stops');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDirtyAirSummary, buildDirtyAirTimelineSegments } from '../dirty-air-model.js';

test('dirty air segments join across a lap boundary but never across missing samples', () => {
    const row = {
        laps: [
            { lapNumber: 1, cells: [{ minisector: 3, categoryKey: 'drs' }] },
            {
                lapNumber: 2,
                cells: [
                    { minisector: 0, categoryKey: 'drs' },
                    { minisector: 1 },
                    { minisector: 2, categoryKey: 'drs' },
                    { minisector: 3, categoryKey: 'clean' },
                ],
            },
        ],
    };
    const segments = buildDirtyAirTimelineSegments(row, 4);
    assert.deepEqual(
        segments.map(s => [s.key, s.startIndex, s.endIndex]),
        [
            ['drs', 3, 5],
            ['drs', 6, 7],
            ['clean', 7, 8],
        ]
    );
    const summary = buildDirtyAirSummary(row);
    assert.equal(summary.totalCells, 4);
    assert.deepEqual(
        summary.segments.map(s => [s.key, s.percentage]),
        [
            ['drs', 75],
            ['clean', 25],
        ]
    );
});

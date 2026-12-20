import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_RECORD_KIND,
  isSessionEntryDoc,
  isLiveOpeningRecord,
  detectAndMergeCumulativeSessions,
  buildLegacySessionFromLiveRows,
} from '../src/utils/openingBalanceSessionsHelpers.js';

test('Option A cumulative merge treats zero as null and picks non-zero cleanly', () => {
  const s1 = {
    id: 'OBSES-1',
    sessionNumber: 1,
    sessionLabel: 'Session #1',
    mergeMode: 'cumulative',
    status: 'posted_locked',
    rows: [
      { id: 'r1', entityId: 'SAFE-A', safeNameEn: 'Main Safe', openingBalance: 50000 },
      { id: 'r2', entityId: 'SAFE-B', safeNameEn: 'Petty Safe', openingBalance: 0 },
    ],
  };
  const s2 = {
    id: 'OBSES-2',
    sessionNumber: 2,
    sessionLabel: 'Session #2',
    mergeMode: 'cumulative',
    status: 'ready_for_review',
    rows: [
      { id: 'r1', entityId: 'SAFE-A', safeNameEn: 'Main Safe', openingBalance: 0 },
      { id: 'r2', entityId: 'SAFE-B', safeNameEn: 'Petty Safe', openingBalance: 25000 },
    ],
  };

  const res = detectAndMergeCumulativeSessions('safes', [s1, s2], false);
  assert.equal(res.ok, true);
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.mergedRows.length, 2);
  assert.equal(res.mergedRows.find((r) => r.entityId === 'SAFE-A').openingBalance, 50000);
  assert.equal(res.mergedRows.find((r) => r.entityId === 'SAFE-B').openingBalance, 25000);
});

test('Option A cumulative merge detects conflict when two sessions have non-zero values for same item', () => {
  const s1 = {
    id: 'OBSES-1',
    sessionNumber: 1,
    sessionLabel: 'Session #1',
    status: 'posted_locked',
    rows: [{ id: 'r1', entityId: 'SAFE-A', safeNameEn: 'Main Safe', openingBalance: 50000 }],
  };
  const s2 = {
    id: 'OBSES-2',
    sessionNumber: 2,
    sessionLabel: 'Session #2',
    status: 'ready_for_review',
    rows: [{ id: 'r1', entityId: 'SAFE-A', safeNameEn: 'Main Safe', openingBalance: 45000 }],
  };

  const res = detectAndMergeCumulativeSessions('safes', [s1, s2], false);
  assert.equal(res.ok, false);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].key, 'SAFE-A');
  assert.equal(res.conflicts[0].entries.length, 2);
});

test('Filter helpers cleanly separate session_entry, tab_attachment, and live records', () => {
  assert.equal(isSessionEntryDoc({ recordKind: SESSION_RECORD_KIND }), true);
  assert.equal(isLiveOpeningRecord({ recordKind: SESSION_RECORD_KIND }), false);
  assert.equal(isLiveOpeningRecord({ recordKind: 'tab_attachment' }), false);
  assert.equal(isLiveOpeningRecord({ id: 'OBREC-1', openingBalance: 100 }), true);
});

test('Legacy existing live rows auto-wrap into Session #1 (Legacy)', () => {
  const legacy = buildLegacySessionFromLiveRows(
    'safes',
    [
      { id: 'r1', entityId: 'SAFE-A', openingBalance: 1000 },
      { id: 'att', recordKind: 'tab_attachment' },
    ],
    { status: 'in_progress', lastActiveUserName: 'Sherif' }
  );
  assert.ok(legacy);
  assert.equal(legacy.sessionNumber, 1);
  assert.equal(legacy.isLegacySynthetic, true);
  assert.equal(legacy.summary.completedItems, 1);
  assert.equal(legacy.summary.totalItems, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  isBranchActive,
  filterSelectableBranches,
  resolveClientWorkflowFlags,
  formatShortSlotTime,
  shiftIsoDate,
  resolveOnlineBookingChipState,
  resolveDeliverySlotChipState,
} from '../src/utils/clientWorkflowHelpers.js';

const READ_SRC = (relPath) => fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');

test('isBranchActive treats missing/true as active and false as inactive', () => {
  assert.equal(isBranchActive({ id: 'b1' }), true);
  assert.equal(isBranchActive({ id: 'b1', isActive: true }), true);
  assert.equal(isBranchActive({ id: 'b1', isActive: false }), false);
});

test('filterSelectableBranches hides inactive branches on new orders and preserves current inactive branch on edit', () => {
  const branches = [
    { id: 'br_main', name: 'HQ', isMain: true, isActive: true },
    { id: 'br_1', name: 'Nasr City', isActive: true },
    { id: 'br_2', name: 'Maadi', isActive: false },
    { id: 'br_3', name: 'Alex', isActive: true },
  ];

  const onCreate = filterSelectableBranches(branches, {
    isAdminModal: false,
    currentBranchId: '',
    includeCurrentInactive: false,
  });
  assert.deepEqual(
    onCreate.map((b) => b.id),
    ['br_1', 'br_3']
  );

  const onEditInactive = filterSelectableBranches(branches, {
    isAdminModal: false,
    currentBranchId: 'br_2',
    includeCurrentInactive: true,
  });
  assert.equal(onEditInactive[0].id, 'br_2');
  assert.equal(onEditInactive[0].isInactiveCurrent, true);
  assert.deepEqual(
    onEditInactive.map((b) => b.id),
    ['br_2', 'br_1', 'br_3']
  );

  const adminCreate = filterSelectableBranches(branches, {
    isAdminModal: true,
    currentBranchId: '',
    includeCurrentInactive: false,
  });
  assert.deepEqual(
    adminCreate.map((b) => b.id),
    ['br_main', 'br_1', 'br_3']
  );
});

test('resolveClientWorkflowFlags extracts client-level workflow settings cleanly', () => {
  const flags = resolveClientWorkflowFlags({
    requiresOnlineBookingWindow: true,
    requiresDeliveryAppointment: true,
    bookingPortalUrl: ' https://portal.example.com ',
  });
  assert.deepEqual(flags, {
    requiresOnlineBookingWindow: true,
    requiresDeliveryAppointment: true,
    bookingPortalUrl: 'https://portal.example.com',
  });
});

test('formatShortSlotTime formats 24h HH:mm into concise 12h AM/PM in EN and AR', () => {
  assert.equal(formatShortSlotTime('14:30', false), '2:30 PM');
  assert.equal(formatShortSlotTime('14:30', true), '2:30 م');
  assert.equal(formatShortSlotTime('00:15', false), '12:15 AM');
  assert.equal(formatShortSlotTime('09:05', false), '9:05 AM');
});

test('shiftIsoDate shifts ISO dates reliably across day/month boundaries', () => {
  assert.equal(shiftIsoDate('2026-12-20', -1), '2026-12-19');
  assert.equal(shiftIsoDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftIsoDate('2026-12-31', 1), '2027-01-01');
});

test('resolveOnlineBookingChipState shows not yet or Booking # #### consistently', () => {
  assert.equal(resolveOnlineBookingChipState({}, { requiresOnlineBookingWindow: false }, false), null);

  const unbookedEn = resolveOnlineBookingChipState({}, { requiresOnlineBookingWindow: true }, false);
  assert.equal(unbookedEn.isBooked, false);
  assert.equal(unbookedEn.label, 'not yet');

  const bookedEn = resolveOnlineBookingChipState(
    { onlineBookingStatus: 'booked', onlineBookingRef: '4829' },
    { requiresOnlineBookingWindow: true },
    false
  );
  assert.equal(bookedEn.isBooked, true);
  assert.equal(bookedEn.label, 'Booking # 4829');

  const bookedAr = resolveOnlineBookingChipState(
    { onlineBookingStatus: 'booked', onlineBookingRef: '4829' },
    { requiresOnlineBookingWindow: true },
    true
  );
  assert.equal(bookedAr.isBooked, true);
  assert.equal(bookedAr.label, 'حجز # 4829');
});

test('resolveDeliverySlotChipState handles pending requested slots and confirmed short-time slots', () => {
  assert.equal(resolveDeliverySlotChipState({}, { requiresDeliveryAppointment: false }, false), null);

  const awaiting = resolveDeliverySlotChipState({}, { requiresDeliveryAppointment: true }, false);
  assert.equal(awaiting.status, 'pending');
  assert.equal(awaiting.label, 'Awaiting Slot');

  const requested = resolveDeliverySlotChipState(
    { requestedDeliveryDate: '2026-12-20', requestedDeliveryTime: '10:30' },
    { requiresDeliveryAppointment: true },
    false
  );
  assert.equal(requested.status, 'pending');
  assert.equal(requested.label, 'Req: 12-20 10:30 AM');

  const confirmed = resolveDeliverySlotChipState(
    {
      confirmationStatus: 'confirmed',
      confirmedDeliveryDate: '2026-12-22',
      confirmedDeliveryTime: '14:30',
    },
    { requiresDeliveryAppointment: true },
    false
  );
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.confirmedDate, '2026-12-22');
  assert.equal(confirmed.label, '2:30 PM');
});

test('UI components wire branch inactive state, client workflow defaults, and chips across Sales Orders & Loading Plan', () => {
  const clientMasterSrc = READ_SRC('../src/components/ClientMaster.jsx');
  const editorSrc = READ_SRC('../src/components/salesOrders/SalesOrderEditorModal.jsx');
  const chipsSrc = READ_SRC('../src/components/salesOrders/OrderWorkflowChips.jsx');
  const ordersMasterSrc = READ_SRC('../src/components/SalesOrdersMaster.jsx');
  const loadingPlanSrc = READ_SRC('../src/components/SalesLoadingPlanMaster.jsx');

  assert.match(clientMasterSrc, /requiresOnlineBookingWindow/);
  assert.match(clientMasterSrc, /requiresDeliveryAppointment/);
  assert.match(clientMasterSrc, /isActive === false/);

  assert.match(editorSrc, /filterSelectableBranches/);
  assert.match(editorSrc, /includeCurrentInactive:\s*Boolean\(editingOrder\)/);
  assert.match(editorSrc, /!isBranchActive\(b\)/);
  assert.match(editorSrc, /wf\.requiresDeliveryAppointment \? 'not_confirmed' : 'confirmed'/);
  assert.match(editorSrc, /confirmedDeliveryDate/);
  assert.match(editorSrc, /onlineBookingRef/);

  assert.match(chipsSrc, /<CalendarCheck/);
  assert.match(chipsSrc, /<Globe/);

  assert.match(ordersMasterSrc, /<OrderWorkflowChips/);
  assert.match(ordersMasterSrc, /!isBranchActive\(targetBranch\)/);
  assert.match(ordersMasterSrc, /updates\.confirmationStatus = 'confirmed'/);
  assert.match(ordersMasterSrc, /updates\.invoiceDate = cleanConfirmedDate/);
  assert.match(ordersMasterSrc, /updates\.onlineBookingRef = cleanRef/);

  assert.match(loadingPlanSrc, /<OrderWorkflowChips/);
});

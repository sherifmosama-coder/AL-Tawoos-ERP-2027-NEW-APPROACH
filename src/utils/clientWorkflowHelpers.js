/**
 * Shared client branch active-state and order booking/appointment workflow helpers
 * consumed by ClientMaster, SalesOrderEditorModal, SalesOrdersMaster, and SalesLoadingPlanMaster.
 */

export function isBranchActive(branch) {
  return branch?.isActive !== false;
}

/**
 * Returns delivery/client branches selectable for a sales or admin order.
 * - Inactive branches are always hidden when creating a new order.
 * - When editing an existing order (`includeCurrentInactive: true`), an already-assigned
 *   inactive branch stays visible and tagged with `isInactiveCurrent: true`.
 */
export function filterSelectableBranches(
  branches = [],
  { isAdminModal = false, currentBranchId = '', includeCurrentInactive = false } = {}
) {
  if (!Array.isArray(branches) || branches.length === 0) return [];

  let basePool;
  if (isAdminModal) {
    basePool = branches;
  } else {
    const deliv = branches.filter((b) => !b.isMain && b.id !== 'br_main');
    basePool = deliv.length > 0 ? deliv : branches;
  }

  const activePool = basePool.filter((b) => isBranchActive(b));

  if (includeCurrentInactive && currentBranchId) {
    const hasCurrentInActive = activePool.some((b) => (b.id || 'br_main') === currentBranchId);
    if (!hasCurrentInActive) {
      const currentRaw = branches.find((b) => (b.id || 'br_main') === currentBranchId);
      if (currentRaw) {
        return [{ ...currentRaw, isInactiveCurrent: true }, ...activePool];
      }
    }
  }

  return activePool;
}

export function resolveClientWorkflowFlags(client = null) {
  return {
    requiresOnlineBookingWindow: Boolean(client?.requiresOnlineBookingWindow),
    requiresDeliveryAppointment: Boolean(client?.requiresDeliveryAppointment),
    bookingPortalUrl: String(client?.bookingPortalUrl || '').trim(),
  };
}

/**
 * Formats HH:mm (24h HTML time input) into concise short 12h time (e.g. "2:30 PM" / "2:30 م").
 */
export function formatShortSlotTime(timeStr = '', isAr = true) {
  const clean = String(timeStr || '').trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return clean;
  const h24 = Number(match[1]);
  const mins = match[2];
  if (Number.isNaN(h24) || h24 < 0 || h24 > 23) return clean;
  const isPm = h24 >= 12;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const period = isAr ? (isPm ? 'م' : 'ص') : isPm ? 'PM' : 'AM';
  return `${h12}:${mins} ${period}`;
}

/**
 * Shifts an ISO date string (YYYY-MM-DD) by `deltaDays` cleanly using UTC calendar math.
 */
export function shiftIsoDate(isoDate = '', deltaDays = 0) {
  const clean = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(deltaDays || 0)));
  return dt.toISOString().slice(0, 10);
}

/**
 * Resolves Online Booking chip state for an order + its client master config.
 * Returns null if neither the client nor the order uses online turn booking.
 */
export function resolveOnlineBookingChipState(order = {}, client = null, isAr = true) {
  const clientReq = Boolean(client?.requiresOnlineBookingWindow);
  const orderStatus = String(order?.onlineBookingStatus || '').trim();
  const bookingRef = String(order?.onlineBookingRef || '').trim();
  if (!clientReq && !orderStatus && !bookingRef) return null;

  const isBooked = orderStatus === 'booked' && bookingRef.length > 0;
  return {
    isBooked,
    bookingRef,
    label: isBooked
      ? isAr
        ? `حجز # ${bookingRef}`
        : `Booking # ${bookingRef}`
      : isAr
        ? 'لم يتم الحجز'
        : 'not yet',
  };
}

/**
 * Resolves Confirmed / Requested Delivery Slot chip state for an order + its client master config.
 */
export function resolveDeliverySlotChipState(order = {}, client = null, isAr = true) {
  const clientReq = Boolean(client?.requiresDeliveryAppointment);
  const confirmedDate = String(order?.confirmedDeliveryDate || '').trim();
  const confirmedTime = String(order?.confirmedDeliveryTime || '').trim();
  const requestedDate = String(order?.requestedDeliveryDate || '').trim();
  const requestedTime = String(order?.requestedDeliveryTime || '').trim();

  if (!clientReq && !confirmedDate && !confirmedTime && !requestedDate && !requestedTime) {
    return null;
  }

  const isConfirmed = Boolean(confirmedDate || (order?.confirmationStatus === 'confirmed' && confirmedTime));
  if (isConfirmed) {
    const shortTime = confirmedTime ? formatShortSlotTime(confirmedTime, isAr) : '';
    return {
      status: 'confirmed',
      confirmedDate: confirmedDate || order?.invoiceDate || '',
      confirmedTime,
      shortTime,
      label: shortTime || (isAr ? 'موعد مؤكد' : 'Confirmed Slot'),
    };
  }

  const reqShortTime = requestedTime ? formatShortSlotTime(requestedTime, isAr) : '';
  return {
    status: 'pending',
    requestedDate,
    requestedTime,
    label: reqShortTime
      ? isAr
        ? `مطلوب: ${requestedDate ? requestedDate.slice(5) + ' ' : ''}${reqShortTime}`
        : `Req: ${requestedDate ? requestedDate.slice(5) + ' ' : ''}${reqShortTime}`
      : requestedDate
        ? isAr
          ? `مطلوب: ${requestedDate.slice(5)}`
          : `Req: ${requestedDate.slice(5)}`
        : isAr
          ? 'بانتظار تأكيد الموعد'
          : 'Awaiting Slot',
  };
}

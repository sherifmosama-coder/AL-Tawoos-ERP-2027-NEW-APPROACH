/**
 * Shared Pure Helpers for Synchronizing Dues Tracking Across All App Channels
 * (Cash Safes, Corporate Banks, Cheques Printing/Registry, Dues Batches, and Client Advances)
 *
 * Designed as pure deterministic functions so both UI components and Node unit tests
 * share a single source of truth for classifying & aggregating receipts/payments.
 */

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const CANCELLED_STATUSES = new Set(['reversed', 'cancelled', 'rejected']);
const DRAFT_CASH_STATUSES = new Set(['draft']);
const FINALIZED_CASH_STATUSES = new Set(['posted', 'draft_pending_banknotes']);
const PENDING_BANK_STATUSES = new Set(['not_yet', 'expected', 'pending', 'pending_execution']);

/**
 * Resolves the remaining unallocated amount on any Cash or Bank transaction doc.
 * Respects `unallocatedAmount` when explicitly persisted on the document,
 * otherwise falls back to `max(0, grossAmount - allocatedAmount)`.
 */
export function resolveTxUnallocatedAmount(doc, grossAmount) {
  const gross = round2(Math.max(0, Number(grossAmount) || 0));
  if (!doc || gross <= 0) return 0;
  if (doc.unallocatedAmount !== undefined && doc.unallocatedAmount !== null) {
    return round2(Math.max(0, Math.min(gross, Number(doc.unallocatedAmount) || 0)));
  }
  const alloc = round2(Math.max(0, Number(doc.allocatedAmount) || 0));
  return round2(Math.max(0, gross - alloc));
}

export function isSupplierBankPayment(tx, knownSupplierIds = null) {
  if (!tx || tx.isDeleted || tx.parentTxId || CANCELLED_STATUSES.has(String(tx.status || '').toLowerCase())) {
    return false;
  }
  const credit = Number(tx.credit) || 0;
  if (credit <= 0) return false;
  if (tx.partnerType === 'supplier') return true;
  if (tx.duesBatchId) return true;
  const pid = String(tx.partnerId || '').trim();
  const code = String(tx.counterAccountCode || '').trim();
  if (pid && knownSupplierIds && knownSupplierIds.has(pid)) return true;
  if (pid.startsWith('SUP-') && tx.partnerType !== 'client') return true;
  if (code.startsWith('2020101') || code.startsWith('2020102') || code === '1020407') return true;
  return false;
}

export function isSupplierCashPayment(v, knownSupplierIds = null) {
  const st = String(v?.status || '').toLowerCase();
  if (!v || CANCELLED_STATUSES.has(st) || DRAFT_CASH_STATUSES.has(st)) {
    return false;
  }
  if (v.direction !== 'out') return false;
  // Exclude internal safe-to-bank deposit mirror vouchers
  if (v.linkedBankTxId && String(v.subAccountId || '').startsWith('BANK-')) return false;
  const subId = String(v.supplierAllocation?.supplierId || v.subAccountId || '').trim();
  const code = String(v.mainAccount || '').trim();
  if (v.supplierAllocation?.supplierId || v.duesBatchId) return true;
  if (subId && knownSupplierIds && knownSupplierIds.has(subId)) return true;
  if (subId.startsWith('SUP-')) return true;
  if (code === '2020101' || code === '2020102' || code === '1020407') return true;
  return false;
}

export function isAdvanceGlPayment(doc, kind = 'supplier') {
  if (!doc) return false;
  const code = String(doc.counterAccountCode || doc.mainAccount || '').trim();
  if (kind === 'supplier') return code === '1020407';
  return code === '2020205' || doc.clientAllocation?.mode === 'advance';
}

export function isClientBankReceipt(tx, knownClientIds = null) {
  if (!tx || tx.isDeleted || tx.parentTxId || CANCELLED_STATUSES.has(String(tx.status || '').toLowerCase())) {
    return false;
  }
  const debit = Number(tx.debit) || 0;
  if (debit <= 0) return false;
  if (tx.partnerType === 'client' || tx.clientAllocation?.clientId) return true;
  const pid = String(tx.partnerId || '').trim();
  const code = String(tx.counterAccountCode || '').trim();
  if (pid && knownClientIds && knownClientIds.has(pid)) return true;
  if (code.startsWith('10203') || code === '2020205') return true;
  return false;
}

export function isClientCashReceipt(v, knownClientIds = null) {
  const st = String(v?.status || '').toLowerCase();
  if (!v || CANCELLED_STATUSES.has(st) || DRAFT_CASH_STATUSES.has(st)) {
    return false;
  }
  if (v.direction !== 'in') return false;
  // Exclude internal bank-to-safe withdrawal mirror vouchers
  if (v.linkedBankTxId && String(v.subAccountId || '').startsWith('BANK-')) return false;
  const subId = String(v.clientAllocation?.clientId || v.subAccountId || '').trim();
  const code = String(v.mainAccount || '').trim();
  if (v.type === 'collection') return true;
  if (v.clientAllocation?.clientId) return true;
  if (subId && knownClientIds && knownClientIds.has(subId)) return true;
  if (code === '1020301' || code === '2020205' || code.startsWith('10203')) return true;
  return false;
}

/**
 * Computes per-supplier payment pools & aggregate KPIs across Banks Ledger, Cheques, and Cash Safes.
 */
export function computeSupplierPaymentPools({
  bankTransactions = [],
  cashTransactions = [],
  suppliers = [],
}) {
  const knownSupplierIds = new Set((suppliers || []).map((s) => String(s?.id || '')).filter(Boolean));
  const bySupplier = {};

  const ensure = (supplierId) => {
    const key = String(supplierId || '').trim() || '__unassigned__';
    if (!bySupplier[key]) {
      bySupplier[key] = {
        supplierId: key,
        clearedBankUnalloc: 0,
        postedCashUnalloc: 0,
        totalReadyToAllocate: 0,
        awaitingClearingBank: 0,
        pendingApprovalCash: 0,
        directPendingBank: 0,
        directPendingCash: 0,
        totalPending: 0,
        unallocatedSources: [],
        pendingSources: [],
      };
    }
    return bySupplier[key];
  };

  (bankTransactions || []).forEach((tx) => {
    if (!isSupplierBankPayment(tx, knownSupplierIds)) return;
    const sid = String(tx.partnerId || '').trim() || '__unassigned__';
    const entry = ensure(sid);
    const gross = round2(Number(tx.credit) || 0);
    const st = String(tx.status || '').toLowerCase();

    if (st === 'done') {
      const avail = resolveTxUnallocatedAmount(tx, gross);
      if (avail > 0.01) {
        entry.clearedBankUnalloc = round2(entry.clearedBankUnalloc + avail);
        entry.unallocatedSources.push({
          sourceType: 'bank_tx',
          sourceId: tx.id,
          supplierId: sid,
          grossAmount: gross,
          allocatedAmount: round2(Number(tx.allocatedAmount) || 0),
          availableAmount: avail,
          date: tx.valueDate || tx.postingDate || '',
          ref: tx.chequeSerial || tx.refNumber || tx.id,
          accountLabel: tx.bankAccountNameAr || tx.bankAccountNameEn || tx.bankAccountId || 'Bank',
          tranxType: tx.tranxType || 'transfer_out',
          glCode: String(tx.counterAccountCode || '').trim(),
          isInAdvanceGl: isAdvanceGlPayment(tx, 'supplier'),
          description: tx.description || '',
          isTaxOfficial: tx.isTaxOfficial !== false,
        });
      }
    } else if (PENDING_BANK_STATUSES.has(st)) {
      entry.awaitingClearingBank = round2(entry.awaitingClearingBank + gross);
      if (!tx.duesBatchId) {
        entry.directPendingBank = round2(entry.directPendingBank + gross);
      }
      entry.pendingSources.push({
        sourceType: 'bank_tx',
        sourceId: tx.id,
        supplierId: sid,
        grossAmount: gross,
        status: st,
        date: tx.chequeDueDate || tx.expectedValueDate || tx.postingDate || '',
        ref: tx.chequeSerial || tx.refNumber || tx.id,
        accountLabel: tx.bankAccountNameAr || tx.bankAccountNameEn || tx.bankAccountId || 'Bank',
        duesBatchId: tx.duesBatchId || '',
      });
    }
  });

  (cashTransactions || []).forEach((v) => {
    if (!isSupplierCashPayment(v, knownSupplierIds)) return;
    const sid = String(v.supplierAllocation?.supplierId || v.subAccountId || '').trim() || '__unassigned__';
    const entry = ensure(sid);
    const gross = round2(Number(v.amountInEGP ?? v.amount) || 0);
    const st = String(v.status || '').toLowerCase();

    if (FINALIZED_CASH_STATUSES.has(st)) {
      const avail = resolveTxUnallocatedAmount(v, gross);
      if (avail > 0.01) {
        entry.postedCashUnalloc = round2(entry.postedCashUnalloc + avail);
        entry.unallocatedSources.push({
          sourceType: 'cash_tx',
          sourceId: v.id,
          supplierId: sid,
          grossAmount: gross,
          allocatedAmount: round2(Number(v.allocatedAmount) || 0),
          availableAmount: avail,
          date: v.date || String(v.createdAt || '').slice(0, 10),
          ref: v.referenceNumber || v.id,
          accountLabel: v.safeNameAr || v.safeId || 'Cash Safe',
          tranxType: v.type || 'disbursement',
          glCode: String(v.mainAccount || '').trim(),
          isInAdvanceGl: isAdvanceGlPayment(v, 'supplier'),
          description: v.description || '',
          isTaxOfficial: v.isTaxOfficial !== false,
        });
      }
    } else if (st === 'pending_approval') {
      entry.pendingApprovalCash = round2(entry.pendingApprovalCash + gross);
      if (!v.duesBatchId) {
        entry.directPendingCash = round2(entry.directPendingCash + gross);
      }
      entry.pendingSources.push({
        sourceType: 'cash_tx',
        sourceId: v.id,
        supplierId: sid,
        grossAmount: gross,
        status: st,
        date: v.date || String(v.createdAt || '').slice(0, 10),
        ref: v.referenceNumber || v.id,
        accountLabel: v.safeNameAr || v.safeId || 'Cash Safe',
        duesBatchId: v.duesBatchId || '',
      });
    }
  });

  let totalReadyUnallocated = 0;
  let totalPendingBank = 0;
  let totalPendingCash = 0;
  let totalDirectPending = 0;

  Object.values(bySupplier).forEach((entry) => {
    entry.totalReadyToAllocate = round2(entry.clearedBankUnalloc + entry.postedCashUnalloc);
    entry.totalPending = round2(entry.awaitingClearingBank + entry.pendingApprovalCash);
    if (entry.supplierId !== '__unassigned__') {
      totalReadyUnallocated = round2(totalReadyUnallocated + entry.totalReadyToAllocate);
      totalPendingBank = round2(totalPendingBank + entry.awaitingClearingBank);
      totalPendingCash = round2(totalPendingCash + entry.pendingApprovalCash);
      totalDirectPending = round2(totalDirectPending + entry.directPendingBank + entry.directPendingCash);
    }
  });

  return {
    bySupplier,
    totals: {
      totalReadyUnallocated,
      totalPendingBank,
      totalPendingCash,
      totalDirectPending,
      totalPendingAll: round2(totalPendingBank + totalPendingCash),
      unassignedReady: round2(bySupplier.__unassigned__?.totalReadyToAllocate || 0),
    },
  };
}

/**
 * Computes unified chronological supplier payments log combining Banks, Cheques, and Cash Safes.
 */
export function buildSupplierPaymentsFeed({
  bankTransactions = [],
  cashTransactions = [],
  suppliers = [],
}) {
  const supMap = new Map((suppliers || []).map((s) => [String(s.id), s]));
  const knownSupplierIds = new Set(supMap.keys());
  const rows = [];

  (bankTransactions || []).forEach((tx) => {
    if (!isSupplierBankPayment(tx, knownSupplierIds)) return;
    const sid = String(tx.partnerId || '').trim();
    const sup = supMap.get(sid);
    const gross = round2(Number(tx.credit) || 0);
    const status = String(tx.status || 'not_yet').toLowerCase();
    const unalloc = status === 'done' ? resolveTxUnallocatedAmount(tx, gross) : gross;
    const allocated = status === 'done' ? round2(Math.max(0, gross - unalloc)) : 0;
    const allocationState =
      status === 'draft'
        ? 'draft'
        : status !== 'done'
          ? 'awaiting_execution'
          : tx.duesBatchId || tx.duesSettled || unalloc <= 0.01
            ? 'allocated'
            : allocated > 0.01
              ? 'partial'
              : 'unallocated';

    rows.push({
      uid: `bank-${tx.id}`,
      sourceType: 'bank_tx',
      sourceId: tx.id,
      channel: tx.tranxType === 'cheque_out' ? 'bank_cheque' : 'bank_transfer',
      supplierId: sid,
      supplierName: tx.partnerName || sup?.name || sid || '',
      date: tx.valueDate || tx.chequeDueDate || tx.expectedValueDate || tx.postingDate || '',
      postingDate: tx.postingDate || '',
      accountLabel: tx.bankAccountNameAr || tx.bankAccountNameEn || tx.bankAccountId || '',
      ref: tx.chequeSerial || tx.refNumber || tx.id,
      grossAmount: gross,
      allocatedAmount: allocated,
      unallocatedAmount: status === 'done' ? unalloc : 0,
      executionStatus: status,
      allocationState,
      duesBatchId: tx.duesBatchId || '',
      glCode: tx.counterAccountCode || '',
      isInAdvanceGl: isAdvanceGlPayment(tx, 'supplier'),
      description: tx.description || '',
      isTaxOfficial: tx.isTaxOfficial !== false,
      rawDoc: tx,
    });
  });

  (cashTransactions || []).forEach((v) => {
    if (!isSupplierCashPayment(v, knownSupplierIds)) return;
    const sid = String(v.supplierAllocation?.supplierId || v.subAccountId || '').trim();
    const sup = supMap.get(sid);
    const gross = round2(Number(v.amountInEGP ?? v.amount) || 0);
    const status = String(v.status || 'posted').toLowerCase();
    const isFinalizedCash = FINALIZED_CASH_STATUSES.has(status);
    const isFutureDraft = DRAFT_CASH_STATUSES.has(status);
    const unalloc = isFinalizedCash ? resolveTxUnallocatedAmount(v, gross) : gross;
    const allocated = isFinalizedCash ? round2(Math.max(0, gross - unalloc)) : 0;
    const allocationState =
      isFutureDraft
        ? 'draft'
        : !isFinalizedCash
          ? 'awaiting_execution'
          : v.duesBatchId || unalloc <= 0.01
            ? 'allocated'
            : allocated > 0.01
              ? 'partial'
              : 'unallocated';

    rows.push({
      uid: `cash-${v.id}`,
      sourceType: 'cash_tx',
      sourceId: v.id,
      channel: 'cash_voucher',
      supplierId: sid,
      supplierName: v.subAccountName || sup?.name || sid || '',
      date: v.date || String(v.createdAt || '').slice(0, 10),
      postingDate: v.date || '',
      accountLabel: v.safeNameAr || v.safeName || v.safeId || '',
      ref: v.referenceNumber || v.id,
      grossAmount: gross,
      allocatedAmount: allocated,
      unallocatedAmount: isFinalizedCash ? unalloc : 0,
      executionStatus: status,
      allocationState,
      duesBatchId: v.duesBatchId || '',
      glCode: v.mainAccount || '',
      isInAdvanceGl: isAdvanceGlPayment(v, 'supplier'),
      description: v.description || '',
      isTaxOfficial: v.isTaxOfficial !== false,
      rawDoc: v,
    });
  });

  rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return rows;
}

/**
 * Computes per-client receipt pools & aggregate KPIs across Banks Ledger, Cash Safes, and Advances.
 */
export function computeClientReceiptPools({
  bankTransactions = [],
  cashTransactions = [],
  clientAdvances = [],
  clients = [],
}) {
  const knownClientIds = new Set((clients || []).map((c) => String(c?.id || '')).filter(Boolean));
  const byClient = {};

  const ensure = (clientId) => {
    const key = String(clientId || '').trim() || '__unassigned__';
    if (!byClient[key]) {
      byClient[key] = {
        clientId: key,
        bankUnalloc: 0,
        cashUnalloc: 0,
        advOpen: 0,
        bankPending: 0,
        cashPending: 0,
        totalReady: 0,
        totalPending: 0,
      };
    }
    return byClient[key];
  };

  (bankTransactions || []).forEach((tx) => {
    if (!isClientBankReceipt(tx, knownClientIds)) return;
    const cid = String(tx.clientAllocation?.clientId || tx.partnerId || '').trim() || '__unassigned__';
    const entry = ensure(cid);
    const gross = round2(Number(tx.debit) || 0);
    const st = String(tx.status || '').toLowerCase();

    if (st === 'done') {
      const avail = resolveTxUnallocatedAmount(tx, gross);
      if (avail > 0.01) entry.bankUnalloc = round2(entry.bankUnalloc + avail);
    } else if (PENDING_BANK_STATUSES.has(st)) {
      entry.bankPending = round2(entry.bankPending + gross);
    }
  });

  (cashTransactions || []).forEach((v) => {
    if (!isClientCashReceipt(v, knownClientIds)) return;
    const cid = String(v.clientAllocation?.clientId || v.subAccountId || '').trim() || '__unassigned__';
    const entry = ensure(cid);
    const gross = round2(Number(v.amountInEGP ?? v.amount) || 0);
    const st = String(v.status || '').toLowerCase();

    if (FINALIZED_CASH_STATUSES.has(st)) {
      const avail = resolveTxUnallocatedAmount(v, gross);
      if (avail > 0.01) entry.cashUnalloc = round2(entry.cashUnalloc + avail);
    } else if (st === 'pending_approval') {
      entry.cashPending = round2(entry.cashPending + gross);
    }
  });

  (clientAdvances || []).forEach((adv) => {
    if (!adv || adv.status === 'reversed' || adv.status === 'closed') return;
    const rem = round2(Number(adv.remainingAmount) || 0);
    if (rem <= 0.01) return;
    const entry = ensure(adv.clientId);
    entry.advOpen = round2(entry.advOpen + rem);
  });

  let totalReadyUnallocated = 0;
  let totalPendingReceipts = 0;

  Object.values(byClient).forEach((entry) => {
    entry.totalReady = round2(entry.bankUnalloc + entry.cashUnalloc + entry.advOpen);
    entry.totalPending = round2(entry.bankPending + entry.cashPending);
    if (entry.clientId !== '__unassigned__') {
      totalReadyUnallocated = round2(totalReadyUnallocated + entry.totalReady);
      totalPendingReceipts = round2(totalPendingReceipts + entry.totalPending);
    }
  });

  return {
    byClient,
    totals: {
      totalReadyUnallocated,
      totalPendingReceipts,
      unassignedReady: round2(byClient.__unassigned__?.totalReady || 0),
    },
  };
}

/**
 * Computes unified chronological client receipts feed combining Banks, Cheques, Cash Safes, and Advances.
 */
export function buildClientReceiptsFeed({
  bankTransactions = [],
  cashTransactions = [],
  clientAdvances = [],
  clients = [],
}) {
  const clientMap = new Map((clients || []).map((c) => [String(c.id), c]));
  const knownClientIds = new Set(clientMap.keys());
  const rows = [];

  (bankTransactions || []).forEach((tx) => {
    if (!isClientBankReceipt(tx, knownClientIds)) return;
    const cid = String(tx.clientAllocation?.clientId || tx.partnerId || '').trim();
    const cl = clientMap.get(cid);
    const gross = round2(Number(tx.debit) || 0);
    const status = String(tx.status || 'not_yet').toLowerCase();
    const unalloc = status === 'done' ? resolveTxUnallocatedAmount(tx, gross) : gross;
    const allocated = status === 'done' ? round2(Math.max(0, gross - unalloc)) : 0;
    const allocationState =
      status === 'draft'
        ? 'draft'
        : status !== 'done'
          ? 'awaiting_clearing'
          : unalloc <= 0.01
            ? 'allocated'
            : allocated > 0.01
              ? 'partial'
              : 'unallocated';

    rows.push({
      uid: `bank-${tx.id}`,
      sourceType: 'bank_tx',
      sourceId: tx.id,
      channel: tx.tranxType === 'cheque_in' ? 'bank_cheque' : 'bank_transfer',
      clientId: cid,
      clientName: tx.partnerName || cl?.name || cid || '',
      date: tx.valueDate || tx.chequeDueDate || tx.expectedValueDate || tx.postingDate || '',
      accountLabel: tx.bankAccountNameAr || tx.bankAccountNameEn || tx.bankAccountId || '',
      ref: tx.chequeSerial || tx.refNumber || tx.id,
      grossAmount: gross,
      allocatedAmount: allocated,
      unallocatedAmount: status === 'done' ? unalloc : 0,
      executionStatus: status,
      allocationState,
      glCode: tx.counterAccountCode || '',
      isInAdvanceGl: isAdvanceGlPayment(tx, 'client'),
      description: tx.description || '',
      rawDoc: tx,
    });
  });

  (cashTransactions || []).forEach((v) => {
    if (!isClientCashReceipt(v, knownClientIds)) return;
    const cid = String(v.clientAllocation?.clientId || v.subAccountId || '').trim();
    const cl = clientMap.get(cid);
    const gross = round2(Number(v.amountInEGP ?? v.amount) || 0);
    const status = String(v.status || 'posted').toLowerCase();
    const isFinalizedCash = FINALIZED_CASH_STATUSES.has(status);
    const unalloc = isFinalizedCash ? resolveTxUnallocatedAmount(v, gross) : gross;
    const allocated = isFinalizedCash ? round2(Math.max(0, gross - unalloc)) : 0;
    const allocationState =
      !isFinalizedCash
        ? 'awaiting_approval'
        : unalloc <= 0.01
          ? 'allocated'
          : allocated > 0.01
            ? 'partial'
            : 'unallocated';

    rows.push({
      uid: `cash-${v.id}`,
      sourceType: 'cash_tx',
      sourceId: v.id,
      channel: 'cash_voucher',
      clientId: cid,
      clientName: v.subAccountName || cl?.name || cid || '',
      date: v.date || String(v.createdAt || '').slice(0, 10),
      accountLabel: v.safeNameAr || v.safeName || v.safeId || '',
      ref: v.referenceNumber || v.id,
      grossAmount: gross,
      allocatedAmount: allocated,
      unallocatedAmount: isFinalizedCash ? unalloc : 0,
      executionStatus: status,
      allocationState,
      glCode: v.mainAccount || '',
      isInAdvanceGl: isAdvanceGlPayment(v, 'client'),
      description: v.description || '',
      rawDoc: v,
    });
  });

  (clientAdvances || []).forEach((adv) => {
    if (!adv || adv.status === 'reversed' || adv.status === 'closed') return;
    const orig = round2(Number(adv.originalAmount) || 0);
    const rem = round2(Number(adv.remainingAmount) || 0);
    const applied = round2(Number(adv.appliedAmount) || Math.max(0, orig - rem));
    const cl = clientMap.get(String(adv.clientId || ''));
    rows.push({
      uid: `adv-${adv.id}`,
      sourceType: 'advance',
      sourceId: adv.id,
      channel: 'client_advance',
      clientId: adv.clientId || '',
      clientName: adv.clientName || cl?.name || adv.clientId || '',
      date: adv.date || String(adv.createdAt || '').slice(0, 10),
      accountLabel: adv.safeName || adv.safeId || 'Client Advance',
      ref: adv.voucherId || adv.id,
      grossAmount: orig,
      allocatedAmount: applied,
      unallocatedAmount: rem,
      executionStatus: adv.status || 'open',
      allocationState: rem <= 0.01 ? 'allocated' : applied > 0.01 ? 'partial' : 'unallocated',
      description: adv.notes || '',
      rawDoc: adv,
    });
  });

  rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return rows;
}

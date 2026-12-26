/**
 * Pure shared Smart ERP Business Watchers Core & Cross-Document Calculators.
 * Zero Firebase SDK imports — safe for Vite client bundle, Cloud Functions, and Node tests.
 * Keep in sync with functions/system/smartWatchersCore.js.
 */

export const SMART_WATCHER_DEFINITIONS = [
  {
    key: 'supplier_payment_due_soon',
    watcherType: 'supplier_payment_due_soon',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'مستحقات موردين تستحق قريباً',
    labelEn: 'Supplier Payment Due Soon',
    targetModule: 'finance',
    targetTab: 'dues_tracking',
    subTab: 'suppliers',
    requiredPermission: { tabId: 'dues_tracking', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      lookaheadDays: 5,
      minAmount: 0,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'supplier_payment_overdue',
    watcherType: 'supplier_payment_overdue',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'مستحقات موردين متأخرة السداد',
    labelEn: 'Supplier Payment Overdue',
    targetModule: 'finance',
    targetTab: 'dues_tracking',
    subTab: 'suppliers',
    requiredPermission: { tabId: 'dues_tracking', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      overdueDays: 1,
      minAmount: 0,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'bank_insufficient_funds',
    watcherType: 'bank_insufficient_funds',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'عجز رصيد بنكي لتغطية شيك / قسط قادم',
    labelEn: 'Bank Insufficient Funds (Cheque / Installment)',
    targetModule: 'finance',
    targetTab: 'banks',
    subTab: '',
    requiredPermission: { tabId: 'banks', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: true,
    defaultParams: {
      lookaheadDays: 7,
      includeOverdraftHeadroom: true,
      bankAccountId: '',
      scheduleHour: 8,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'client_payment_due_soon',
    watcherType: 'client_payment_due_soon',
    module: 'sales',
    kind: 'notification',
    labelAr: 'تحصيلات عملاء تستحق قريباً',
    labelEn: 'Client Collection Due Soon',
    targetModule: 'finance',
    targetTab: 'dues_tracking',
    subTab: 'clients',
    requiredPermission: { tabId: 'dues_tracking', actionKey: null },
    defaultIncludeGeneralAdmins: false,
    instantOnBankTx: false,
    defaultParams: {
      lookaheadDays: 5,
      minAmount: 0,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'client_payment_overdue',
    watcherType: 'client_payment_overdue',
    module: 'sales',
    kind: 'action_required',
    labelAr: 'تحصيلات عملاء متأخرة',
    labelEn: 'Client Collection Overdue',
    targetModule: 'finance',
    targetTab: 'dues_tracking',
    subTab: 'clients',
    requiredPermission: { tabId: 'dues_tracking', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      overdueDays: 1,
      minAmount: 0,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'stock_approaching_minimum',
    watcherType: 'stock_approaching_minimum',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'أصناف / خامات / منتج تام تقترب من الحد الأدنى',
    labelEn: 'Items / Materials / FG Approaching Minimum Stock',
    targetModule: 'purchases',
    targetTab: 'stock',
    subTab: '',
    requiredPermission: { tabId: 'stock', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      scope: 'all', // 'all' | 'raw' | 'fg'
      approachBufferPct: 15,
      includeWatchLevel: true,
      scheduleHour: 8,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'hr_documents_expiring',
    watcherType: 'hr_documents_expiring',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'مستندات موظفين منتهية أو قريبة الانتهاء',
    labelEn: 'Employee Documents Expired / Expiring Soon',
    targetModule: 'hr',
    targetTab: 'employees',
    subTab: '',
    requiredPermission: { tabId: 'employees', actionKey: 'canCheckDocExpiry' },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      lookaheadDays: 30,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'hr_insurance_expiring',
    watcherType: 'hr_insurance_expiring',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'تجديد التأمين الطبي للموظفين',
    labelEn: 'Employee Medical Insurance Renewals',
    targetModule: 'hr',
    targetTab: 'hr_insurance',
    subTab: 'medical',
    requiredPermission: { tabId: 'hr_insurance', actionKey: null },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      lookaheadDays: 30,
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'hr_pending_leaves',
    watcherType: 'hr_pending_leaves',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'طلبات إجازات بانتظار الاعتماد',
    labelEn: 'Pending Employee Leave Requests',
    targetModule: 'hr',
    targetTab: 'hr_attendance',
    subTab: 'leaves',
    requiredPermission: { tabId: 'hr_attendance', actionKey: 'canManageLeaves' },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
  {
    key: 'hr_payroll_pending',
    watcherType: 'hr_payroll_pending',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'مسيرات رواتب مسودة أو معتمدة غير مصروفة',
    labelEn: 'Draft or Approved-Unpaid Payroll Runs',
    targetModule: 'hr',
    targetTab: 'hr_payroll',
    subTab: 'run',
    requiredPermission: { tabId: 'hr_payroll', actionKey: 'canRunPayroll' },
    defaultIncludeGeneralAdmins: true,
    instantOnBankTx: false,
    defaultParams: {
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
    },
  },
];

export const SMART_WATCHERS_BY_TYPE = Object.fromEntries(
  SMART_WATCHER_DEFINITIONS.map((def) => [def.watcherType, def])
);

export function getSmartWatcherDef(watcherType) {
  return SMART_WATCHERS_BY_TYPE[watcherType] || null;
}

export function normalizeSmartWatcherParams(watcherType, rawParams = {}) {
  const def = getSmartWatcherDef(watcherType);
  const base = { ...(def?.defaultParams || {}) };
  const merged = { ...base, ...(rawParams && typeof rawParams === 'object' ? rawParams : {}) };

  const clampInt = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  if ('lookaheadDays' in merged) {
    merged.lookaheadDays = clampInt(merged.lookaheadDays, 1, 180, base.lookaheadDays ?? 5);
  }
  if ('overdueDays' in merged) {
    merged.overdueDays = clampInt(merged.overdueDays, 1, 365, base.overdueDays ?? 1);
  }
  if ('minAmount' in merged) {
    const n = Number(merged.minAmount);
    merged.minAmount = Number.isFinite(n) && n >= 0 ? n : 0;
  }
  if ('approachBufferPct' in merged) {
    merged.approachBufferPct = clampInt(merged.approachBufferPct, 0, 200, base.approachBufferPct ?? 15);
  }
  if ('includeOverdraftHeadroom' in merged) {
    merged.includeOverdraftHeadroom = Boolean(merged.includeOverdraftHeadroom);
  }
  if ('includeWatchLevel' in merged) {
    merged.includeWatchLevel = Boolean(merged.includeWatchLevel);
  }
  if ('scope' in merged) {
    merged.scope = ['all', 'raw', 'fg'].includes(merged.scope) ? merged.scope : 'all';
  }
  if ('scheduleHour' in merged) {
    merged.scheduleHour = clampInt(merged.scheduleHour, 0, 23, base.scheduleHour ?? 9);
  }
  if ('scheduleDays' in merged) {
    merged.scheduleDays =
      Array.isArray(merged.scheduleDays) && merged.scheduleDays.length > 0
        ? Array.from(
            new Set(
              merged.scheduleDays
                .map(Number)
                .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
            )
          ).sort()
        : [0, 1, 2, 3, 4];
  }
  merged.deliveryMode = merged.deliveryMode === 'per_record' ? 'per_record' : 'summary';
  return merged;
}

function round2(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function addDaysIso(isoDate, days) {
  const ms = Date.parse(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return String(isoDate).slice(0, 10);
  return new Date(ms + days * 86400_000).toISOString().slice(0, 10);
}

function getDaysDiff(dueDateIso, todayIso) {
  const d1 = Date.parse(`${String(dueDateIso).slice(0, 10)}T00:00:00Z`);
  const d2 = Date.parse(`${String(todayIso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d1) || Number.isNaN(d2)) return null;
  return Math.round((d1 - d2) / 86400_000);
}

const UPCOMING_TX_STATUSES = new Set(['not_yet', 'expected', 'pending', 'post_dated', 'scheduled', 'upcoming']);
const IGNORED_TX_STATUSES = new Set(['draft', 'cancelled', 'canceled', 'reversed', 'void', 'deleted', 'done', 'cleared', 'paid']);
const INFLOW_TYPES = new Set([
  'deposit',
  'cash_deposit',
  'transfer_in',
  'cheque_in',
  'cheque_received',
  'collection',
  'incoming',
  'interest',
  'refund',
]);

function isBankTxInflow(tx) {
  const t = String(tx?.type || tx?.txType || '').toLowerCase();
  if (INFLOW_TYPES.has(t)) return true;
  if (String(tx?.direction || '').toLowerCase() === 'in' || String(tx?.direction || '').toLowerCase() === 'credit') {
    return true;
  }
  return false;
}

export function computeBankShortfallAlerts({
  accounts = [],
  transactions = [],
  lookaheadDays = 7,
  includeOverdraftHeadroom = true,
  bankAccountId = '',
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  const cleanToday = String(todayStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const horizonDate = addDaysIso(cleanToday, Math.max(1, Number(lookaheadDays) || 7));
  const targetAccId = String(bankAccountId || '').trim();

  const activeAccounts = (Array.isArray(accounts) ? accounts : []).filter((a) => {
    if (!a || a.isDeleted || a.isActive === false) return false;
    if (targetAccId && a.id !== targetAccId) return false;
    return true;
  });

  const hits = [];

  for (const acc of activeAccounts) {
    const accId = String(acc.id || '');
    const bankName = acc.nameAr || acc.name || acc.bankName || acc.accountName || accId;
    const bankNameEn = acc.name || acc.nameEn || acc.bankName || bankName;
    const currency = String(acc.currency || 'EGP').toUpperCase();

    const clearedBal = round2(acc.currentBalance ?? acc.bookBalance ?? acc.balance ?? acc.openingBalance ?? 0);
    let overdraftHeadroom = 0;
    if (includeOverdraftHeadroom) {
      const explicitLimit = Number(acc.overdraftLimit ?? acc.creditLimit ?? 0);
      if (acc.accountType === 'overdraft' && explicitLimit > 0) {
        const drawn = Number(acc.drawnAmount ?? acc.usedLimit ?? Math.max(0, -clearedBal));
        overdraftHeadroom = round2(Math.max(0, explicitLimit - Math.max(0, drawn)));
      } else if (explicitLimit > 0) {
        overdraftHeadroom = round2(explicitLimit);
      }
    }

    const availableStart = round2(clearedBal + overdraftHeadroom);
    const upcoming = (Array.isArray(transactions) ? transactions : [])
      .filter((tx) => {
        if (!tx || tx.isDeleted || tx.isReversed || tx.status === 'reversed') return false;
        const txAccId = String(tx.bankAccountId || tx.accountId || '');
        if (txAccId !== accId) return false;
        const st = String(tx.status || '').toLowerCase();
        if (IGNORED_TX_STATUSES.has(st)) return false;
        if (st && !UPCOMING_TX_STATUSES.has(st)) return false;
        const effDate = String(tx.chequeDueDate || tx.expectedValueDate || tx.dueDate || tx.date || '').slice(0, 10);
        if (!effDate || effDate > horizonDate) return false;
        return Number(tx.amount || tx.totalAmount || 0) > 0;
      })
      .map((tx) => ({
        tx,
        effDate: String(tx.chequeDueDate || tx.expectedValueDate || tx.dueDate || tx.date || '').slice(0, 10),
        amount: round2(Math.abs(Number(tx.amount || tx.totalAmount || 0))),
        isInflow: isBankTxInflow(tx),
      }))
      .sort((a, b) => a.effDate.localeCompare(b.effDate));

    if (upcoming.length === 0) continue;

    let running = availableStart;
    for (const row of upcoming) {
      const availableBefore = round2(running);
      if (row.isInflow) {
        running = round2(running + row.amount);
        continue;
      }
      running = round2(running - row.amount);
      if (running < -0.009) {
        hits.push({
          id: `${accId}_${row.tx.id || row.effDate}`,
          bankAccountId: accId,
          bankName,
          bankNameEn,
          currency,
          txId: row.tx.id || '',
          txNumber: row.tx.txNumber || row.tx.docNumber || row.tx.chequeNumber || row.tx.id || '',
          chequeNumber: row.tx.chequeNumber || '',
          type: row.tx.type || row.tx.txType || 'outflow',
          counterpartyName: row.tx.counterpartyName || row.tx.partnerName || row.tx.payeeName || '',
          dueDate: row.effDate,
          daysUntilDue: getDaysDiff(row.effDate, cleanToday),
          requiredAmount: row.amount,
          availableBefore,
          projectedAfter: running,
          shortfallAmount: round2(Math.abs(running)),
          clearedBalance: clearedBal,
          overdraftHeadroom,
        });
      }
    }
  }

  hits.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || b.shortfallAmount - a.shortfallAmount);
  return hits;
}

const CLOSED_DUE_STATUSES = new Set(['closed', 'settled', 'paid', 'cancelled', 'canceled', 'reversed', 'void', 'deleted']);

export function computeDuesAlerts({
  items = [],
  mode = 'due_soon', // 'due_soon' | 'overdue'
  daysThreshold = 5,
  minAmount = 0,
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  const cleanToday = String(todayStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const minThreshold = Math.max(0.01, Number(minAmount) || 0);
  const daysLimit = Math.max(1, Number(daysThreshold) || (mode === 'overdue' ? 1 : 5));
  const hits = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const st = String(item.status || '').toLowerCase();
    if (CLOSED_DUE_STATUSES.has(st)) continue;
    const remaining = round2(item.remainingAmount ?? item.balance ?? 0);
    if (remaining <= minThreshold) continue;
    const dueDate = String(item.dueDate || '').slice(0, 10);
    if (!dueDate) continue;
    const daysDiff = getDaysDiff(dueDate, cleanToday);
    if (daysDiff === null) continue;

    if (mode === 'due_soon' && daysDiff >= 0 && daysDiff <= daysLimit) {
      hits.push({
        id: String(item.id || item.docNumber || dueDate),
        docNumber: String(item.docNumber || item.id || ''),
        partnerId: String(item.partnerId || ''),
        partnerName: String(item.partnerName || ''),
        dueDate,
        daysUntilDue: daysDiff,
        daysOverdue: 0,
        remainingAmount: remaining,
        currency: String(item.currency || 'EGP').toUpperCase(),
        sourceKind: String(item.sourceKind || 'bill'),
      });
    } else if (mode === 'overdue' && daysDiff < 0 && Math.abs(daysDiff) >= daysLimit) {
      hits.push({
        id: String(item.id || item.docNumber || dueDate),
        docNumber: String(item.docNumber || item.id || ''),
        partnerId: String(item.partnerId || ''),
        partnerName: String(item.partnerName || ''),
        dueDate,
        daysUntilDue: daysDiff,
        daysOverdue: Math.abs(daysDiff),
        remainingAmount: remaining,
        currency: String(item.currency || 'EGP').toUpperCase(),
        sourceKind: String(item.sourceKind || 'bill'),
      });
    }
  }

  hits.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || b.remainingAmount - a.remainingAmount);
  return hits;
}

const SEVERITY_RANK = {
  out_of_stock: 4,
  critical: 3,
  reorder: 2,
  approaching: 1,
  watch: 0,
};

export function computeStockApproachingMinAlerts({
  rawItems = [],
  fgItems = [],
  scope = 'all',
  approachBufferPct = 15,
  includeWatchLevel = true,
} = {}) {
  const bufFactor = 1 + Math.max(0, Number(approachBufferPct) || 0) / 100;
  const hits = [];

  if (scope === 'all' || scope === 'raw') {
    for (const item of Array.isArray(rawItems) ? rawItems : []) {
      if (!item || item.isDeleted || item.isActive === false) continue;
      const th = item.lowStockThresholds && typeof item.lowStockThresholds === 'object' ? item.lowStockThresholds : {};
      const watch = Number(th.watch || 0);
      const reorder = Number(th.reorder ?? item.reorderLevel ?? item.minStockLevel ?? item.safetyStock ?? 0);
      const critical = Number(th.critical || 0);
      const hasAny = watch > 0 || reorder > 0 || critical > 0;
      if (!hasAny) continue;

      const onHand = round2(item.onHand ?? item.currentStock ?? item.usableQty ?? 0);
      let severity = null;
      let targetThreshold = reorder || critical || watch;

      if (onHand <= 0) {
        severity = 'out_of_stock';
      } else if (critical > 0 && onHand <= critical) {
        severity = 'critical';
        targetThreshold = critical;
      } else if (reorder > 0 && onHand <= reorder) {
        severity = 'reorder';
        targetThreshold = reorder;
      } else if (reorder > 0 && approachBufferPct > 0 && onHand <= reorder * bufFactor) {
        severity = 'approaching';
        targetThreshold = reorder;
      } else if (includeWatchLevel && watch > 0 && onHand <= watch) {
        severity = 'watch';
        targetThreshold = watch;
      }

      if (severity) {
        hits.push({
          id: `raw_${item.id || item.code || item.sku}`,
          itemKind: 'raw',
          itemCode: String(item.code || item.sku || item.id || ''),
          nameAr: String(item.nameAr || item.name || item.code || ''),
          nameEn: String(item.name || item.nameEn || item.nameAr || item.code || ''),
          unit: String(item.smallUnit || item.unit || ''),
          onHand,
          threshold: round2(targetThreshold),
          severity,
          targetTab: 'stock',
          targetModule: 'purchases',
        });
      }
    }
  }

  if (scope === 'all' || scope === 'fg') {
    for (const fg of Array.isArray(fgItems) ? fgItems : []) {
      if (!fg || fg.isDeleted || fg.isActive === false) continue;
      const reorder = Number(fg.reorderLevel ?? fg.minStockLevel ?? 0);
      if (reorder <= 0) continue;
      const onHand = round2(fg.onHand ?? fg.physicalOnHandSmall ?? fg.currentStock ?? 0);

      let severity = null;
      if (onHand <= 0) {
        severity = 'out_of_stock';
      } else if (onHand <= reorder) {
        severity = 'reorder';
      } else if (approachBufferPct > 0 && onHand <= reorder * bufFactor) {
        severity = 'approaching';
      }

      if (severity) {
        hits.push({
          id: `fg_${fg.id || fg.sku || fg.code}`,
          itemKind: 'fg',
          itemCode: String(fg.sku || fg.code || fg.id || ''),
          nameAr: String(fg.nameAr || fg.name || fg.sku || ''),
          nameEn: String(fg.name || fg.nameEn || fg.nameAr || fg.sku || ''),
          unit: String(fg.unit || 'pcs'),
          onHand,
          threshold: round2(reorder),
          severity,
          targetTab: 'fg_balances',
          targetModule: 'production',
        });
      }
    }
  }

  hits.sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const ratioA = a.threshold > 0 ? a.onHand / a.threshold : 0;
    const ratioB = b.threshold > 0 ? b.onHand / b.threshold : 0;
    return ratioA - ratioB;
  });

  return hits;
}

function diffIsoDays(targetIso, todayIso) {
  const t = Date.parse(`${String(targetIso || '').slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(todayIso || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t) || Number.isNaN(b)) return null;
  return Math.round((t - b) / 86400_000);
}

/**
 * Pure HR Watcher: evaluates active employees' renewable documents expiring within `lookaheadDays` or already expired.
 */
export function computeHrDocumentExpiringAlerts({
  employees = [],
  lookaheadDays = 30,
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  const windowDays = Math.max(1, Number(lookaheadDays) || 30);
  const hits = [];

  for (const emp of Array.isArray(employees) ? employees : []) {
    if (!emp || emp.status === 'inactive' || emp.isActive === false) continue;
    const docs = Array.isArray(emp?.hrProfile?.documents) ? emp.hrProfile.documents : [];
    const empId = String(emp.id || emp.employeeCode || '');
    for (const d of docs) {
      if (!d || d.requiresRenewal === false) continue;
      const expiryDate = String(d.expiryDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) continue;
      const daysRemaining = diffIsoDays(expiryDate, todayStr);
      if (daysRemaining === null) continue;
      const itemWindow = Number(d.alertDaysBefore) > 0 ? Number(d.alertDaysBefore) : windowDays;
      const effectiveWindow = Math.max(windowDays, itemWindow);
      if (daysRemaining <= effectiveWindow) {
        hits.push({
          id: `hrdoc_${empId}_${d.id || d.type || expiryDate}`,
          employeeId: empId,
          employeeCode: String(emp.employeeCode || empId),
          employeeNameAr: String(emp.nameAr || emp.nameEn || empId),
          employeeNameEn: String(emp.nameEn || emp.nameAr || empId),
          docType: String(d.type || 'other'),
          docLabelAr: String(d.labelAr || d.type || 'مستند'),
          docLabelEn: String(d.labelEn || d.type || 'Document'),
          expiryDate,
          daysRemaining,
          status: daysRemaining < 0 ? 'expired' : 'expiring_soon',
          targetModule: 'hr',
          targetTab: 'employees',
        });
      }
    }
  }

  hits.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return hits;
}

/**
 * Pure HR Watcher: evaluates enrolled employees' medical insurance policies expiring within `lookaheadDays` or already expired.
 */
export function computeHrInsuranceExpiringAlerts({
  employees = [],
  lookaheadDays = 30,
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  const windowDays = Math.max(1, Number(lookaheadDays) || 30);
  const hits = [];

  for (const emp of Array.isArray(employees) ? employees : []) {
    if (!emp || emp.status === 'inactive' || emp.isActive === false) continue;
    const med = emp?.hrProfile?.medicalInsurance;
    if (!med || !med.enrolled) continue;
    const expiryDate = String(med.expiryDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) continue;
    const daysRemaining = diffIsoDays(expiryDate, todayStr);
    if (daysRemaining === null || daysRemaining > windowDays) continue;

    const empId = String(emp.id || emp.employeeCode || '');
    hits.push({
      id: `hrmed_${empId}_${expiryDate}`,
      employeeId: empId,
      employeeCode: String(emp.employeeCode || empId),
      employeeNameAr: String(emp.nameAr || emp.nameEn || empId),
      employeeNameEn: String(emp.nameEn || emp.nameAr || empId),
      provider: String(med.provider || ''),
      policyNumber: String(med.policyNumber || ''),
      expiryDate,
      daysRemaining,
      status: daysRemaining < 0 ? 'expired' : 'expiring_soon',
      targetModule: 'hr',
      targetTab: 'hr_insurance',
      subTab: 'medical',
    });
  }

  hits.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return hits;
}

/**
 * Pure HR Watcher: lists pending employee leave requests awaiting approval.
 */
export function computeHrPendingLeavesAlerts({ leaveRequests = [] } = {}) {
  const hits = [];
  for (const req of Array.isArray(leaveRequests) ? leaveRequests : []) {
    if (!req || String(req.status || '').toLowerCase() !== 'pending') continue;
    hits.push({
      id: String(req.id || ''),
      employeeId: String(req.employeeId || ''),
      employeeCode: String(req.employeeCode || req.employeeId || ''),
      employeeNameAr: String(req.employeeNameAr || req.employeeNameEn || req.employeeId || ''),
      employeeNameEn: String(req.employeeNameEn || req.employeeNameAr || req.employeeId || ''),
      leaveType: String(req.leaveType || 'annual'),
      startDate: String(req.startDate || ''),
      endDate: String(req.endDate || ''),
      daysCount: Number(req.daysCount || 0),
      targetModule: 'hr',
      targetTab: 'hr_attendance',
      subTab: 'leaves',
    });
  }
  hits.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  return hits;
}

/**
 * Pure HR Watcher: lists draft or approved-but-unpaid monthly payroll runs.
 */
export function computeHrPayrollPendingAlerts({ payrollRuns = [] } = {}) {
  const hits = [];
  for (const run of Array.isArray(payrollRuns) ? payrollRuns : []) {
    if (!run) continue;
    const st = String(run.status || '').toLowerCase();
    if (st !== 'draft' && st !== 'approved') continue;
    const totals = run.totals || {};
    const cashLeft = !run.cashPaid && Number(totals.cashNetTotal || 0) > 0;
    const bankLeft = !run.bankPaid && Number(totals.bankNetTotal || 0) > 0;
    if (st === 'approved' && !cashLeft && !bankLeft) continue;

    hits.push({
      id: String(run.id || `PAY-${run.monthKey}`),
      monthKey: String(run.monthKey || ''),
      status: st,
      employeeCount: Number(totals.employeeCount || (Array.isArray(run.lines) ? run.lines.length : 0)),
      totalNetPay: Number(totals.totalNetPay || 0),
      cashPending: cashLeft,
      bankPending: bankLeft,
      targetModule: 'hr',
      targetTab: 'hr_payroll',
      subTab: 'run',
    });
  }
  hits.sort((a, b) => String(b.monthKey).localeCompare(String(a.monthKey)));
  return hits;
}

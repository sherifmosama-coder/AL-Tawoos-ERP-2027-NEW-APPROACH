/**
 * Pure Multi-Session History, Zero-as-Null Conflict Detection & Merge Helpers
 * for Go-Live Opening Balances (ALL 10 tabs).
 *
 * Zero Firebase SDK imports so it runs identically in Browser and Node tests.
 *
 * Session docs are stored inside `opening_balance_records` with:
 *   `recordKind: 'session_entry'`
 * so existing `firestore.rules` delegated-user scoping applies cleanly with zero rule changes.
 */

export const SESSION_RECORD_KIND = 'session_entry';

export const SESSION_MERGE_MODES = {
  cumulative: {
    id: 'cumulative',
    labelAr: 'تراكمي (دمج بدون تعارض)',
    labelEn: 'Cumulative (Merge)',
    descAr: 'يدمج القيَم غير الصفرية من الجلسات النشطة مع التحقق من عدم وجود تعارض. القيمة 0 تُعامل كـ (غير مدخل).',
    descEn: 'Combines non-zero entries across active sessions with conflict checks. Zero is treated as empty/null.',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  snapshot: {
    id: 'snapshot',
    labelAr: 'استبدال كامل (لقطة واحدة)',
    labelEn: 'Snapshot (Replace)',
    descAr: 'تعتمد هذه الجلسة كالرصيد الرسمي الوحيد للتبويب وتستبدل أي جلسات سابقة عند الترحيل.',
    descEn: 'Becomes the sole official opening balance snapshot for this tab, superseding prior sessions.',
    badgeCls: 'bg-violet-50 text-violet-800 border-violet-200',
  },
};

export const SESSION_STATUS_META = {
  draft: {
    id: 'draft',
    labelAr: 'مسودة',
    labelEn: 'Draft',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  in_progress: {
    id: 'in_progress',
    labelAr: 'غير مكتملة',
    labelEn: 'In Progress',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  ready_for_review: {
    id: 'ready_for_review',
    labelAr: 'جاهزة للمراجعة',
    labelEn: 'Ready for Review',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  posted_locked: {
    id: 'posted_locked',
    labelAr: 'معتمدة ومرحّلة',
    labelEn: 'Posted & Locked',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
  superseded: {
    id: 'superseded',
    labelAr: 'مستبدلة',
    labelEn: 'Superseded',
    badgeCls: 'bg-slate-100 text-slate-500 border-slate-200',
  },
};

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function isSessionEntryDoc(rec) {
  return Boolean(rec) && rec.recordKind === SESSION_RECORD_KIND && !rec.isDeleted;
}

export function isLiveOpeningRecord(rec) {
  return (
    Boolean(rec) &&
    rec.recordKind !== 'tab_attachment' &&
    rec.recordKind !== SESSION_RECORD_KIND &&
    !rec.isDeleted
  );
}

/**
 * Returns the canonical entity/conflict key for a record within its tab.
 */
export function resolveRecordIdentityKey(tabId, rec = {}) {
  const eid = String(rec.entityId || rec.id || '').trim();
  switch (tabId) {
    case 'safes':
      return String(rec.safeId || eid);
    case 'banks':
      return String(rec.bankId || eid);
    case 'cheques':
      return rec.chequeSerial
        ? `${String(rec.direction || 'in')}|${String(rec.chequeSerial).trim()}|${String(rec.bankAccountId || '').trim()}`
        : eid;
    case 'raw_materials':
      return `${String(rec.variantKey || rec.itemCode || eid)}|${String(rec.warehouse || '').trim()}|${String(rec.batchNo || '').trim()}`;
    case 'wip_liquids':
      return `${String(rec.entryType || 'vessel')}|${String(rec.tankNumber || '').trim()}|${String(rec.materialCode || '').trim()}|${String(rec.batchNo || '').trim()}`;
    case 'finished_goods':
      return `${String(rec.optionKey || rec.productCode || eid)}|${String(rec.warehouse || '').trim()}|${String(rec.batchNo || '').trim()}`;
    case 'clients':
      return `${String(rec.recordKind || 'client_invoice')}|${String(rec.clientId || '').trim()}|${String(rec.serialNo || rec.referenceNo || eid).trim()}`;
    case 'suppliers':
      return `${String(rec.recordKind || 'supplier_bill')}|${String(rec.supplierId || '').trim()}|${String(rec.billNumber || rec.referenceNo || eid).trim()}`;
    case 'staff_custodies':
      return `${String(rec.recordKind || 'staff_custody')}|${String(rec.workerId || '').trim()}|${String(rec.referenceNo || eid).trim()}`;
    case 'balance_sheet':
      return rec.recordKind === 'serial_counters'
        ? '__serial_counters__'
        : String(rec.accountCode || eid).trim();
    default:
      return eid;
  }
}

/**
 * Returns the human-readable label for a record inside conflict warnings & read-only session viewer.
 */
export function resolveRecordDisplayLabel(tabId, rec = {}, isAr = true) {
  switch (tabId) {
    case 'safes':
      return String(
        isAr
          ? rec.entityNameAr || rec.safeNameAr || rec.safeName || rec.entityNameEn || rec.entityId || rec.id
          : rec.entityNameEn || rec.safeNameEn || rec.safeName || rec.entityNameAr || rec.entityId || rec.id
      );
    case 'banks':
      return String(
        isAr
          ? rec.entityNameAr || rec.bankNameAr || rec.accountLabel || rec.entityNameEn || rec.bankNameEn || rec.entityId || rec.id
          : rec.entityNameEn || rec.bankNameEn || rec.accountLabel || rec.entityNameAr || rec.bankNameAr || rec.entityId || rec.id
      );
    case 'cheques':
      return `${rec.chequeSerial || rec.id} — ${rec.partnerName || ''}`.trim();
    case 'raw_materials':
      return `${rec.itemCode || ''} ${isAr ? rec.nameAr || '' : rec.nameEn || ''} ${rec.batchNo ? `[${rec.batchNo}]` : ''}`.trim() || rec.id;
    case 'wip_liquids':
      return `${rec.tankNumber ? `T-${rec.tankNumber}` : ''} ${rec.materialNameAr || rec.materialCode || ''}`.trim() || rec.id;
    case 'finished_goods':
      return `${rec.productCode || ''} ${isAr ? rec.nameAr || '' : rec.nameEn || ''} ${rec.optionNameAr || ''}`.trim() || rec.id;
    case 'clients':
      return `${rec.clientName || rec.clientId || ''} — ${rec.serialNo || rec.referenceNo || (rec.recordKind === 'client_advance' ? 'ADV' : 'INV')}`.trim();
    case 'suppliers':
      return `${rec.supplierName || rec.supplierId || ''} — ${rec.billNumber || rec.referenceNo || (rec.recordKind === 'supplier_advance' ? 'ADV' : 'BILL')}`.trim();
    case 'staff_custodies':
      return `${rec.workerName || rec.workerId || ''} — ${rec.recordKind === 'staff_loan' ? (isAr ? 'سلفة' : 'Loan') : (isAr ? 'عهدة' : 'Custody')}`.trim();
    case 'balance_sheet':
      if (rec.recordKind === 'serial_counters') return isAr ? 'بداية ترقيم المستندات' : 'Cutover Serial Counters';
      return `${rec.accountCode || ''} — ${isAr ? rec.nameAr || rec.nameEn || '' : rec.nameEn || rec.nameAr || ''}`.trim();
    default:
      return String(rec.id || '');
  }
}

/**
 * Extracts the meaningful numeric value of a record so `0`, `''`, `null`, `undefined`
 * are ALL treated as `null` (uncounted / empty) during Option A Cumulative merging!
 */
export function getRecordNumericValue(tabId, rec = {}) {
  if (!rec || typeof rec !== 'object') return 0;
  if (rec.recordKind === 'serial_counters') {
    const c = rec.counters || {};
    const anyPos = Object.values(c).some((v) => Number(v) > 0);
    return anyPos ? 1 : 0;
  }
  switch (tabId) {
    case 'safes': {
      const explicit = Number(rec.openingBalance) || 0;
      if (explicit > 0) return round2(explicit);
      const d = rec.denominations || {};
      let sum = 0;
      Object.entries(d).forEach(([k, v]) => {
        const denom = Number(k);
        const cnt = Number(v);
        if (Number.isFinite(denom) && Number.isFinite(cnt) && cnt > 0) sum += denom * cnt;
      });
      return round2(sum);
    }
    case 'banks': {
      const bal = Math.abs(Number(rec.openingBalance) || 0);
      const units = Number(rec.openingUnits) || 0;
      const nav = Number(rec.openingNav) || 0;
      const st = Number(rec.shortTermLoanEgp) || 0;
      const lt = Number(rec.longTermLoanEgp) || 0;
      return round2(bal > 0 ? bal : units > 0 ? units * (nav || 1) : st + lt);
    }
    case 'cheques':
      return round2(Math.max(0, Number(rec.amount) || 0));
    case 'raw_materials':
      return round2(Math.max(0, Number(rec.qtySmall) || 0));
    case 'wip_liquids':
      return round2(Math.max(0, Number(rec.volumeLiters) || 0));
    case 'finished_goods':
      return round2(Math.max(0, Number(rec.qtyLarge) || 0));
    case 'clients':
    case 'suppliers':
      if (rec.recordKind === 'client_advance' || rec.recordKind === 'supplier_advance') {
        return round2(Math.max(0, Number(rec.amount) || 0));
      }
      return round2(Math.max(0, Number(rec.remainingAmount) || 0));
    case 'staff_custodies':
      return round2(Math.max(0, Number(rec.amount) || 0));
    case 'balance_sheet': {
      const dr = Math.max(0, Number(rec.debit) || 0);
      const cr = Math.max(0, Number(rec.credit) || 0);
      return round2(dr > 0 ? dr : cr);
    }
    default:
      return round2(Math.max(0, Number(rec.amount || rec.openingBalance || rec.debit || rec.credit) || 0));
  }
}

/**
 * Computes compact display metrics for any session row set (used in the Sessions Log table).
 */
export function summarizeSessionSnapshot(tabId, rows = []) {
  const valid = (rows || []).filter(isLiveOpeningRecord);
  let completedItems = 0;
  let totalValue = 0;

  for (const r of valid) {
    const num = getRecordNumericValue(tabId, r);
    if (num > 0) {
      completedItems += 1;
      totalValue += num;
    }
  }

  return {
    totalItems: valid.length,
    completedItems,
    totalValue: round2(totalValue),
  };
}

/**
 * Option A — Cumulative Merge with Zero-as-Null Conflict Detection.
 *
 * Rules:
 *  - Zero / blank / null entries are treated as `null` (ignored).
 *  - If an entity/key is `0` in Session #1 and non-zero in Session #2, picks the non-zero value (NO conflict).
 *  - If an entity/key has NON-ZERO entries in 2+ sessions, reports a conflict and returns `ok: false`.
 */
export function detectAndMergeCumulativeSessions(tabId, sessions = [], isAr = true) {
  const activeSessions = (sessions || []).filter(
    (s) => s && s.status !== 'superseded' && !s.isDeleted
  );

  const byKey = new Map();
  const conflictMap = new Map();

  for (const ses of activeSessions) {
    const rows = Array.isArray(ses.rows) ? ses.rows : [];
    for (const rec of rows) {
      if (!isLiveOpeningRecord(rec)) continue;
      const val = getRecordNumericValue(tabId, rec);
      // ZERO IS TREATED AS NULL (uncounted / empty)
      if (val <= 0) continue;

      const key = resolveRecordIdentityKey(tabId, rec);
      if (!key) continue;

      const entryMeta = {
        sessionId: ses.id,
        sessionNumber: ses.sessionNumber || 1,
        sessionLabel: ses.sessionLabel || `Session #${ses.sessionNumber || 1}`,
        value: val,
        record: rec,
      };

      if (!byKey.has(key)) {
        byKey.set(key, entryMeta);
      } else {
        const prev = byKey.get(key);
        // Same session repeated row? Keep latest; different session = CONFLICT!
        if (prev.sessionId !== ses.id) {
          if (!conflictMap.has(key)) {
            conflictMap.set(key, {
              key,
              label: resolveRecordDisplayLabel(tabId, rec, isAr),
              entries: [prev],
            });
          }
          conflictMap.get(key).entries.push(entryMeta);
        } else {
          byKey.set(key, entryMeta);
        }
      }
    }
  }

  const conflicts = Array.from(conflictMap.values());
  if (conflicts.length > 0) {
    return {
      ok: false,
      conflicts,
      mergedRows: [],
    };
  }

  return {
    ok: true,
    conflicts: [],
    mergedRows: Array.from(byKey.values()).map((e) => e.record),
  };
}

/**
 * Builds a clean synthetic "Session #1 (Legacy)" wrapper for tabs that already
 * contain live `opening_balance_records` created before multi-session history existed.
 */
export function buildLegacySessionFromLiveRows(tabId, liveRows = [], tabSessionMeta = null) {
  const valid = (liveRows || []).filter(isLiveOpeningRecord);
  if (valid.length === 0) return null;

  const snapSum = summarizeSessionSnapshot(tabId, valid);
  return {
    id: `OBSES-LEGACY-${tabId}`,
    tabId,
    recordKind: SESSION_RECORD_KIND,
    isLegacySynthetic: true,
    sessionNumber: 1,
    sessionLabel: 'Session #1 (Legacy)',
    mergeMode: 'snapshot',
    status: tabSessionMeta?.status || 'in_progress',
    notes: '',
    rows: valid,
    summary: {
      ...snapSum,
      totalDebitEgp: Number(tabSessionMeta?.totalDebitEgp) || 0,
      totalCreditEgp: Number(tabSessionMeta?.totalCreditEgp) || 0,
    },
    createdByName: tabSessionMeta?.lastActiveUserName || '—',
    updatedByName: tabSessionMeta?.lastActiveUserName || '—',
    updatedAt: tabSessionMeta?.lastSavedAt || null,
    approvedByName: tabSessionMeta?.approvedByName || '',
    approvedAt: tabSessionMeta?.approvedAt || null,
    postedJeId: tabSessionMeta?.postedJeId || '',
  };
}

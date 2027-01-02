import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import HairlineEmptyState from '../HairlineEmptyState';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  GitBranch,
  Search,
  Filter,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Landmark,
  Coins,
  Briefcase,
  X,
  ArrowRight,
  RefreshCw,
  Check,
  RotateCcw,
  History,
  SlidersHorizontal,
  Lock,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import SearchableSelect from '../SearchableSelect';
import CopyableCode from '../CopyableCode';
import { isTabReadOnly } from '../../config/appArchitecture';
import { RowCommentButton } from '../comments';
import { useRecordDeepLinkTarget } from '../../hooks/useRecordDeepLinkTarget';
import { PRECONFIGURED_COA } from '../../utils/preconfiguredChartOfAccounts';
import {
  SUSPENSE_GL_CODE,
  SUSPENSE_GL_ACCOUNT,
  DEFAULT_COST_CENTERS,
  resolveEffectiveAccountingDate,
  hasPeriodOverride,
} from '../../utils/glRoutingHelpers';

const EXCLUDED_CONTROL_CODES = new Set(['1020101', '1020102']);

function formatMoney(v) {
  const n = Math.abs(Number(v) || 0);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortMonthLabel(ym, isAr) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) return ym || '—';
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleDateString(isAr ? 'ar-EG' : 'en-US', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function formatAuditTime(iso, isAr) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isAr ? 'ar-EG' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function GlRoutingHub({
  currentUser,
  effectivePermissions = {},
  onNavigateToAccounts,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { showToast } = useNotification();

  const isAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
  const isReadOnlyGlRouting = isTabReadOnly(effectivePermissions, 'gl_routing', currentUser);
  const tabActions = effectivePermissions?.actions?.gl_routing || {};
  const canRoute =
    isAdmin ||
    (!isReadOnlyGlRouting &&
      Boolean(
        tabActions.canRoute ||
        effectivePermissions?.actions?.['gl_routing.canRoute']
      ));
  const canChangePeriod =
    isAdmin ||
    (!isReadOnlyGlRouting &&
      Boolean(
        tabActions.canChangePeriod ||
        effectivePermissions?.actions?.['gl_routing.canChangePeriod']
      ));

  const [subView, setSubView] = useState('pending'); // 'pending' | 'all'
  const [sourceFilter, setSourceFilter] = useState('all');
  const [physicalMonthFilter, setPhysicalMonthFilter] = useState('');
  const [accountingMonthFilter, setAccountingMonthFilter] = useState('');
  const [glFilter, setGlFilter] = useState('');
  const [costCenterFilter, setCostCenterFilter] = useState('');
  const [overrideOnly, setOverrideOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [cashDocs, setCashDocs] = useState([]);
  const [bankDocs, setBankDocs] = useState([]);
  const [custodyDocs, setCustodyDocs] = useState([]);
  const [coaDocs, setCoaDocs] = useState([]);
  const [costCenterDocs, setCostCenterDocs] = useState([]);
  const [suppliersDocs, setSuppliersDocs] = useState([]);
  const [clientsDocs, setClientsDocs] = useState([]);
  const [employeesDocs, setEmployeesDocs] = useState([]);
  const [loading, setLoading] = useState(true);

  // Per-row inline drafts keyed by rowKey: { accountCode, subAccountId, costCenterId, accountingMonth }
  const [draftsByRow, setDraftsByRow] = useState({});
  const [savingRowKey, setSavingRowKey] = useState('');

  // Optional detail modal (with notes) & audit trail modal
  const [routingRow, setRoutingRow] = useState(null);
  const [targetAccountCode, setTargetAccountCode] = useState('');
  const [targetSubAccountId, setTargetSubAccountId] = useState('');
  const [targetCostCenterId, setTargetCostCenterId] = useState('');
  const [targetAccountingMonth, setTargetAccountingMonth] = useState('');
  const [routingNotes, setRoutingNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [historyRow, setHistoryRow] = useState(null);

  useEffect(() => {
    let mounted = true;
    const done = { c: false, b: false, u: false, a: false };
    const markDone = (k) => {
      done[k] = true;
      if (mounted && done.c && done.b && done.u && done.a) setLoading(false);
    };

    const unsubCash = onSnapshot(
      collection(db, 'cash_transactions'),
      (snap) => {
        if (!mounted) return;
        setCashDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markDone('c');
      },
      () => markDone('c')
    );

    const unsubBank = onSnapshot(
      collection(db, 'bank_transactions'),
      (snap) => {
        if (!mounted) return;
        setBankDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markDone('b');
      },
      () => markDone('b')
    );

    const unsubCustody = onSnapshot(
      collection(db, 'custodies_and_advances'),
      (snap) => {
        if (!mounted) return;
        setCustodyDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markDone('u');
      },
      () => markDone('u')
    );

    const unsubCoa = onSnapshot(
      collection(db, 'chart_of_accounts'),
      (snap) => {
        if (!mounted) return;
        setCoaDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markDone('a');
      },
      () => markDone('a')
    );

    const unsubCc = onSnapshot(
      collection(db, 'cost_centers'),
      (snap) => {
        if (!mounted) return;
        setCostCenterDocs(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((c) => !c.isDeleted && c.isActive !== false)
        );
      },
      () => {}
    );

    const unsubSup = onSnapshot(
      collection(db, 'suppliers'),
      (snap) => {
        if (!mounted) return;
        setSuppliersDocs(
          snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((s) => !s.isDeleted)
        );
      },
      () => {}
    );

    const unsubCli = onSnapshot(
      collection(db, 'clients'),
      (snap) => {
        if (!mounted) return;
        setClientsDocs(
          snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.isDeleted)
        );
      },
      () => {}
    );

    const unsubEmp = onSnapshot(
      collection(db, 'employees'),
      (snap) => {
        if (!mounted) return;
        setEmployeesDocs(
          snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((e) => !e.isDeleted)
        );
      },
      () => {}
    );

    return () => {
      mounted = false;
      unsubCash();
      unsubBank();
      unsubCustody();
      unsubCoa();
      unsubCc();
      unsubSup();
      unsubCli();
      unsubEmp();
    };
  }, []);

  const mergedCoa = useMemo(() => {
    const map = new Map();
    for (const acc of PRECONFIGURED_COA) {
      map.set(String(acc.code), acc);
    }
    for (const acc of coaDocs) {
      const code = String(acc.code || acc.id || '').trim();
      if (code) map.set(code, { ...(map.get(code) || {}), ...acc, code });
    }
    if (!map.has(SUSPENSE_GL_CODE)) {
      map.set(SUSPENSE_GL_CODE, SUSPENSE_GL_ACCOUNT);
    }
    return Array.from(map.values())
      .filter((a) => a.isActive !== false && a.accountType !== 'header')
      .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  }, [coaDocs]);

  const coaByCode = useMemo(() => {
    const m = new Map();
    for (const a of mergedCoa) m.set(String(a.code), a);
    return m;
  }, [mergedCoa]);

  const coaSelectOptions = useMemo(() => {
    return mergedCoa
      .filter((a) => {
        const code = String(a.code || '');
        if (EXCLUDED_CONTROL_CODES.has(code)) return false;
        return (
          a.type === 'sub' ||
          a.accountType === 'sub' ||
          String(a.level) === '4' ||
          String(a.level) === '5' ||
          code === SUSPENSE_GL_CODE
        );
      })
      .map((a) => ({
        value: String(a.code),
        label: `${isAr ? a.nameAr || a.nameEn : a.nameEn || a.nameAr} — ${a.code}`,
        searchText: `${a.code} ${a.nameAr || ''} ${a.nameEn || ''}`,
      }));
  }, [mergedCoa, isAr]);

  const costCenterList = useMemo(() => {
    const map = new Map();
    for (const cc of DEFAULT_COST_CENTERS) map.set(cc.id, cc);
    for (const cc of costCenterDocs) {
      const id = String(cc.id || cc.code || '').trim();
      if (id) map.set(id, { ...(map.get(id) || {}), ...cc, id });
    }
    return Array.from(map.values());
  }, [costCenterDocs]);

  const costCenterOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'بدون مركز' : 'None', searchText: 'none' },
      ...costCenterList.map((cc) => ({
        value: cc.id,
        label: isAr ? cc.nameAr || cc.nameEn || cc.id : cc.nameEn || cc.nameAr || cc.id,
        searchText: `${cc.id} ${cc.nameAr || ''} ${cc.nameEn || ''}`,
      })),
    ];
  }, [costCenterList, isAr]);

  // Smart sub-account/subledger options based on selected GL account
  const getSubLedgerOptions = (accountCode) => {
    const acct = coaByCode.get(String(accountCode || ''));
    if (!acct) return [];
    const customSubs = Array.isArray(acct.subAccounts) ? acct.subAccounts : [];
    if (customSubs.length > 0) {
      return customSubs.map((sa) => ({
        value: String(sa.id || sa.code || sa.nameAr || ''),
        label: isAr ? sa.nameAr || sa.nameEn || sa.code : sa.nameEn || sa.nameAr || sa.code,
        searchText: `${sa.code || ''} ${sa.nameAr || ''} ${sa.nameEn || ''}`,
      }));
    }
    const subType = String(acct.subType || acct.subledgerType || '').toLowerCase();
    const code = String(acct.code || '');
    if (subType === 'supplier' || code.startsWith('2020101') || code.startsWith('2020102') || code === '1020407') {
      return suppliersDocs.map((s) => ({
        value: s.id,
        label: isAr ? s.nameAr || s.name || s.id : s.nameEn || s.name || s.id,
        searchText: `${s.id} ${s.nameAr || ''} ${s.name || ''}`,
      }));
    }
    if (subType === 'client' || code.startsWith('1020301') || code === '2020205') {
      return clientsDocs.map((c) => ({
        value: c.id,
        label: isAr ? c.tradeNameAr || c.nameAr || c.name || c.id : c.tradeNameEn || c.nameEn || c.name || c.id,
        searchText: `${c.id} ${c.tradeNameAr || ''} ${c.name || ''}`,
      }));
    }
    if (subType === 'worker' || code === '1020401' || code === '2020305') {
      return employeesDocs.map((e) => ({
        value: e.id,
        label: isAr ? e.nameAr || e.fullNameAr || e.name || e.id : e.nameEn || e.fullNameEn || e.name || e.id,
        searchText: `${e.id} ${e.employeeCode || ''} ${e.nameAr || ''} ${e.nameEn || ''}`,
      }));
    }
    return [];
  };

  const normalizedRows = useMemo(() => {
    const rows = [];

    // 1. Cash Vouchers
    for (const tx of cashDocs) {
      if (tx.status === 'reversed' || tx.status === 'cancelled' || tx.status === 'draft' || tx.isDeleted) continue;
      if (tx.glHandledByBankTx === true || tx.glHandledByCustodyJe === true) continue;
      if (tx.type === 'safe_transfer' || tx.type === 'change_exchange') continue;
      const physDate = String(tx.date || tx.createdAt || '').slice(0, 10);
      const acctMonth = String(tx.accountingMonth || physDate.slice(0, 7)).slice(0, 7);
      const code = String(tx.mainAccount || '').trim() || SUSPENSE_GL_CODE;
      const isPending = tx.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
      const acctMeta = coaByCode.get(code);
      const rawAmt = Number(tx.amountInEGP ?? tx.amount) || 0;
      const signedAmount = (tx.direction || 'out') === 'out' ? -Math.abs(rawAmt) : Math.abs(rawAmt);
      const isBankSource = Boolean(
        tx.isBank || String(tx.safeId || '').startsWith('BANK-') || tx.bankAccountId
      );
      const isUnlinkedLegacyBankTx = isBankSource && !tx.linkedBankTxId;
      rows.push({
        rowKey: `cash:${tx.id}`,
        sourceType: 'cash_voucher',
        isBankSource,
        isUnlinkedLegacyBankTx,
        docId: tx.id,
        settlementId: '',
        lineIndex: null,
        reference: tx.voucherNumber || tx.id,
        sourceName: tx.safeNameAr || tx.bankAccountNameAr || tx.safeId || '—',
        partyName: tx.subAccountName || tx.subAccountId || tx.counterpartyName || '',
        statement: tx.description || '',
        amount: signedAmount,
        direction: signedAmount < 0 ? 'out' : 'in',
        currency: tx.currency || 'EGP',
        physicalDate: physDate,
        accountingMonth: acctMonth,
        effectiveAccountingDate: tx.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
        accountCode: code,
        accountName: isAr ? tx.mainAccountAr || acctMeta?.nameAr || code : acctMeta?.nameEn || tx.mainAccountAr || code,
        subAccountId: tx.subAccountId || '',
        subAccountName: tx.subAccountName || '',
        costCenterId: tx.costCenterId || '',
        costCenterName: tx.costCenterName || '',
        glRoutedBy: tx.glRoutedBy || '',
        glRoutedAt: tx.glRoutedAt || '',
        glRoutingNotes: tx.glRoutingNotes || '',
        glRoutingHistory: Array.isArray(tx.glRoutingHistory) ? tx.glRoutingHistory : [],
        isPending,
      });
    }

    // 2. Bank Transactions
    for (const tx of bankDocs) {
      if (tx.isDeleted || tx.isReversed || tx.status === 'reversed' || tx.linkKind === 'own_mirror') continue;
      if (tx.glHandledByCustodyJe === true) continue;
      if (tx.toOwnAccountId) continue;
      const physDate = String(tx.valueDate || tx.postingDate || tx.createdAt || '').slice(0, 10);
      const acctMonth = String(tx.accountingMonth || physDate.slice(0, 7)).slice(0, 7);
      const code = String(tx.counterAccountCode || '').trim() || SUSPENSE_GL_CODE;
      const isPending = tx.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
      const acctMeta = coaByCode.get(code);
      const isIn = (Number(tx.debit) || 0) > 0;
      const absAmt = Math.max(Number(tx.debit) || 0, Number(tx.credit) || 0);
      const signedAmount = isIn ? Math.abs(absAmt) : -Math.abs(absAmt);
      rows.push({
        rowKey: `bank:${tx.id}`,
        sourceType: 'bank_tx',
        docId: tx.id,
        settlementId: '',
        lineIndex: null,
        reference: tx.chequeSerial ? `${tx.id} · CHQ ${tx.chequeSerial}` : tx.id,
        sourceName: tx.bankAccountNameAr || tx.bankAccountNameEn || tx.bankAccountId || '—',
        partyName: tx.partnerName || tx.payeeDisplayName || '',
        statement: tx.description || '',
        amount: signedAmount,
        direction: isIn ? 'in' : 'out',
        currency: tx.currency || 'EGP',
        physicalDate: physDate,
        accountingMonth: acctMonth,
        effectiveAccountingDate: tx.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
        accountCode: code,
        accountName: isAr ? tx.counterAccountNameAr || acctMeta?.nameAr || code : acctMeta?.nameEn || tx.counterAccountNameAr || code,
        subAccountId: tx.subAccountId || tx.partnerId || '',
        subAccountName: tx.subAccountName || tx.partnerName || '',
        costCenterId: tx.costCenterId || '',
        costCenterName: tx.costCenterName || '',
        glRoutedBy: tx.glRoutedBy || '',
        glRoutedAt: tx.glRoutedAt || '',
        glRoutingNotes: tx.glRoutingNotes || '',
        glRoutingHistory: Array.isArray(tx.glRoutingHistory) ? tx.glRoutingHistory : [],
        isPending,
      });
    }

    // 3. Custody Expense Settlements (per bill line)
    for (const c of custodyDocs) {
      if (c.isDeleted) continue;
      const settlements = Array.isArray(c.settlements) ? c.settlements : [];
      settlements.forEach((s) => {
        if (s.type !== 'settlement_expense') return;
        const physDate = String(s.date || c.issuedAt || '').slice(0, 10);
        const acctMonth = String(s.accountingMonth || physDate.slice(0, 7)).slice(0, 7);
        const settleHistory = Array.isArray(s.glRoutingHistory) ? s.glRoutingHistory : [];
        const items = Array.isArray(s.items) ? s.items : [];
        if (items.length === 0) {
          const code = String(s.accountCode || '').trim() || SUSPENSE_GL_CODE;
          const isPending = s.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
          const acctMeta = coaByCode.get(code);
          rows.push({
            rowKey: `cset:${c.id}:${s.settlementId}:0`,
            sourceType: 'custody_settlement',
            docId: c.id,
            settlementId: s.settlementId,
            lineIndex: null,
            reference: `${c.id} / ${s.settlementId}`,
            sourceName: isAr ? 'تسوية عهدة' : 'Custody Settle',
            partyName: c.workerName || c.workerId || '',
            statement: s.notes || '',
            amount: -Math.abs(Number(s.amount) || 0),
            direction: 'out',
            currency: 'EGP',
            physicalDate: physDate,
            accountingMonth: acctMonth,
            effectiveAccountingDate: s.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
            accountCode: code,
            accountName: isAr ? acctMeta?.nameAr || code : acctMeta?.nameEn || acctMeta?.nameAr || code,
            subAccountId: '',
            subAccountName: '',
            costCenterId: s.costCenterId || '',
            costCenterName: s.costCenterName || '',
            glRoutedBy: s.glRoutedBy || '',
            glRoutedAt: s.glRoutedAt || '',
            glRoutingNotes: s.glRoutingNotes || '',
            glRoutingHistory: settleHistory,
            isPending,
          });
        } else {
          items.forEach((it, idx) => {
            const code = String(it.accountCode || '').trim() || SUSPENSE_GL_CODE;
            const isPending = it.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
            const acctMeta = coaByCode.get(code);
            rows.push({
              rowKey: `cset:${c.id}:${s.settlementId}:${idx}`,
              sourceType: 'custody_settlement',
              docId: c.id,
              settlementId: s.settlementId,
              lineIndex: idx,
              reference: `${c.id} / #${idx + 1}`,
              sourceName: isAr ? 'تسوية عهدة' : 'Custody Settle',
              partyName: c.workerName || c.workerId || '',
              statement: it.description || s.notes || '',
              amount: -Math.abs(Number(it.amount) || 0),
              direction: 'out',
              currency: 'EGP',
              physicalDate: physDate,
              accountingMonth: acctMonth,
              effectiveAccountingDate: s.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
              accountCode: code,
              accountName: isAr ? it.accountNameAr || acctMeta?.nameAr || code : acctMeta?.nameEn || it.accountNameAr || code,
              subAccountId: it.subAccountId || '',
              subAccountName: it.subAccountName || '',
              costCenterId: it.costCenterId || '',
              costCenterName: it.costCenterName || '',
              glRoutedBy: s.glRoutedBy || '',
              glRoutedAt: s.glRoutedAt || '',
              glRoutingNotes: s.glRoutingNotes || '',
              glRoutingHistory: settleHistory.filter(
                (h) => h.lineIndex === null || h.lineIndex === undefined || h.lineIndex === idx
              ),
              isPending,
            });
          });
        }
      });
    }

    return rows.sort((a, b) => String(b.physicalDate).localeCompare(String(a.physicalDate)));
  }, [cashDocs, bankDocs, custodyDocs, coaByCode, isAr]);

  const pendingCount = useMemo(() => normalizedRows.filter((r) => r.isPending).length, [normalizedRows]);

  useRecordDeepLinkTarget({
    routeTabId: 'gl_routing',
    loading,
    hasRecord: (id) => normalizedRows.some((r) => r.rowKey === id),
    onSubTabChange: (sub) => {
      if (sub === 'pending' || sub === 'all') setSubView(sub);
    },
    onRevealRecord: (id) => {
      const target = normalizedRows.find((r) => r.rowKey === id);
      const hadFilters = Boolean(
        searchQuery.trim() ||
          sourceFilter !== 'all' ||
          physicalMonthFilter ||
          accountingMonthFilter ||
          glFilter ||
          costCenterFilter ||
          overrideOnly ||
          (target && !target.isPending && subView === 'pending')
      );
      if (target && !target.isPending) setSubView('all');
      setSourceFilter('all');
      setPhysicalMonthFilter('');
      setAccountingMonthFilter('');
      setGlFilter('');
      setCostCenterFilter('');
      setOverrideOnly(false);
      setSearchQuery('');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار القيد' : 'Filters cleared to show the target entry', 'info');
      }
    },
    onNotFound: (id) => {
      showToast?.(isAr ? `السجل (${id}) غير موجود في التوجيه المحاسبي` : `Record (${id}) was not found in GL Routing`, 'warning');
    },
  });
  const overrideCount = useMemo(
    () => normalizedRows.filter((r) => hasPeriodOverride(r.physicalDate, r.accountingMonth)).length,
    [normalizedRows]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedRows.filter((r) => {
      if (subView === 'pending' && !r.isPending) return false;
      if (sourceFilter !== 'all') {
        if (sourceFilter === 'bank_tx') {
          if (r.sourceType !== 'bank_tx' && !r.isBankSource) return false;
        } else if (sourceFilter === 'cash_voucher') {
          if (r.sourceType !== 'cash_voucher' || r.isBankSource) return false;
        } else if (r.sourceType !== sourceFilter) {
          return false;
        }
      }
      if (physicalMonthFilter && !r.physicalDate.startsWith(physicalMonthFilter)) return false;
      if (accountingMonthFilter && r.accountingMonth !== accountingMonthFilter) return false;
      if (glFilter && r.accountCode !== glFilter) return false;
      if (costCenterFilter && r.costCenterId !== costCenterFilter) return false;
      if (overrideOnly && !hasPeriodOverride(r.physicalDate, r.accountingMonth)) return false;
      if (q) {
        const hay = `${r.reference} ${r.sourceName} ${r.partyName} ${r.statement} ${r.accountCode} ${r.accountName} ${r.costCenterName || ''} ${r.costCenterId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [normalizedRows, subView, sourceFilter, physicalMonthFilter, accountingMonthFilter, glFilter, costCenterFilter, overrideOnly, searchQuery]);

  // Inline draft helpers
  const getDraft = (row) => {
    return (
      draftsByRow[row.rowKey] || {
        accountCode: row.accountCode,
        subAccountId: row.subAccountId || '',
        costCenterId: row.costCenterId || '',
        accountingMonth: row.accountingMonth || row.physicalDate.slice(0, 7),
      }
    );
  };

  const updateDraft = (row, patch) => {
    setDraftsByRow((prev) => {
      const base = prev[row.rowKey] || {
        accountCode: row.accountCode,
        subAccountId: row.subAccountId || '',
        costCenterId: row.costCenterId || '',
        accountingMonth: row.accountingMonth || row.physicalDate.slice(0, 7),
      };
      return { ...prev, [row.rowKey]: { ...base, ...patch } };
    });
  };

  const clearDraft = (rowKey) => {
    setDraftsByRow((prev) => {
      if (!prev[rowKey]) return prev;
      const next = { ...prev };
      delete next[rowKey];
      return next;
    });
  };

  const isRowDirty = (row) => {
    const d = draftsByRow[row.rowKey];
    if (!d) return false;
    return (
      d.accountCode !== row.accountCode ||
      (d.subAccountId || '') !== (row.subAccountId || '') ||
      (d.costCenterId || '') !== (row.costCenterId || '') ||
      (d.accountingMonth || '') !== (row.accountingMonth || '')
    );
  };

  const submitRoute = async (row, payload) => {
    const acct = coaByCode.get(payload.accountCode);
    const subOpts = getSubLedgerOptions(payload.accountCode);
    const subOpt = subOpts.find((o) => o.value === payload.subAccountId);
    const ccObj = costCenterList.find((c) => c.id === payload.costCenterId);

    const fn = httpsCallable(functions, 'financeRouteTransactionGl');
    await fn({
      sourceType: row.sourceType,
      docId: row.docId,
      settlementId: row.settlementId || '',
      lineIndex: row.lineIndex,
      accountCode: payload.accountCode,
      accountNameAr: acct?.nameAr || acct?.nameEn || payload.accountCode,
      parentAccountCode: acct?.parentCode || null,
      subAccountId: payload.subAccountId || null,
      subAccountName: subOpt?.label || '',
      costCenterId: payload.costCenterId || '',
      costCenterName: ccObj ? (isAr ? ccObj.nameAr || ccObj.nameEn : ccObj.nameEn || ccObj.nameAr) : '',
      accountingMonth: payload.accountingMonth,
      notes: (payload.notes || '').trim(),
      currentUser: {
        id: currentUser?.id || currentUser?.uid || '',
        name: currentUser?.name || currentUser?.nameAr || '',
      },
    });
  };

  const handleInlineSave = async (row) => {
    const draft = getDraft(row);
    if (!draft.accountCode) {
      showToast(isAr ? 'يرجى اختيار الحساب المحاسبي (GL).' : 'Please select a GL account.', 'warning');
      return;
    }
    setSavingRowKey(row.rowKey);
    try {
      await submitRoute(row, { ...draft, notes: isAr ? 'تعديل مباشر من جدول التوجيه' : 'Inline routing update' });
      clearDraft(row.rowKey);
      showToast(
        isAr ? `تم حفظ توجيه (${row.reference}) وتحديث القيد.` : `Saved routing for ${row.reference}.`,
        'success'
      );
    } catch (err) {
      console.error('Inline route save error:', err);
      showToast(err?.message || (isAr ? 'تعذر حفظ التعديل.' : 'Failed to save routing.'), 'error');
    } finally {
      setSavingRowKey('');
    }
  };

  // Optional detail modal
  const openRouteModal = (row) => {
    const d = getDraft(row);
    setRoutingRow(row);
    setTargetAccountCode(d.accountCode === SUSPENSE_GL_CODE ? '' : d.accountCode);
    setTargetSubAccountId(d.subAccountId || '');
    setTargetCostCenterId(d.costCenterId || '');
    setTargetAccountingMonth(d.accountingMonth || row.physicalDate.slice(0, 7));
    setRoutingNotes(row.glRoutingNotes || '');
  };

  const handleSaveModalRouting = async (e) => {
    e.preventDefault();
    if (!routingRow) return;
    if (!targetAccountCode) {
      showToast(isAr ? 'يرجى اختيار الحساب المحاسبي (GL).' : 'Please select a GL account.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await submitRoute(routingRow, {
        accountCode: targetAccountCode,
        subAccountId: targetSubAccountId,
        costCenterId: targetCostCenterId,
        accountingMonth: targetAccountingMonth,
        notes: routingNotes,
      });
      clearDraft(routingRow.rowKey);
      showToast(
        isAr ? 'تم توجيه الحساب وتحديث القيد المحاسبي بنجاح.' : 'GL routing & journal entry updated successfully.',
        'success'
      );
      setRoutingRow(null);
    } catch (err) {
      console.error('financeRouteTransactionGl error:', err);
      showToast(err?.message || (isAr ? 'تعذر حفظ التوجيه المحاسبي.' : 'Failed to save GL routing.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const modalSubOptions = useMemo(
    () => getSubLedgerOptions(targetAccountCode),
    [targetAccountCode, coaByCode, suppliersDocs, clientsDocs, employeesDocs, isAr]
  );

  const previewEffectiveDate = useMemo(() => {
    if (!routingRow) return '';
    return resolveEffectiveAccountingDate(routingRow.physicalDate, targetAccountingMonth);
  }, [routingRow, targetAccountingMonth]);

  const sourceBadge = (sourceType, isBankSource = false) => {
    if (sourceType === 'bank_tx' || isBankSource) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
          <Landmark className="w-3 h-3" />
          {isAr ? 'بنك' : 'Bank'}
        </span>
      );
    }
    if (sourceType === 'custody_settlement') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <Briefcase className="w-3 h-3" />
          {isAr ? 'تسوية عهدة' : 'Custody'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <Coins className="w-3 h-3" />
        {isAr ? 'خزينة' : 'Cash'}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setSubView('pending')}
          className={`text-start p-4 rounded-2xl border transition cursor-pointer ${
            subView === 'pending'
              ? 'bg-amber-50/80 border-amber-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold text-slate-600"
              title={isAr ? 'بانتظار التوجيه على حساب معلق (1020499)' : 'Pending GL Routing on suspense account (1020499)'}
            >
              {isAr ? 'بانتظار التوجيه' : 'Pending Routing'}
            </span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1 text-2xl font-black text-amber-700 tabular-nums">{pendingCount}</div>
        </button>

        <button
          type="button"
          onClick={() => setSubView('all')}
          className={`text-start p-4 rounded-2xl border transition cursor-pointer ${
            subView === 'all'
              ? 'bg-blue-50/80 border-blue-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-blue-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold text-slate-600"
              title={isAr ? 'إجمالي المعاملات القابلة للتوجيه المحاسبي' : 'Total routable transactions'}
            >
              {isAr ? 'إجمالي المعاملات' : 'Total Transactions'}
            </span>
            <GitBranch className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-1 text-2xl font-black text-slate-900 tabular-nums">{normalizedRows.length}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('all');
            setOverrideOnly((v) => !v);
          }}
          className={`text-start p-4 rounded-2xl border transition cursor-pointer ${
            overrideOnly
              ? 'bg-indigo-50/80 border-indigo-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-indigo-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold text-slate-600"
              title={isAr ? 'معاملات بشهر محاسبي مُعدّل عن الشهر الفعلي' : 'Transactions with shifted accounting month'}
            >
              {isAr ? 'فترة مُعدّلة' : 'Period Shifted'}
            </span>
            <Calendar className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-1 text-2xl font-black text-indigo-700 tabular-nums">{overrideCount}</div>
        </button>
      </div>

      {/* Sub-view Switcher & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setSubView('pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                subView === 'pending' ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {isAr ? 'قيد الانتظار' : 'Pending'}
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${subView === 'pending' ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-800'}`}>
                {pendingCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                subView === 'all' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isAr ? 'الكل' : 'All'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span
              className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 font-semibold"
              title={isAr ? 'الطرف النقدي/البنكي ثابت لحماية التسويات' : 'Treasury leg locked to protect reconciliations'}
            >
              <Lock className="w-3 h-3" />
              {isAr ? 'الطرف النقدي مقفل' : 'Treasury Locked'}
            </span>
            {onNavigateToAccounts && (
              <button
                type="button"
                onClick={onNavigateToAccounts}
                title={isAr ? 'فتح دليل الحسابات وميزان المراجعة' : 'Open Chart of Accounts & Trial Balance'}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {isAr ? 'دليل الحسابات' : 'COA & Balance'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5">
          <div className="relative md:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'بحث بالبيان أو الكود...' : 'Search ref, party, or GL...'}
              className="w-full ps-9 pe-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-blue-400 outline-none"
            />
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white outline-none"
          >
            <option value="all">{isAr ? 'كل المصادر' : 'All Sources'}</option>
            <option value="cash_voucher">{isAr ? 'الخزائن' : 'Cash'}</option>
            <option value="bank_tx">{isAr ? 'البنوك' : 'Bank'}</option>
            <option value="custody_settlement">{isAr ? 'العهد' : 'Custody'}</option>
          </select>

          <input
            type="month"
            value={physicalMonthFilter}
            onChange={(e) => setPhysicalMonthFilter(e.target.value)}
            title={isAr ? 'الشهر الفعلي للحركة' : 'Physical Cash/Value Month'}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white outline-none"
          />

          <input
            type="month"
            value={accountingMonthFilter}
            onChange={(e) => setAccountingMonthFilter(e.target.value)}
            title={isAr ? 'الشهر المحاسبي المخصص' : 'Assigned Accounting Month'}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white outline-none"
          />

          <select
            value={costCenterFilter}
            onChange={(e) => setCostCenterFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white outline-none"
          >
            <option value="">{isAr ? 'كل المراكز' : 'All Centers'}</option>
            {costCenterList.map((cc) => (
              <option key={cc.id} value={cc.id}>
                {isAr ? cc.nameAr || cc.nameEn : cc.nameEn || cc.nameAr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setSourceFilter('all');
              setPhysicalMonthFilter('');
              setAccountingMonthFilter('');
              setGlFilter('');
              setCostCenterFilter('');
              setOverrideOnly(false);
              setSearchQuery('');
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center justify-center gap-1 cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            {isAr ? 'إعادة ضبط' : 'Reset'}
          </button>
        </div>
      </div>

      {/* Inline Editable Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="text-start py-3 px-3 font-bold min-w-[210px]" title={isAr ? 'البيان / المصدر والمرجع' : 'Statement, source & reference'}>{isAr ? 'البيان' : 'Statement'}</th>
                <th className="text-start py-3 px-3 font-bold min-w-[140px]" title={isAr ? 'التاريخ الفعلي / شهر الاستحقاق' : 'Physical date / Accounting month'}>{isAr ? 'التاريخ' : 'Dates'}</th>
                <th className="text-start py-3 px-3 font-bold min-w-[250px]" title={isAr ? 'الحساب المحاسبي / الفرعي' : 'GL Account / Subledger'}>{isAr ? 'الحساب' : 'GL Account'}</th>
                <th className="text-start py-3 px-3 font-bold min-w-[165px]">{isAr ? 'مركز التكلفة' : 'Cost Center'}</th>
                <th className="text-end py-3 px-3 font-bold whitespace-nowrap">{isAr ? 'المبلغ' : 'Amount'}</th>
                <th className="text-center py-3 px-3 font-bold whitespace-nowrap" title={isAr ? 'حفظ / سجل التدقيق' : 'Save / Audit Trail'}>{isAr ? 'إجراء' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-400" />
                    {isAr ? 'جاري التحميل...' : 'Loading...'}
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={
                        subView === 'pending'
                          ? (isAr ? 'لا توجد معاملات معلقة' : 'No pending items')
                          : (isAr ? 'لا توجد نتائج مطابقة' : 'No matching results')
                      }
                      subtitle={
                        subView === 'pending'
                          ? (isAr ? 'لا توجد معاملات معلقة بانتظار التوجيه' : 'No pending unclassified transactions')
                          : (isAr ? 'لا توجد معاملات مطابقة للفلاتر الحالية' : 'No transactions match the active filters')
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const draft = getDraft(row);
                  const dirty = isRowDirty(row);
                  const isSavingRow = savingRowKey === row.rowKey;
                  const isShifted = hasPeriodOverride(row.physicalDate, draft.accountingMonth);
                  const subOpts = getSubLedgerOptions(draft.accountCode);
                  const isNegative = Number(row.amount) < 0;

                  return (
                    <tr
                      key={row.rowKey}
                      data-row-id={row.rowKey}
                      data-comment-doc={row.rowKey}
                      data-comment-number={row.reference}
                      data-comment-tab="gl_routing"
                      data-comment-module="finance"
                      className={`transition align-top ${
                        dirty
                          ? 'bg-amber-50/70'
                          : row.isPending
                            ? 'bg-amber-50/25 hover:bg-amber-50/45'
                            : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Statement & Source */}
                      <td className="py-3 px-3 max-w-[260px]">
                        <div className="font-bold text-slate-900 leading-snug">
                          {row.statement || (isAr ? 'بدون بيان' : 'No statement')}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <CopyableCode code={row.reference} />
                          {sourceBadge(row.sourceType, row.isBankSource)}
                          {row.isUnlinkedLegacyBankTx && (
                            <span
                              title={
                                isAr
                                  ? 'حركة بنكية قديمة سُجلت قبل ربط سجل البنك تلقائياً — غير مدرجة في سجل الحركات البنكية'
                                  : 'Legacy bank-sourced voucher created before automatic Bank Ledger sync — missing bank_transactions row'
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-300"
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              {isAr ? 'غير مرتبط' : 'Unlinked'}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                          <Lock className="w-2.5 h-2.5 opacity-60 shrink-0" />
                          <span>{row.sourceName}</span>
                          {row.partyName && <span>· {row.partyName}</span>}
                        </div>
                      </td>

                      {/* Physical Date & Inline Accounting Month */}
                      <td className="py-3 px-3 whitespace-nowrap space-y-1.5">
                        <div className="font-mono text-[11px] text-slate-700">{row.physicalDate || '—'}</div>
                        <input
                          type="month"
                          value={draft.accountingMonth}
                          disabled={!canRoute || !canChangePeriod || isSavingRow}
                          onChange={(e) => updateDraft(row, { accountingMonth: e.target.value })}
                          className="w-[132px] px-2 py-1 text-[11px] font-mono rounded-lg border border-slate-200 bg-white disabled:bg-slate-100 outline-none focus:border-indigo-400"
                        />
                        {isShifted && (
                          <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            <Calendar className="w-2.5 h-2.5" />
                            {shortMonthLabel(row.physicalDate.slice(0, 7), isAr)}
                            <ArrowRight className="w-2.5 h-2.5" />
                            {shortMonthLabel(draft.accountingMonth, isAr)}
                          </div>
                        )}
                      </td>

                      {/* Inline GL Account + Smart Subledger */}
                      <td className="py-3 px-3 space-y-1.5 min-w-[250px]">
                        {canRoute ? (
                          <SearchableSelect
                            options={coaSelectOptions}
                            value={draft.accountCode}
                            disabled={isSavingRow}
                            onChange={(val) =>
                              updateDraft(row, {
                                accountCode: val || SUSPENSE_GL_CODE,
                                subAccountId: '',
                              })
                            }
                            placeholder={isAr ? 'اختر الحساب المحاسبي...' : 'Select GL Account...'}
                            isAr={isAr}
                            allowWrap
                          />
                        ) : (
                          <div className="font-semibold text-slate-900">{row.accountName}</div>
                        )}

                        {draft.accountCode === SUSPENSE_GL_CODE && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold"
                            title={isAr ? 'معلق بانتظار التوجيه (1020499)' : 'Pending GL Classification (1020499)'}
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {isAr ? 'معلق (1020499)' : 'Suspense (1020499)'}
                          </span>
                        )}

                        {canRoute && subOpts.length > 0 && (
                          <SearchableSelect
                            options={[
                              { value: '', label: isAr ? 'بدون فرعي' : 'None', searchText: 'none' },
                              ...subOpts,
                            ]}
                            value={draft.subAccountId || ''}
                            disabled={isSavingRow}
                            onChange={(val) => updateDraft(row, { subAccountId: val || '' })}
                            placeholder={isAr ? 'الحساب المساعد...' : 'Subledger...'}
                            isAr={isAr}
                            allowWrap
                          />
                        )}
                      </td>

                      {/* Inline Cost Center */}
                      <td className="py-3 px-3 min-w-[165px]">
                        {canRoute ? (
                          <SearchableSelect
                            options={costCenterOptions}
                            value={draft.costCenterId || ''}
                            disabled={isSavingRow}
                            onChange={(val) => updateDraft(row, { costCenterId: val || '' })}
                            placeholder={isAr ? 'مركز التكلفة...' : 'Cost Center...'}
                            isAr={isAr}
                            allowWrap
                          />
                        ) : (
                          <span className="text-[11px] text-slate-600">{row.costCenterName || row.costCenterId || '—'}</span>
                        )}
                      </td>

                      {/* Amount (Negative / Outflow strictly RED) */}
                      <td className="py-3 px-3 text-end whitespace-nowrap">
                        <span
                          className={`font-black tabular-nums ${
                            isNegative ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {isNegative ? '-' : '+'}{formatMoney(row.amount)}
                        </span>
                        <span className="text-[10px] text-slate-500 ms-1">{row.currency}</span>
                      </td>

                      {/* Inline Save / Reset / Audit / Detail Modal */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {dirty && canRoute && (
                            <>
                              <button
                                type="button"
                                disabled={isSavingRow}
                                onClick={() => handleInlineSave(row)}
                                title={isAr ? 'حفظ التغييرات وتحديث القيد' : 'Save & Update JE'}
                                className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 cursor-pointer"
                              >
                                {isSavingRow ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                disabled={isSavingRow}
                                onClick={() => clearDraft(row.rowKey)}
                                title={isAr ? 'تراجع عن التعديل' : 'Discard changes'}
                                className="p-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <RowCommentButton
                            docId={row.rowKey}
                            docNumber={row.reference}
                            tab="gl_routing"
                            module="finance"
                            subTab={subView}
                          />
                          <button
                            type="button"
                            onClick={() => setHistoryRow(row)}
                            title={isAr ? 'سجل التعديلات والتدقيق (Audit Trail)' : 'Routing Audit Trail'}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition ${
                              row.glRoutingHistory.length > 0
                                ? 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                                : 'bg-white border-slate-200 text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            <History className="w-3 h-3" />
                            <span>{row.glRoutingHistory.length}</span>
                          </button>
                          {canRoute && (
                            <button
                              type="button"
                              onClick={() => openRouteModal(row)}
                              title={isAr ? 'توجيه مع ملاحظات وتفاصيل' : 'Route with notes & details'}
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail Modal */}
      {historyRow &&
        createPortal(
          <div className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                    <History className="w-5 h-5" />
                  </div>
                  <div>
                    <h3
                      className="text-sm font-black text-slate-900"
                      title={isAr ? 'سجل تدقيق التوجيه المحاسبي' : 'GL Routing Audit Trail'}
                    >
                      {isAr ? 'سجل التدقيق' : 'Audit Trail'}
                    </h3>
                    <CopyableCode code={historyRow.reference} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryRow(null)}
                  className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto flex-1 space-y-3">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                  <div className="font-bold text-slate-900">{historyRow.statement || '—'}</div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span>{historyRow.sourceName}</span>
                    <span className={`font-black tabular-nums ${historyRow.amount < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {historyRow.amount < 0 ? '-' : '+'}{formatMoney(historyRow.amount)} {historyRow.currency}
                    </span>
                  </div>
                </div>

                {historyRow.glRoutingHistory.length === 0 ? (
                  <div
                    className="py-10 text-center text-xs text-slate-400"
                    title={isAr
                      ? 'لا توجد تعديلات توجيه مسجلة على هذه المعاملة حتى الآن'
                      : 'No routing changes recorded for this transaction yet'}
                  >
                    {isAr ? 'لا توجد تعديلات' : 'No changes'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {historyRow.glRoutingHistory.map((h, i) => (
                      <div key={i} className="rounded-2xl border border-slate-200 bg-white p-3.5 text-[11px] space-y-1.5 shadow-2xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{h.by || '—'}</span>
                          <span className="text-[10px] font-mono text-slate-400">{formatAuditTime(h.at, isAr)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-500">{isAr ? 'الحساب:' : 'GL:'}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-700">{h.fromAccount || '—'}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-mono font-bold text-emerald-800">{h.toAccount}</span>
                        </div>
                        {(h.fromSubAccount || h.toSubAccount) && h.fromSubAccount !== h.toSubAccount && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-500">{isAr ? 'الفرعي:' : 'Sub:'}</span>
                            <span className="text-slate-600">{h.fromSubAccount || '—'}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            <span className="font-bold text-slate-900">{h.toSubAccount || '—'}</span>
                          </div>
                        )}
                        {(h.fromCostCenter || h.toCostCenter) && h.fromCostCenter !== h.toCostCenter && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-500">{isAr ? 'المركز:' : 'CC:'}</span>
                            <span className="text-slate-600">{h.fromCostCenter || '—'}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            <span className="font-bold text-indigo-800">{h.toCostCenter || '—'}</span>
                          </div>
                        )}
                        {h.fromMonth !== h.toMonth && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-500">{isAr ? 'الفترة:' : 'Month:'}</span>
                            <span className="font-mono text-slate-600">{h.fromMonth}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 font-mono font-bold text-indigo-700">{h.toMonth}</span>
                          </div>
                        )}
                        {h.notes && (
                          <div className="text-slate-500 italic pt-0.5 border-t border-slate-100">
                            {h.notes}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Optional Detail Route / Re-Route Modal */}
      {routingRow &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/70">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                    <GitBranch className="w-5 h-5" />
                  </div>
                  <div>
                    <h3
                      className="text-sm font-black text-slate-900"
                      title={isAr ? 'توجيه الحساب المحاسبي وشهر الاستحقاق' : 'Route GL Account & Accounting Month'}
                    >
                      {isAr ? 'توجيه الحساب' : 'Route GL'}
                    </h3>
                    <CopyableCode code={routingRow.reference} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !saving && setRoutingRow(null)}
                  className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveModalRouting} className="p-6 space-y-5">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    {sourceBadge(routingRow.sourceType, routingRow.isBankSource)}
                    <span className={`text-sm font-black tabular-nums ${routingRow.amount < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {routingRow.amount < 0 ? '-' : '+'}{formatMoney(routingRow.amount)} {routingRow.currency}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900">{routingRow.statement || '—'}</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    <span title={isAr ? 'الطرف النقدي الثابت لحماية التسويات' : 'Locked treasury leg'}>
                      {isAr ? 'المصدر:' : 'Source:'} <strong>{routingRow.sourceName}</strong>
                    </span>
                    {routingRow.partyName && (
                      <span>{isAr ? 'الطرف:' : 'Party:'} <strong>{routingRow.partyName}</strong></span>
                    )}
                    <span title={isAr ? 'التاريخ الفعلي للحركة' : 'Physical cash/value date'}>
                      {isAr ? 'التاريخ:' : 'Date:'} <strong className="font-mono">{routingRow.physicalDate}</strong>
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'الحساب المحاسبي *' : 'GL Account *'}
                  </label>
                  <SearchableSelect
                    options={coaSelectOptions}
                    value={targetAccountCode}
                    onChange={(val) => {
                      setTargetAccountCode(val);
                      setTargetSubAccountId('');
                    }}
                    placeholder={isAr ? 'اختر الحساب...' : 'Select GL...'}
                    isAr={isAr}
                    allowWrap
                  />
                </div>

                {modalSubOptions.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700">
                      {isAr ? 'الحساب المساعد' : 'Subledger'}
                    </label>
                    <SearchableSelect
                      options={[
                        { value: '', label: isAr ? 'بدون فرعي' : 'None', searchText: 'none' },
                        ...modalSubOptions,
                      ]}
                      value={targetSubAccountId}
                      onChange={setTargetSubAccountId}
                      placeholder={isAr ? 'اختر الحساب المساعد...' : 'Select subledger...'}
                      isAr={isAr}
                      allowWrap
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'مركز التكلفة' : 'Cost Center'}
                  </label>
                  <SearchableSelect
                    options={costCenterOptions}
                    value={targetCostCenterId}
                    onChange={(val) => setTargetCostCenterId(val || '')}
                    placeholder={isAr ? 'اختر المركز...' : 'Select center...'}
                    isAr={isAr}
                    allowWrap
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>{isAr ? 'شهر الاستحقاق' : 'Accounting Month'}</span>
                    {!canChangePeriod && (
                      <span
                        className="text-[10px] text-amber-700 font-semibold"
                        title={isAr ? 'يتطلب صلاحية تغيير الفترة' : 'Requires canChangePeriod permission'}
                      >
                        {isAr ? 'صلاحية مطلوبة' : 'Locked'}
                      </span>
                    )}
                  </label>
                  <input
                    type="month"
                    value={targetAccountingMonth}
                    disabled={!canChangePeriod}
                    onChange={(e) => setTargetAccountingMonth(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white disabled:bg-slate-100 outline-none"
                  />
                  <div className="text-[11px] text-slate-600 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span title={isAr ? 'تاريخ الترحيل في قائمة الدخل وميزان المراجعة' : 'Effective P&L / Trial Balance Date'}>
                      {isAr ? 'تاريخ الترحيل:' : 'Effective Date:'}{' '}
                      <strong className="font-mono text-indigo-700">{previewEffectiveDate || '—'}</strong>
                    </span>
                    {hasPeriodOverride(routingRow.physicalDate, targetAccountingMonth) && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px]">
                        {isAr ? 'تعديل فترة' : 'Shifted'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'ملاحظات' : 'Notes'}
                  </label>
                  <textarea
                    rows={2}
                    value={routingNotes}
                    onChange={(e) => setRoutingNotes(e.target.value)}
                    placeholder={isAr ? 'ملاحظات التوجيه (اختياري)...' : 'Routing notes (optional)...'}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 outline-none focus:border-blue-400"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => !saving && setRoutingRow(null)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !targetAccountCode}
                    className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm cursor-pointer"
                  >
                    {saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ' : 'Save')}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

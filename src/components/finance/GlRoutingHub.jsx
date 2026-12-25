import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  collection,
  onSnapshot,
} from 'firebase/firestore';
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
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import SearchableSelect from '../SearchableSelect';
import { PRECONFIGURED_COA } from '../../utils/preconfiguredChartOfAccounts';
import {
  SUSPENSE_GL_CODE,
  SUSPENSE_GL_ACCOUNT,
  DEFAULT_COST_CENTERS,
  resolveEffectiveAccountingDate,
  hasPeriodOverride,
} from '../../utils/glRoutingHelpers';

const EXCLUDED_CONTROL_PREFIXES = [];
const EXCLUDED_CONTROL_CODES = new Set(['1020101', '1020102']);

function formatMoney(v) {
  const n = Number(v) || 0;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortMonthLabel(ym, isAr) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) return ym || '—';
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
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
  const tabActions = effectivePermissions?.actions?.gl_routing || {};
  const canRoute = isAdmin || Boolean(tabActions.canRoute);
  const canChangePeriod = isAdmin || Boolean(tabActions.canChangePeriod);

  const [subView, setSubView] = useState('pending'); // 'pending' | 'all'
  const [sourceFilter, setSourceFilter] = useState('all'); // 'all' | 'cash_voucher' | 'bank_tx' | 'custody_settlement'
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
  const [loading, setLoading] = useState(true);

  const [routingRow, setRoutingRow] = useState(null);
  const [targetAccountCode, setTargetAccountCode] = useState('');
  const [targetSubAccountId, setTargetSubAccountId] = useState('');
  const [targetCostCenterId, setTargetCostCenterId] = useState('');
  const [targetAccountingMonth, setTargetAccountingMonth] = useState('');
  const [routingNotes, setRoutingNotes] = useState('');
  const [saving, setSaving] = useState(false);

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
        setCostCenterDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.isDeleted && c.isActive !== false));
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
    return costCenterList.map((cc) => ({
      value: cc.id,
      label: isAr ? (cc.nameAr || cc.nameEn || cc.id) : (cc.nameEn || cc.nameAr || cc.id),
      searchText: `${cc.id} ${cc.nameAr || ''} ${cc.nameEn || ''}`,
    }));
  }, [costCenterList, isAr]);

  const coaSelectOptions = useMemo(() => {
    return mergedCoa
      .filter((a) => {
        const code = String(a.code || '');
        if (EXCLUDED_CONTROL_CODES.has(code)) return false;
        if (EXCLUDED_CONTROL_PREFIXES.some((p) => code.startsWith(p))) return false;
        return a.type === 'sub' || a.accountType === 'sub' || String(a.level) === '4' || String(a.level) === '5' || code === SUSPENSE_GL_CODE;
      })
      .map((a) => ({
        value: String(a.code),
        label: `${a.nameAr || a.nameEn || a.code} — ${a.code}`,
        searchText: `${a.code} ${a.nameAr || ''} ${a.nameEn || ''}`,
      }));
  }, [mergedCoa]);

  const normalizedRows = useMemo(() => {
    const rows = [];

    // 1. Cash Vouchers (skip reversed/draft & bank-custody / custody-reimb rows handled elsewhere)
    for (const tx of cashDocs) {
      if (tx.status === 'reversed' || tx.status === 'cancelled' || tx.status === 'draft' || tx.isDeleted) continue;
      if (tx.glHandledByBankTx === true || tx.glHandledByCustodyJe === true) continue;
      if (tx.type === 'safe_transfer' || tx.type === 'change_exchange') continue;
      const physDate = String(tx.date || tx.createdAt || '').slice(0, 10);
      const acctMonth = String(tx.accountingMonth || physDate.slice(0, 7)).slice(0, 7);
      const code = String(tx.mainAccount || '').trim() || SUSPENSE_GL_CODE;
      const isPending = tx.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
      const acctMeta = coaByCode.get(code);
      rows.push({
        rowKey: `cash:${tx.id}`,
        sourceType: 'cash_voucher',
        docId: tx.id,
        settlementId: '',
        lineIndex: null,
        reference: tx.voucherNumber || tx.id,
        sourceName: tx.safeNameAr || tx.bankAccountNameAr || tx.safeId || '—',
        partyName: tx.subAccountName || tx.subAccountId || tx.counterpartyName || '',
        statement: tx.description || '',
        amount: Number(tx.amountInEGP ?? tx.amount) || 0,
        direction: tx.direction || 'out',
        currency: tx.currency || 'EGP',
        physicalDate: physDate,
        accountingMonth: acctMonth,
        effectiveAccountingDate: tx.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
        accountCode: code,
        accountName: isAr
          ? (tx.mainAccountAr || acctMeta?.nameAr || code)
          : (acctMeta?.nameEn || tx.mainAccountAr || code),
        subAccountId: tx.subAccountId || '',
        subAccountName: tx.subAccountName || '',
        costCenterId: tx.costCenterId || '',
        costCenterName: tx.costCenterName || '',
        glRoutedBy: tx.glRoutedBy || '',
        glRoutedAt: tx.glRoutedAt || '',
        glRoutingNotes: tx.glRoutingNotes || '',
        isPending,
      });
    }

    // 2. Bank Transactions (skip deleted, reversed, own-account mirror legs, custody reimb handled by JE-CSET)
    for (const tx of bankDocs) {
      if (tx.isDeleted || tx.isReversed || tx.status === 'reversed' || tx.linkKind === 'own_mirror') continue;
      if (tx.glHandledByCustodyJe === true) continue;
      if (tx.toOwnAccountId) continue;
      const physDate = String(tx.valueDate || tx.postingDate || tx.createdAt || '').slice(0, 10);
      const acctMonth = String(tx.accountingMonth || physDate.slice(0, 7)).slice(0, 7);
      const code = String(tx.counterAccountCode || '').trim() || SUSPENSE_GL_CODE;
      const isPending = tx.glRoutingStatus === 'unclassified' || code === SUSPENSE_GL_CODE;
      const acctMeta = coaByCode.get(code);
      const amt = Math.max(Number(tx.debit) || 0, Number(tx.credit) || 0);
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
        amount: amt,
        direction: (Number(tx.debit) || 0) > 0 ? 'in' : 'out',
        currency: tx.currency || 'EGP',
        physicalDate: physDate,
        accountingMonth: acctMonth,
        effectiveAccountingDate: tx.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
        accountCode: code,
        accountName: isAr
          ? (tx.counterAccountNameAr || acctMeta?.nameAr || code)
          : (acctMeta?.nameEn || tx.counterAccountNameAr || code),
        subAccountId: tx.partnerId || '',
        subAccountName: tx.partnerName || '',
        costCenterId: tx.costCenterId || '',
        costCenterName: tx.costCenterName || '',
        glRoutedBy: tx.glRoutedBy || '',
        glRoutedAt: tx.glRoutedAt || '',
        glRoutingNotes: tx.glRoutingNotes || '',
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
            amount: Number(s.amount) || 0,
            direction: 'out',
            currency: 'EGP',
            physicalDate: physDate,
            accountingMonth: acctMonth,
            effectiveAccountingDate: s.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
            accountCode: code,
            accountName: isAr ? (acctMeta?.nameAr || code) : (acctMeta?.nameEn || acctMeta?.nameAr || code),
            subAccountId: '',
            subAccountName: '',
            costCenterId: s.costCenterId || '',
            costCenterName: s.costCenterName || '',
            glRoutedBy: s.glRoutedBy || '',
            glRoutedAt: s.glRoutedAt || '',
            glRoutingNotes: s.glRoutingNotes || '',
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
              amount: Number(it.amount) || 0,
              direction: 'out',
              currency: 'EGP',
              physicalDate: physDate,
              accountingMonth: acctMonth,
              effectiveAccountingDate: s.effectiveAccountingDate || resolveEffectiveAccountingDate(physDate, acctMonth),
              accountCode: code,
              accountName: isAr
                ? (it.accountNameAr || acctMeta?.nameAr || code)
                : (acctMeta?.nameEn || it.accountNameAr || code),
              subAccountId: it.subAccountId || '',
              subAccountName: it.subAccountName || '',
              costCenterId: it.costCenterId || '',
              costCenterName: it.costCenterName || '',
              glRoutedBy: s.glRoutedBy || '',
              glRoutedAt: s.glRoutedAt || '',
              glRoutingNotes: s.glRoutingNotes || '',
              isPending,
            });
          });
        }
      });
    }

    return rows.sort((a, b) => String(b.physicalDate).localeCompare(String(a.physicalDate)));
  }, [cashDocs, bankDocs, custodyDocs, coaByCode, isAr]);

  const pendingCount = useMemo(
    () => normalizedRows.filter((r) => r.isPending).length,
    [normalizedRows]
  );

  const overrideCount = useMemo(
    () => normalizedRows.filter((r) => hasPeriodOverride(r.physicalDate, r.accountingMonth)).length,
    [normalizedRows]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedRows.filter((r) => {
      if (subView === 'pending' && !r.isPending) return false;
      if (sourceFilter !== 'all' && r.sourceType !== sourceFilter) return false;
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

  const selectedAccountDoc = useMemo(
    () => coaByCode.get(String(targetAccountCode || '')) || null,
    [coaByCode, targetAccountCode]
  );

  const subAccountOptions = useMemo(() => {
    const subs = selectedAccountDoc?.subAccounts;
    if (!Array.isArray(subs) || subs.length === 0) return [];
    return subs.map((sa) => ({
      value: String(sa.id || sa.code || sa.nameAr || ''),
      label: isAr ? (sa.nameAr || sa.nameEn || sa.code) : (sa.nameEn || sa.nameAr || sa.code),
      searchText: `${sa.code || ''} ${sa.nameAr || ''} ${sa.nameEn || ''}`,
    }));
  }, [selectedAccountDoc, isAr]);

  const openRouteModal = (row) => {
    setRoutingRow(row);
    setTargetAccountCode(row.accountCode === SUSPENSE_GL_CODE ? '' : row.accountCode);
    setTargetSubAccountId(row.subAccountId || '');
    setTargetCostCenterId(row.costCenterId || '');
    setTargetAccountingMonth(row.accountingMonth || row.physicalDate.slice(0, 7));
    setRoutingNotes(row.glRoutingNotes || '');
  };

  const closeRouteModal = () => {
    if (saving) return;
    setRoutingRow(null);
  };

  const previewEffectiveDate = useMemo(() => {
    if (!routingRow) return '';
    return resolveEffectiveAccountingDate(routingRow.physicalDate, targetAccountingMonth);
  }, [routingRow, targetAccountingMonth]);

  const handleSaveRouting = async (e) => {
    e.preventDefault();
    if (!routingRow) return;
    if (!targetAccountCode) {
      showToast(isAr ? 'يرجى اختيار الحساب المحاسبي (GL).' : 'Please select a GL account.', 'warning');
      return;
    }
    const acct = coaByCode.get(targetAccountCode);
    const subOpt = subAccountOptions.find((o) => o.value === targetSubAccountId);
    const ccObj = costCenterList.find((c) => c.id === targetCostCenterId);

    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'financeRouteTransactionGl');
      await fn({
        sourceType: routingRow.sourceType,
        docId: routingRow.docId,
        settlementId: routingRow.settlementId || '',
        lineIndex: routingRow.lineIndex,
        accountCode: targetAccountCode,
        accountNameAr: acct?.nameAr || acct?.nameEn || targetAccountCode,
        parentAccountCode: acct?.parentCode || null,
        subAccountId: targetSubAccountId || null,
        subAccountName: subOpt?.label || '',
        costCenterId: targetCostCenterId || '',
        costCenterName: ccObj ? (isAr ? (ccObj.nameAr || ccObj.nameEn) : (ccObj.nameEn || ccObj.nameAr)) : '',
        accountingMonth: targetAccountingMonth,
        notes: routingNotes.trim(),
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.name || currentUser?.nameAr || '',
        },
      });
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

  const sourceBadge = (sourceType) => {
    if (sourceType === 'bank_tx') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
          <Landmark className="w-3 h-3" />
          {isAr ? 'بنك' : 'Bank'}
        </span>
      );
    }
    if (sourceType === 'custody_settlement') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
          <Briefcase className="w-3 h-3" />
          {isAr ? 'تسوية عهدة' : 'Custody'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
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
          className={`text-start p-4 rounded-2xl border transition ${
            subView === 'pending'
              ? 'bg-amber-50/80 border-amber-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              {isAr ? 'بانتظار التوجيه (1020499)' : 'Pending GL Routing (1020499)'}
            </span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1 text-2xl font-black text-amber-700 tabular-nums">{pendingCount}</div>
        </button>

        <button
          type="button"
          onClick={() => setSubView('all')}
          className={`text-start p-4 rounded-2xl border transition ${
            subView === 'all'
              ? 'bg-blue-50/80 border-blue-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-blue-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              {isAr ? 'إجمالي المعاملات القابلة للتوجيه' : 'Total Routable Transactions'}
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
          className={`text-start p-4 rounded-2xl border transition ${
            overrideOnly
              ? 'bg-indigo-50/80 border-indigo-300 shadow-sm'
              : 'bg-white border-slate-200 hover:border-indigo-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              {isAr ? 'معاملات بشهر محاسبي مُعدّل' : 'Period-Shifted Transactions'}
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
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                subView === 'pending'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {isAr ? 'بانتظار التوجيه' : 'Pending Queue'}
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${subView === 'pending' ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-800'}`}>
                {pendingCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                subView === 'all'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isAr ? 'كافة المعاملات' : 'All Transactions'}
            </button>
          </div>

          {onNavigateToAccounts && (
            <button
              type="button"
              onClick={onNavigateToAccounts}
              className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {isAr ? 'فتح دليل الحسابات وميزان المراجعة' : 'Open COA & Trial Balance'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5">
          <div className="relative md:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'بحث بالبيان، المرجع، الطرف أو رقم الحساب...' : 'Search statement, ref, party, or GL code...'}
              className="w-full ps-9 pe-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-blue-400 outline-none"
            />
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white outline-none"
          >
            <option value="all">{isAr ? 'كل المصادر' : 'All Sources'}</option>
            <option value="cash_voucher">{isAr ? 'الخزائن النقدية' : 'Cash Vouchers'}</option>
            <option value="bank_tx">{isAr ? 'الحركات البنكية' : 'Bank Transactions'}</option>
            <option value="custody_settlement">{isAr ? 'تسويات العهد' : 'Custody Settlements'}</option>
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
            <option value="">{isAr ? 'كل مراكز التكلفة' : 'All Cost Centers'}</option>
            {costCenterList.map((cc) => (
              <option key={cc.id} value={cc.id}>
                {isAr ? (cc.nameAr || cc.nameEn) : (cc.nameEn || cc.nameAr)}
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
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center justify-center gap-1"
          >
            <Filter className="w-3.5 h-3.5" />
            {isAr ? 'إعادة ضبط' : 'Reset'}
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="text-start py-3 px-3 font-bold">{isAr ? 'البيان / الوصف' : 'Statement / Description'}</th>
                <th className="text-start py-3 px-3 font-bold">{isAr ? 'المصدر والمرجع' : 'Source & Ref'}</th>
                <th className="text-start py-3 px-3 font-bold">{isAr ? 'التاريخ الفعلي / المحاسبي' : 'Physical / Acct Month'}</th>
                <th className="text-start py-3 px-3 font-bold">{isAr ? 'الحساب المحاسبي (GL)' : 'GL Account'}</th>
                <th className="text-end py-3 px-3 font-bold">{isAr ? 'المبلغ' : 'Amount'}</th>
                <th className="text-center py-3 px-3 font-bold">{isAr ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-400" />
                    {isAr ? 'جاري تحميل المعاملات...' : 'Loading transactions...'}
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    {subView === 'pending'
                      ? (isAr ? 'ممتاز! لا توجد معاملات معلقة بانتظار التوجيه.' : 'All caught up! No pending unclassified transactions.')
                      : (isAr ? 'لا توجد معاملات مطابقة للفلاتر الحالية.' : 'No transactions match the active filters.')}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isShifted = hasPeriodOverride(row.physicalDate, row.accountingMonth);
                  return (
                    <tr key={row.rowKey} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-3 max-w-[300px]">
                        <div className="font-bold text-slate-900 leading-snug">
                          {row.statement || (isAr ? '— بدون بيان —' : '— No statement —')}
                        </div>
                        {row.partyName && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{row.partyName}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">{sourceBadge(row.sourceType)}</div>
                        <div className="text-[11px] text-slate-500 font-mono mt-1">{row.reference}</div>
                        <div className="text-[11px] text-slate-600">{row.sourceName}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono text-slate-800">{row.physicalDate || '—'}</div>
                        <div className="mt-1 flex items-center gap-1">
                          {isShifted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <Calendar className="w-3 h-3" />
                              {shortMonthLabel(row.physicalDate.slice(0, 7), isAr)}
                              <ArrowRight className="w-2.5 h-2.5" />
                              {shortMonthLabel(row.accountingMonth, isAr)}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400 font-mono">{row.accountingMonth}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {row.isPending ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <AlertTriangle className="w-3 h-3" />
                            {isAr ? 'معلق — بانتظار التوجيه' : 'Pending Classification'}
                            <span className="font-mono text-[10px] opacity-75">({SUSPENSE_GL_CODE})</span>
                          </span>
                        ) : (
                          <div>
                            <div className="font-semibold text-slate-900">{row.accountName}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {row.accountCode}
                          {row.subAccountName ? ` · ${row.subAccountName}` : ''}
                        </div>
                        {row.costCenterId && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold">
                            {row.costCenterName || row.costCenterId}
                          </span>
                        )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-end whitespace-nowrap">
                        <span className={`font-black tabular-nums ${row.direction === 'in' ? 'text-emerald-700' : 'text-slate-900'}`}>
                          {row.direction === 'in' ? '+' : '-'}{formatMoney(row.amount)}
                        </span>
                        <span className="text-[10px] text-slate-500 ms-1">{row.currency}</span>
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!canRoute}
                          onClick={() => openRouteModal(row)}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition ${
                            !canRoute
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : row.isPending
                                ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-sm'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                          }`}
                        >
                          {row.isPending ? (isAr ? 'توجيه الآن' : 'Route Now') : (isAr ? 'تعديل التوجيه' : 'Re-Route')}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Route / Re-Route Modal (Portaled to body) */}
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
                    <h3 className="text-sm font-black text-slate-900">
                      {isAr ? 'توجيه الحساب المحاسبي وشهر الاستحقاق' : 'Route GL Account & Accounting Month'}
                    </h3>
                    <p className="text-[11px] text-slate-500 font-mono">{routingRow.reference}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeRouteModal}
                  className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveRouting} className="p-6 space-y-5">
                {/* Read-only context */}
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    {sourceBadge(routingRow.sourceType)}
                    <span className="text-sm font-black text-slate-900 tabular-nums">
                      {formatMoney(routingRow.amount)} {routingRow.currency}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900">{routingRow.statement || '—'}</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    <span>{isAr ? 'المصدر:' : 'Source:'} <strong>{routingRow.sourceName}</strong></span>
                    {routingRow.partyName && (
                      <span>{isAr ? 'الطرف:' : 'Party:'} <strong>{routingRow.partyName}</strong></span>
                    )}
                    <span>{isAr ? 'التاريخ الفعلي:' : 'Physical Date:'} <strong className="font-mono">{routingRow.physicalDate}</strong></span>
                  </div>
                </div>

                {/* GL Account Picker */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'الحساب المحاسبي (GL Account) *' : 'Target GL Account *'}
                  </label>
                  <SearchableSelect
                    options={coaSelectOptions}
                    value={targetAccountCode}
                    onChange={(val) => {
                      setTargetAccountCode(val);
                      setTargetSubAccountId('');
                    }}
                    placeholder={isAr ? 'اختر الحساب المحاسبي...' : 'Select GL Account...'}
                    isAr={isAr}
                    allowWrap
                  />
                </div>

                {/* Sub-Account if available */}
                {subAccountOptions.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700">
                      {isAr ? 'الحساب الفرعي / المساعد' : 'Sub-Account / Subledger'}
                    </label>
                    <SearchableSelect
                      options={subAccountOptions}
                      value={targetSubAccountId}
                      onChange={setTargetSubAccountId}
                      placeholder={isAr ? 'اختر الحساب الفرعي (اختياري)...' : 'Select Sub-Account (optional)...'}
                      isAr={isAr}
                      allowWrap
                    />
                  </div>
                )}

                {/* Cost Center (1 per transaction / expense line) */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'مركز التكلفة (Cost Center)' : 'Cost Center'}
                  </label>
                  <SearchableSelect
                    options={costCenterOptions}
                    value={targetCostCenterId}
                    onChange={(val) => setTargetCostCenterId(val || '')}
                    placeholder={isAr ? 'بدون مركز تكلفة (اختياري)...' : 'None / Select Cost Center (optional)...'}
                    isAr={isAr}
                    allowWrap
                  />
                </div>

                {/* Accounting Month Override */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>{isAr ? 'شهر الاستحقاق المحاسبي (Accounting Month)' : 'Assigned Accounting Month'}</span>
                    {!canChangePeriod && (
                      <span className="text-[10px] text-amber-700 font-semibold">
                        {isAr ? 'يتطلب صلاحية تغيير الفترة' : 'Requires canChangePeriod permission'}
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
                    <span>
                      {isAr ? 'تاريخ الترحيل في قائمة الدخل وميزان المراجعة:' : 'Effective P&L / Trial Balance Date:'}{' '}
                      <strong className="font-mono text-indigo-700">{previewEffectiveDate || '—'}</strong>
                    </span>
                    {hasPeriodOverride(routingRow.physicalDate, targetAccountingMonth) && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px]">
                        {isAr ? 'تعديل فترة' : 'Period Override'}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400">
                    {isAr
                      ? 'يبقى تاريخ الحركة الفعلي كما هو لأرصدة الخزائن وتسوية البنوك وقائمة التدفقات النقدية.'
                      : 'Physical Cash/Value Date remains untouched for safe balances, bank reconciliation, and Cash Flow.'}
                  </p>
                </div>

                {/* Notes */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    {isAr ? 'ملاحظات التوجيه المحاسبي' : 'Routing Notes'}
                  </label>
                  <textarea
                    rows={2}
                    value={routingNotes}
                    onChange={(e) => setRoutingNotes(e.target.value)}
                    placeholder={isAr ? 'سبب إعادة التصنيف أو تعديل الشهر (اختياري)...' : 'Reason for classification or period shift (optional)...'}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 outline-none focus:border-blue-400"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={closeRouteModal}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !targetAccountCode}
                    className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                  >
                    {saving
                      ? (isAr ? 'جاري الترحيل...' : 'Saving...')
                      : (isAr ? 'حفظ وتحديث القيد' : 'Save & Update JE')}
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

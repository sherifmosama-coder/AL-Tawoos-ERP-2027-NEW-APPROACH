import React, { useState, useMemo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import {
  X,
  ArrowRightLeft,
  CheckCircle2,
  AlertTriangle,
  Landmark,
  Vault,
  History,
  RotateCcw,
  Sparkles,
  Clock,
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import { useNotification } from '../context/NotificationContext';
import { round2 } from '../utils/duesSyncHelpers';

export default function SupplierPaymentsAllocationModal({
  isOpen,
  onClose,
  initialSupplierId = '',
  suppliers = [],
  allDuesRecords = [],
  supplierPaymentPools = { bySupplier: {}, totals: {} },
  paymentBatches = [],
  currentUser = {},
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const [tab, setTab] = useState('allocate'); // 'allocate' | 'history'
  const [supplierId, setSupplierId] = useState(initialSupplierId || '');
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [sourceAmounts, setSourceAmounts] = useState({}); // key: `${sourceType}:${sourceId}` -> number
  const [dueAmounts, setDueAmounts] = useState({}); // key: tranche.id -> number (negative for return)
  const [submitting, setSubmitting] = useState(false);
  const [reversingId, setReversingId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setTab('allocate');
    setErrorMsg('');
    if (initialSupplierId) {
      setSupplierId(initialSupplierId);
    } else {
      // Pick first supplier with ready unallocated funds if available
      const firstReady = Object.values(supplierPaymentPools?.bySupplier || {}).find(
        (p) => p.supplierId !== '__unassigned__' && p.totalReadyToAllocate > 0.01
      );
      setSupplierId(firstReady?.supplierId || suppliers[0]?.id || '');
    }
    setSourceAmounts({});
    setDueAmounts({});
    setNotes('');
  }, [isOpen, initialSupplierId]);

  const supplierOptions = useMemo(() => {
    const bySup = supplierPaymentPools?.bySupplier || {};
    return (suppliers || []).map((s) => {
      const pool = bySup[s.id];
      const ready = pool?.totalReadyToAllocate || 0;
      const pend = pool?.totalPending || 0;
      const extra = ready > 0
        ? ` — [${isAr ? 'غير مخصص:' : 'Unalloc:'} ${ready.toLocaleString('en-US', { minimumFractionDigits: 2 })}]`
        : pend > 0
          ? ` — [${isAr ? 'بانتظار التنفيذ:' : 'Pending:'} ${pend.toLocaleString('en-US', { minimumFractionDigits: 2 })}]`
          : '';
      return {
        value: s.id,
        label: `${s.name || s.nameAr || s.id}${extra}`,
      };
    });
  }, [suppliers, supplierPaymentPools, isAr]);

  const activeSupplierObj = useMemo(
    () => (suppliers || []).find((s) => s.id === supplierId) || null,
    [suppliers, supplierId]
  );

  const poolEntry = useMemo(
    () => supplierPaymentPools?.bySupplier?.[supplierId] || {
      clearedBankUnalloc: 0,
      postedCashUnalloc: 0,
      totalReadyToAllocate: 0,
      awaitingClearingBank: 0,
      pendingApprovalCash: 0,
      totalPending: 0,
      unallocatedSources: [],
      pendingSources: [],
    },
    [supplierPaymentPools, supplierId]
  );

  const readySources = useMemo(() => {
    const list = [...(poolEntry.unallocatedSources || [])];
    list.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    return list;
  }, [poolEntry]);

  const openTranches = useMemo(() => {
    return (allDuesRecords || [])
      .filter(
        (r) =>
          !r.isAdHocUnpaidPo &&
          (r.docType === 'receipt' || r.docType === 'return') &&
          r.supplierId === supplierId &&
          r.status !== 'closed'
      )
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  }, [allDuesRecords, supplierId]);

  const selectedSourcesTotal = useMemo(
    () =>
      round2(
        Object.values(sourceAmounts).reduce((sum, v) => sum + Math.max(0, Number(v) || 0), 0)
      ),
    [sourceAmounts]
  );

  const dueSummary = useMemo(() => {
    let pos = 0;
    let ret = 0;
    Object.entries(dueAmounts).forEach(([id, raw]) => {
      const val = Number(raw) || 0;
      const row = openTranches.find((r) => r.id === id);
      if (!row || val === 0) return;
      if (row.docType === 'return') ret = round2(ret + Math.abs(val));
      else pos = round2(pos + val);
    });
    return { pos, ret, net: round2(pos - ret) };
  }, [dueAmounts, openTranches]);

  const diffAmt = round2(selectedSourcesTotal - dueSummary.net);

  const allocationHistory = useMemo(
    () =>
      (paymentBatches || []).filter(
        (b) =>
          b.batchType === 'existing_payments_allocation' &&
          (!supplierId || b.supplierId === supplierId)
      ),
    [paymentBatches, supplierId]
  );

  if (!isOpen) return null;

  const handleToggleSource = (src) => {
    const key = `${src.sourceType}:${src.sourceId}`;
    setSourceAmounts((prev) => {
      const copy = { ...prev };
      if ((Number(copy[key]) || 0) > 0) {
        delete copy[key];
      } else {
        copy[key] = src.availableAmount;
      }
      return copy;
    });
  };

  const handleSourceAmountChange = (src, rawVal) => {
    const key = `${src.sourceType}:${src.sourceId}`;
    if (rawVal === '') {
      setSourceAmounts((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      return;
    }
    const num = Number(rawVal);
    if (isNaN(num)) return;
    const clamped = round2(Math.max(0, Math.min(src.availableAmount, num)));
    setSourceAmounts((prev) => ({ ...prev, [key]: clamped }));
  };

  const handleToggleDue = (row) => {
    setDueAmounts((prev) => {
      const copy = { ...prev };
      if (copy[row.id] !== undefined && copy[row.id] !== 0) {
        delete copy[row.id];
      } else {
        copy[row.id] = row.remainingAmount;
      }
      return copy;
    });
  };

  const handleDueAmountChange = (row, rawVal) => {
    if (rawVal === '' || rawVal === '-') {
      setDueAmounts((prev) => {
        const copy = { ...prev };
        if (rawVal === '') delete copy[row.id];
        return copy;
      });
      return;
    }
    const num = Number(rawVal);
    if (isNaN(num)) return;
    if (row.docType === 'return') {
      const maxAbs = Math.abs(row.remainingAmount);
      const clamped = -round2(Math.min(maxAbs, Math.abs(num)));
      setDueAmounts((prev) => ({ ...prev, [row.id]: clamped }));
    } else {
      const maxDue = Math.max(0, Number(row.remainingAmount) || 0);
      const clamped = round2(Math.max(0, Math.min(maxDue, num)));
      setDueAmounts((prev) => ({ ...prev, [row.id]: clamped }));
    }
  };

  const handleAutoFillFifo = () => {
    // Take selected sources total (or select all ready sources if none picked yet)
    let budget = selectedSourcesTotal;
    const nextSources = { ...sourceAmounts };
    if (budget <= 0 && readySources.length > 0) {
      readySources.forEach((s) => {
        const k = `${s.sourceType}:${s.sourceId}`;
        nextSources[k] = s.availableAmount;
        budget = round2(budget + s.availableAmount);
      });
      setSourceAmounts(nextSources);
    }

    // Apply open returns first (they add to budget effectively)
    const nextDues = {};
    let returnCredits = 0;
    openTranches.forEach((r) => {
      if (r.docType === 'return') {
        nextDues[r.id] = r.remainingAmount;
        returnCredits = round2(returnCredits + Math.abs(r.remainingAmount));
      }
    });

    let remainingBudget = round2(budget + returnCredits);
    openTranches.forEach((r) => {
      if (r.docType === 'return' || remainingBudget <= 0.01) return;
      const cap = Math.max(0, Number(r.remainingAmount) || 0);
      const take = round2(Math.min(cap, remainingBudget));
      if (take > 0.01) {
        nextDues[r.id] = take;
        remainingBudget = round2(remainingBudget - take);
      }
    });
    setDueAmounts(nextDues);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!supplierId) {
      setErrorMsg(isAr ? 'اختر المورد أولاً.' : 'Please select a supplier.');
      return;
    }
    const sourcesList = readySources
      .map((s) => ({
        sourceType: s.sourceType,
        sourceId: s.sourceId,
        amount: round2(Number(sourceAmounts[`${s.sourceType}:${s.sourceId}`]) || 0),
      }))
      .filter((s) => s.amount > 0.01);

    const itemsList = openTranches
      .map((r) => ({
        ...r,
        releaseAmount: round2(Number(dueAmounts[r.id]) || 0),
      }))
      .filter((r) => Math.abs(r.releaseAmount) > 0.01);

    if (itemsList.length === 0) {
      setErrorMsg(isAr ? 'اختر سجل استحقاق واحد على الأقل للتخصيص.' : 'Select at least one open due tranche.');
      return;
    }
    if (Math.abs(selectedSourcesTotal - dueSummary.net) > 0.05) {
      setErrorMsg(
        isAr
          ? `يجب أن يتساوى إجمالي الدفعات المختارة (${selectedSourcesTotal.toFixed(2)}) مع صافي المستحقات (${dueSummary.net.toFixed(2)}).`
          : `Selected payment sources (${selectedSourcesTotal.toFixed(2)}) must equal net dues (${dueSummary.net.toFixed(2)}).`
      );
      return;
    }

    setSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'financeAllocateSupplierPaymentsToDues');
      const res = await fn({
        supplierId,
        supplierName: activeSupplierObj?.name || activeSupplierObj?.nameAr || supplierId,
        settlementDate,
        notes,
        sources: sourcesList,
        items: itemsList.map((it) => ({
          id: it.id,
          docId: it.docId,
          docType: it.docType,
          poId: it.poId || null,
          trancheIndex: it.trancheIndex ?? 0,
          originalDueAmount: it.originalDueAmount,
          prePaidViaPoAdvanceAmount: it.prePaidViaPoAdvanceAmount || 0,
          releaseAmount: it.releaseAmount,
          dueDate: it.dueDate || null,
        })),
        currentUser,
      });
      toast(
        isAr
          ? `تم تخصيص الدفعات بنجاح (${res.data?.batchId})`
          : `Supplier payments allocated (${res.data?.batchId})`,
        'success'
      );
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || (isAr ? 'فشل تخصيص الدفعات' : 'Allocation failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (batch) => {
    const ok = await showConfirm(
      isAr ? 'تأكيد عكس التخصيص' : 'Confirm Reverse Allocation',
      isAr
        ? `سيتم عكس التخصيص (${batch.id}) وإعادة فتح المستحقات وإعادة الرصيد كدفعة غير مخصصة دون التأثير على رصيد الخزينة أو البنك.`
        : `Reverse allocation (${batch.id})? Tranches will reopen and payments will return to unallocated pool (Cash/Bank balances untouched).`
    );
    if (!ok) return;
    setReversingId(batch.id);
    try {
      const fn = httpsCallable(functions, 'financeReverseSupplierPaymentAllocation');
      await fn({ batchId: batch.id, currentUser });
      toast(isAr ? `تم عكس التخصيص ${batch.id}` : `Reversed ${batch.id}`, 'success');
    } catch (err) {
      setErrorMsg(err?.message || (isAr ? 'تعذر عكس التخصيص' : 'Failed to reverse'));
    } finally {
      setReversingId('');
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ArrowRightLeft className="h-5 w-5 text-sky-400" />
            <div>
              <h3 className="font-bold text-sm">
                {isAr
                  ? 'تخصيص دفعات الموردين (خزينة / بنوك / شيكات) على المستحقات المفتوحة'
                  : 'Allocate Supplier Payments (Cash / Banks / Cheques) to Open Dues'}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isAr
                  ? 'ربط السدادات المسجلة مسبقاً في الخزائن أو البنوك بفواتير واستحقاقات المورد دون تكرار أي قيد مالي'
                  : 'Link pre-posted Cash Safe / Cleared Bank payments to open supplier tranches without double-posting GL or balances'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex bg-slate-800 rounded-xl p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setTab('allocate')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  tab === 'allocate' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isAr ? 'تخصيص دفعات' : 'Allocate'}
              </button>
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1 ${
                  tab === 'history' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>{isAr ? `السجل (${allocationHistory.length})` : `History (${allocationHistory.length})`}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Supplier selector bar */}
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-3 grid grid-cols-1 md:grid-cols-12 gap-3 items-end shrink-0">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'المورد *' : 'Supplier *'}
            </label>
            <SearchableSelect
              options={supplierOptions}
              value={supplierId}
              onChange={(val) => {
                setSupplierId(val);
                setSourceAmounts({});
                setDueAmounts({});
                setErrorMsg('');
              }}
              placeholder={isAr ? 'اختر المورد...' : 'Select supplier...'}
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'تاريخ التخصيص' : 'Allocation Date'}
            </label>
            <input
              type="date"
              value={settlementDate}
              onChange={(e) => setSettlementDate(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white font-semibold"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات التخصيص' : 'Allocation Notes'}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isAr ? 'اختياري...' : 'Optional...'}
              className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white"
            />
          </div>
        </div>

        {tab === 'history' ? (
          <div className="p-5 overflow-y-auto flex-1 space-y-2.5">
            {allocationHistory.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs font-semibold">
                {isAr ? 'لا توجد عمليات تخصيص مسجلة لهذا المورد.' : 'No payment allocations recorded yet.'}
              </div>
            ) : (
              allocationHistory.map((b) => {
                const isReversed = ['reversed', 'cancelled'].includes(b.executionStatus);
                return (
                  <div
                    key={b.id}
                    className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                      isReversed ? 'bg-slate-50 border-slate-200 opacity-70' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                        <span className="font-mono text-indigo-700">{b.id}</span>
                        <span className="text-slate-400">•</span>
                        <span>{b.supplierName || b.supplierId}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                            isReversed
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {isReversed ? (isAr ? 'معكوس' : 'Reversed') : (isAr ? 'مخصص' : 'Allocated')}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {isAr ? 'المصادر:' : 'Sources:'} {b.sourceLabel} •{' '}
                        {isAr ? 'التاريخ:' : 'Date:'} {b.paymentDate}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="font-mono font-black text-sm text-emerald-700">
                        {Number(b.netReleaseAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                        <span className="text-[11px] font-normal">{isAr ? 'ج.م' : 'EGP'}</span>
                      </div>
                      {!isReversed && (
                        <button
                          type="button"
                          disabled={reversingId === b.id}
                          onClick={() => handleReverse(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{isAr ? 'عكس التخصيص' : 'Reverse'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {poolEntry.totalPending > 0.01 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>
                      {isAr
                        ? `يوجد دفعات بقيمة ${poolEntry.totalPending.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م بانتظار التحصيل/الاعتماد (${poolEntry.awaitingClearingBank > 0 ? 'شيكات/تحويلات معلقة بالبنك' : ''}${poolEntry.awaitingClearingBank > 0 && poolEntry.pendingApprovalCash > 0 ? ' و' : ''}${poolEntry.pendingApprovalCash > 0 ? 'أذون صرف خزينة بانتظار الاعتماد' : ''}) — تصبح متاحة للتخصيص فور التنفيذ.`
                        : `${poolEntry.totalPending.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP awaiting execution/approval — becomes available for allocation once cleared/posted.`}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* LEFT PANEL: UNALLOCATED PAYMENT SOURCES */}
                <div className="border border-slate-200 rounded-xl overflow-hidden flex flex-col bg-white">
                  <div className="bg-sky-50 border-b border-sky-200 px-3.5 py-2.5 flex items-center justify-between">
                    <div className="text-xs font-extrabold text-sky-900">
                      {isAr
                        ? `١- دفعات غير مخصصة متاحة (${readySources.length})`
                        : `1. Unallocated Ready Payments (${readySources.length})`}
                    </div>
                    <div className="font-mono text-xs font-black text-sky-800">
                      {poolEntry.totalReadyToAllocate.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </div>
                  </div>
                  <div className="p-3 space-y-2 max-h-72 overflow-y-auto">
                    {readySources.length === 0 ? (
                      <div className="py-8 text-center text-slate-400 text-xs font-semibold">
                        {isAr
                          ? 'لا توجد دفعات منفذة غير مخصصة لهذا المورد حالياً.'
                          : 'No cleared/posted unallocated payments found for this supplier.'}
                      </div>
                    ) : (
                      readySources.map((src) => {
                        const key = `${src.sourceType}:${src.sourceId}`;
                        const val = sourceAmounts[key];
                        const active = (Number(val) || 0) > 0;
                        return (
                          <div
                            key={key}
                            className={`p-2.5 rounded-xl border transition ${
                              active ? 'border-sky-400 bg-sky-50/60' : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={active}
                                  onChange={() => handleToggleSource(src)}
                                  className="mt-1 accent-sky-600"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                                    {src.sourceType === 'bank_tx' ? (
                                      <Landmark className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                                    ) : (
                                      <Vault className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                    )}
                                    <span className="truncate">{src.accountLabel}</span>
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 bg-slate-100 rounded text-slate-600">
                                      {src.ref}
                                    </span>
                                    {src.isInAdvanceGl && (
                                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-bold">
                                        {isAr ? 'مقدمة 1020407' : 'Adv 1020407'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {src.date} • {isAr ? 'المتاح للتخصيص:' : 'Avail:'}{' '}
                                    <span className="font-mono font-bold text-slate-800">
                                      {src.availableAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                    </span>
                                  </div>
                                </div>
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max={src.availableAmount}
                                value={val ?? ''}
                                placeholder="0.00"
                                onChange={(e) => handleSourceAmountChange(src, e.target.value)}
                                className="w-28 px-2 py-1 border border-slate-300 rounded-lg text-xs font-mono font-bold text-end bg-white"
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* RIGHT PANEL: OPEN SUPPLIER TRANCHES */}
                <div className="border border-slate-200 rounded-xl overflow-hidden flex flex-col bg-white">
                  <div className="bg-emerald-50 border-b border-emerald-200 px-3.5 py-2.5 flex items-center justify-between">
                    <div className="text-xs font-extrabold text-emerald-900">
                      {isAr
                        ? `٢- مستحقات المورد المفتوحة (${openTranches.length})`
                        : `2. Open Supplier Dues & Returns (${openTranches.length})`}
                    </div>
                    <button
                      type="button"
                      onClick={handleAutoFillFifo}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-lg text-[10px] font-bold transition cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{isAr ? 'توزيع تلقائي بالأقدمية' : 'Auto-Fill Oldest First'}</span>
                    </button>
                  </div>
                  <div className="p-3 space-y-2 max-h-72 overflow-y-auto">
                    {openTranches.length === 0 ? (
                      <div className="py-8 text-center text-slate-400 text-xs font-semibold">
                        {isAr ? 'لا توجد مستحقات مفتوحة لهذا المورد.' : 'No open dues for this supplier.'}
                      </div>
                    ) : (
                      openTranches.map((row) => {
                        const val = dueAmounts[row.id];
                        const active = val !== undefined && Number(val) !== 0;
                        const isReturn = row.docType === 'return';
                        return (
                          <div
                            key={row.id}
                            className={`p-2.5 rounded-xl border transition ${
                              active
                                ? isReturn
                                  ? 'border-amber-400 bg-amber-50/70'
                                  : 'border-emerald-400 bg-emerald-50/60'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={active}
                                  onChange={() => handleToggleDue(row)}
                                  className="mt-1 accent-emerald-600"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                                    <span className="font-mono">{row.docId || row.id}</span>
                                    <span
                                      className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                        isReturn
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {isReturn ? (isAr ? 'مرتجع' : 'RTN') : row.trancheLabel || 'GRN'}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {isAr ? 'الاستحقاق:' : 'Due:'} {row.dueDate || '—'} •{' '}
                                    {isAr ? 'المتبقي:' : 'Rem:'}{' '}
                                    <span className="font-mono font-bold text-slate-800">
                                      {Number(row.remainingAmount || 0).toLocaleString('en-US', {
                                        minimumFractionDigits: 2,
                                      })}
                                    </span>
                                  </div>
                                </div>
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                value={val ?? ''}
                                placeholder="0.00"
                                onChange={(e) => handleDueAmountChange(row, e.target.value)}
                                className="w-28 px-2 py-1 border border-slate-300 rounded-lg text-xs font-mono font-bold text-end bg-white"
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            {/* Footer Conservation Summary & Submit */}
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-slate-500">{isAr ? 'إجمالي الدفعات المختارة:' : 'Selected Payments:'}</span>{' '}
                  <span className="font-mono font-black text-sky-700">
                    {selectedSourcesTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">{isAr ? 'صافي المستحقات المحددة:' : 'Net Dues Selected:'}</span>{' '}
                  <span className="font-mono font-black text-emerald-700">
                    {dueSummary.net.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">{isAr ? 'الفرق:' : 'Diff:'}</span>{' '}
                  <span
                    className={`font-mono font-black ${
                      Math.abs(diffAmt) <= 0.05 ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {diffAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={submitting || Math.abs(diffAmt) > 0.05 || (selectedSourcesTotal <= 0 && dueSummary.ret <= 0)}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold transition cursor-pointer shadow-xs"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {submitting
                      ? isAr ? 'جاري التخصيص...' : 'Allocating...'
                      : isAr ? 'اعتماد تخصيص الدفعات' : 'Confirm Allocation'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

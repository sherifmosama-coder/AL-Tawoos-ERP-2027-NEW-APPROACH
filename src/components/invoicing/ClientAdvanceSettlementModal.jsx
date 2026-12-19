import React, { useState, useEffect, useMemo } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  X,
  Wallet,
  CheckSquare,
  Square,
  CheckCircle2,
  AlertTriangle,
  Wand2,
  Calendar,
} from 'lucide-react';
import { functions } from '../../firebase.js';
import { DOC_TYPES, formatSerialWithPrefix } from '../../utils/salesInvoicingEngine.js';

export default function ClientAdvanceSettlementModal({
  isOpen,
  onClose,
  advance,
  openInvoices = [],
  isAr = true,
  currentUser = {},
  onSuccess,
}) {
  const [selectedMap, setSelectedMap] = useState({});
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelectedMap({});
    setSettlementDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setErrorMsg('');
  }, [isOpen, advance?.id]);

  const availAdvance = useMemo(() => {
    return Math.max(0, Math.round((Number(advance?.remainingAmount) || 0) * 100) / 100);
  }, [advance]);

  const totalAllocated = useMemo(() => {
    return (
      Math.round(
        Object.values(selectedMap).reduce((s, v) => s + (Number(v) || 0), 0) * 100
      ) / 100
    );
  }, [selectedMap]);

  const remainingAfter = useMemo(() => {
    return Math.round((availAdvance - totalAllocated) * 100) / 100;
  }, [availAdvance, totalAllocated]);

  if (!isOpen || !advance) return null;

  const handleToggleInvoice = (inv) => {
    setErrorMsg('');
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[inv.docId] !== undefined) {
        delete next[inv.docId];
        return next;
      }
      const alreadyAllocated = Object.values(next).reduce((s, v) => s + (Number(v) || 0), 0);
      const room = Math.max(0, Math.round((availAdvance - alreadyAllocated) * 100) / 100);
      if (room <= 0.01) {
        setErrorMsg(
          isAr
            ? 'رصيد الدفعة المقدمة المتاح مستنفد بالكامل في الفواتير المختارة.'
            : 'Available advance balance is already fully allocated across selected invoices.'
        );
        return prev;
      }
      const defaultAmt = Math.min(Number(inv.remainingAmount) || 0, room);
      next[inv.docId] = Math.round(defaultAmt * 100) / 100;
      return next;
    });
  };

  const handleAmountChange = (docId, rawVal, maxInvRemaining) => {
    setErrorMsg('');
    if (rawVal === '') {
      setSelectedMap((prev) => ({ ...prev, [docId]: '' }));
      return;
    }
    const parsed = Math.max(0, Math.min(maxInvRemaining, Number(rawVal) || 0));
    setSelectedMap((prev) => ({
      ...prev,
      [docId]: Math.round(parsed * 100) / 100,
    }));
  };

  const handleAutoAllocateFifo = () => {
    setErrorMsg('');
    let budget = availAdvance;
    const next = {};
    const sorted = [...openInvoices].sort((a, b) =>
      String(a.date || a.invoiceDate || '').localeCompare(String(b.date || b.invoiceDate || ''))
    );
    for (const inv of sorted) {
      if (budget <= 0.01) break;
      const due = Math.max(0, Math.round((Number(inv.remainingAmount) || 0) * 100) / 100);
      if (due <= 0.01) continue;
      const take = Math.min(due, budget);
      next[inv.docId] = Math.round(take * 100) / 100;
      budget = Math.round((budget - take) * 100) / 100;
    }
    setSelectedMap(next);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    const allocations = Object.entries(selectedMap)
      .map(([docId, val]) => ({
        docId,
        amount: Math.round((Number(val) || 0) * 100) / 100,
      }))
      .filter((a) => a.amount > 0);

    if (allocations.length === 0) {
      setErrorMsg(
        isAr
          ? 'يرجى اختيار فاتورة واحدة على الأقل للتسوية.'
          : 'Please select at least one invoice to settle.'
      );
      return;
    }
    if (totalAllocated > availAdvance + 0.05) {
      setErrorMsg(
        isAr
          ? `إجمالي التسوية (${totalAllocated.toLocaleString()} ج.م) يتجاوز المتاح من الدفعة المقدمة (${availAdvance.toLocaleString()} ج.م).`
          : `Allocated total (${totalAllocated.toLocaleString()} EGP) exceeds remaining advance balance (${availAdvance.toLocaleString()} EGP).`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'financeApplyClientAdvanceToInvoices');
      const res = await fn({
        advanceId: advance.id,
        allocations,
        settlementDate,
        notes,
        currentUser,
      });
      if (onSuccess) onSuccess(res.data);
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || (isAr ? 'حدث خطأ أثناء تسوية الدفعة المقدمة' : 'Failed to settle customer advance'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 overflow-y-auto">
      <div
        className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col ${
          isAr ? 'text-right' : 'text-left'
        }`}
      >
        <div className="bg-gradient-to-r from-amber-600 to-orange-600 px-6 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-white/20 flex items-center justify-center">
              <Wallet className="h-5 w-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-black">
                {isAr ? 'تسوية دفعة عميل مقدمة على فواتير مستحقة' : 'Settle Customer Advance Against Invoices'}
              </h3>
              <p className="text-xs text-amber-100 font-mono">
                {advance.id} • {advance.clientName || advance.clientId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden text-xs">
          <div className="p-5 overflow-y-auto space-y-4 flex-1">
            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 font-bold flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Advance Summary Strip */}
            <div className="grid grid-cols-3 gap-3 bg-amber-50/70 border border-amber-200 rounded-2xl p-3">
              <div>
                <div className="text-[10px] text-amber-800 font-bold">
                  {isAr ? 'أصل الدفعة المقدمة' : 'Original Advance'}
                </div>
                <div className="font-mono font-black text-sm text-slate-900">
                  {Number(advance.originalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                </div>
              </div>
              <div>
                <div className="text-[10px] text-amber-800 font-bold">
                  {isAr ? 'تم تسويته مسبقاً' : 'Previously Applied'}
                </div>
                <div className="font-mono font-black text-sm text-slate-700">
                  {Number(advance.appliedAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                </div>
              </div>
              <div>
                <div className="text-[10px] text-amber-900 font-extrabold">
                  {isAr ? 'الرصيد المتاح للتسوية' : 'Available to Settle'}
                </div>
                <div className="font-mono font-black text-sm text-amber-900">
                  {availAdvance.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                </div>
              </div>
            </div>

            {/* Date + Notes + FIFO helper */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>{isAr ? 'تاريخ التسوية (القيد):' : 'Settlement Entry Date:'}</span>
                </label>
                <input
                  type="date"
                  value={settlementDate}
                  onChange={(e) => setSettlementDate(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات التسوية (اختياري):' : 'Settlement Notes (Optional):'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isAr ? 'توجيه العميل لتسوية فواتير...' : 'Client instruction...'}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-xl bg-white"
                />
              </div>
            </div>

            {/* Open Invoices List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-slate-800">
                  {isAr
                    ? `الفواتير / الإذون المستحقة للعميل (${openInvoices.length})`
                    : `Open Client Invoices / DNs (${openInvoices.length})`}
                </span>
                {openInvoices.length > 0 && (
                  <button
                    type="button"
                    onClick={handleAutoAllocateFifo}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-extrabold text-[11px] cursor-pointer"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>{isAr ? 'توزيع تلقائي بالأقدمية (FIFO)' : 'Auto-Allocate FIFO'}</span>
                  </button>
                )}
              </div>

              {openInvoices.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 text-center font-bold">
                  {isAr
                    ? 'لا توجد فواتير أو أذون تسليم مفتوحة غير مسددة لهذا العميل حالياً.'
                    : 'No open unpaid invoices or delivery notes found for this client.'}
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-1.5 pe-1">
                  {openInvoices.map((inv) => {
                    const isSelected = selectedMap[inv.docId] !== undefined;
                    const isDN = inv.docType === DOC_TYPES.DELIVERY_NOTE;
                    const serialLabel = inv.formattedSerial || formatSerialWithPrefix(inv.serialNo, inv.docType);
                    return (
                      <div
                        key={inv.docId}
                        className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 transition ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleInvoice(inv)}
                          className="flex items-center gap-2 text-start cursor-pointer flex-1 min-w-[200px]"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-300 shrink-0" />
                          )}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-black text-slate-900">#{serialLabel}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                isDN ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                              }`}
                            >
                              {isDN ? (isAr ? 'إذن' : 'DN') : (isAr ? 'ضريبية' : 'Tax')}
                            </span>
                            {inv.orderNo && (
                              <span className="text-[10px] font-mono text-slate-500">SO-{inv.orderNo}</span>
                            )}
                            <span className="text-[10px] font-mono text-slate-400">
                              {inv.date || inv.invoiceDate}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center gap-2">
                          <div className="text-end text-[10px] text-slate-500">
                            {isAr ? 'المستحق:' : 'Due:'}{' '}
                            <strong className="font-mono text-slate-900">
                              {Number(inv.remainingAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </strong>
                          </div>
                          {isSelected && (
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0.01"
                              max={Number(inv.remainingAmount || 0)}
                              value={selectedMap[inv.docId] === 0 || selectedMap[inv.docId] === '' || selectedMap[inv.docId] === undefined ? '' : selectedMap[inv.docId]}
                              placeholder="0.00"
                              onChange={(e) =>
                                handleAmountChange(inv.docId, e.target.value, Number(inv.remainingAmount || 0))
                              }
                              className="w-28 px-2 py-1 border border-emerald-400 rounded-lg font-mono font-black text-xs text-end bg-white text-emerald-900"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer Totals Preview */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
              <span>
                {isAr ? 'المبلغ المخصوم من الدفعة المقدمة:' : 'Applying From Advance:'}{' '}
                <strong className="font-mono text-indigo-900">
                  {totalAllocated.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                </strong>
              </span>
              <span className={remainingAfter < -0.01 ? 'text-rose-700' : 'text-slate-700'}>
                {isAr ? 'المتبقي بالدفعة بعد التسوية:' : 'Advance Balance After:'}{' '}
                <strong className="font-mono">
                  {remainingAfter.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                </strong>
              </span>
            </div>
          </div>

          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || totalAllocated <= 0 || remainingAfter < -0.05}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-black shadow-sm cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? (isAr ? 'جاري التسوية...' : 'Settling...')
                  : (isAr ? 'اعتماد التسوية وترحيل القيد (2020205 ← 1020301)' : 'Confirm Settlement & Post GL')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

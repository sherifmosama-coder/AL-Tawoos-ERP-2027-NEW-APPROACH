import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Calendar,
  CheckCircle2,
  Clock,
  Landmark,
  ArrowLeftRight,
  Scale,
  Paperclip,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Ban,
  FileSpreadsheet,
  Loader2,
  ArrowRightLeft,
  Printer,
  Lock,
} from 'lucide-react';
import { partitionRecordAttachments } from '../../utils/printedReceiptArchiveHelpers';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  BANK_TX_STATUS_MAP,
  BANK_TRANX_TYPE_MAP,
  resolveBankAccountGlCode,
  isFutureDoneValueDate,
  resolveDefaultDoneValueDate
} from '../../utils/bankEngine';
import { getCairoTodayDateKey } from '../../utils/cairoTime';
import { resolveTxUnallocatedAmount } from '../../utils/duesSyncHelpers';
import BankStatusIcon from './BankStatusIcon';

function extractOriginalInvoiceAmount(invData = {}) {
  const totals = invData.totals || invData.modelSnapshot?.totals || {};
  const grand = Number(totals.grandTotal ?? totals.totalAmount ?? invData.grandTotal ?? invData.totalAmount ?? NaN);
  if (Number.isFinite(grand) && grand > 0) return grand;
  const lines = Array.isArray(invData.modelSnapshot?.lines)
    ? invData.modelSnapshot.lines
    : Array.isArray(invData.lines)
      ? invData.lines
      : [];
  if (lines.length > 0) {
    return lines.reduce((sum, l) => {
      const ln = Number(l.netAmount || 0);
      const lv = Number(l.vatAmount || 0);
      const lw = Number(l.whtAmount || 0);
      return sum + Number(l.lineTotal ?? ln + lv - lw);
    }, 0);
  }
  return Number(totals.netTotal ?? invData.netTotal ?? 0) || 0;
}

export default function BankSmartChipPopover({
  anchorRect = null,
  chipType = null, // 'status' | 'dates' | 'counterparty' | 'accounting' | 'voucher'
  tx = null,
  account = null,
  accountingLinks = {},
  accountsList = [],
  canEdit = false,
  canReverse = false,
  isGeneralAdmin = false,
  isSaving = false,
  onClose = () => {},
  onQuickTransition = () => {},
  onJumpToTx = () => {},
  onOpenAttachment = () => {},
  onRequestReverse = () => {},
  isAr = true,
}) {
  const popRef = useRef(null);
  const cairoToday = getCairoTodayDateKey();
  const [quickValueDate, setQuickValueDate] = useState(
    () => resolveDefaultDoneValueDate(tx, cairoToday)
  );
  const [quickRefNumber, setQuickRefNumber] = useState(
    () => String(tx?.refNumber || tx?.chequeSerial || '')
  );
  const [voucherState, setVoucherState] = useState({
    loading: false,
    error: '',
    batch: null,
    rows: [],
  });

  useEffect(() => {
    setQuickValueDate(resolveDefaultDoneValueDate(tx, cairoToday));
    setQuickRefNumber(String(tx?.refNumber || tx?.chequeSerial || ''));
  }, [tx?.id, tx?.valueDate, tx?.expectedValueDate, tx?.postingDate, tx?.refNumber, tx?.chequeSerial, cairoToday]);

  useEffect(() => {
    if (chipType !== 'voucher' || !tx?.id) {
      setVoucherState({ loading: false, error: '', batch: null, rows: [] });
      return undefined;
    }

    let cancelled = false;

    async function loadVoucherBreakdown() {
      setVoucherState({ loading: true, error: '', batch: null, rows: [] });
      try {
        let batchData = null;
        if (tx.duesBatchId) {
          const bSnap = await getDoc(doc(db, 'dues_batches', tx.duesBatchId));
          if (bSnap.exists()) {
            batchData = { id: bSnap.id, ...bSnap.data() };
          }
        }

        const supplierItems =
          Array.isArray(batchData?.allocatedItems) && batchData.allocatedItems.length > 0 && batchData?.voucherKind !== 'client_collection'
            ? batchData.allocatedItems
            : Array.isArray(tx.duesItems) && tx.duesItems.length > 0
              ? tx.duesItems
              : [];

        const clientAllocs =
          Array.isArray(batchData?.allocations) && batchData.allocations.length > 0
            ? batchData.allocations
            : Array.isArray(tx.clientAllocation?.allocations) && tx.clientAllocation.allocations.length > 0
              ? tx.clientAllocation.allocations
              : [];

        const builtRows = [];

        if (supplierItems.length > 0) {
          const slice = supplierItems.slice(0, 20);
          const trancheSnaps = await Promise.all(
            slice.map((it) => {
              const tId = String(it.trancheId || it.id || '').trim();
              return tId ? getDoc(doc(db, 'dues_settlements', tId)).catch(() => null) : Promise.resolve(null);
            })
          );

          slice.forEach((it, idx) => {
            const snap = trancheSnaps[idx];
            const tData = snap && snap.exists() ? snap.data() : {};
            const origAmt = Number(
              tData.originalDueAmount ?? it.originalDueAmount ?? it.remainingBefore ?? 0
            );
            const confirmedAmt = Number(
              it.releasedAmount ?? it.allocatedAmount ?? it.amount ?? 0
            );
            const isReturn =
              String(it.docType || tData.docType || '').toLowerCase().includes('return') ||
              String(it.docType || tData.docType || '').toUpperCase() === 'RTN';
            builtRows.push({
              key: it.trancheId || it.id || `${idx}`,
              docId: it.docId || tData.docId || it.trancheId || '—',
              subCode: tData.poId || it.poId || '',
              docType: isReturn ? (isAr ? 'مرتجع' : 'RTN') : (it.docType || tData.docType || 'GRN'),
              isReturn,
              originalAmount: origAmt,
              confirmedAmount: confirmedAmt,
              remainingAfter: it.remainingAfter != null ? Number(it.remainingAfter) : tData.remainingAmount != null ? Number(tData.remainingAmount) : null,
            });
          });
        } else if (clientAllocs.length > 0) {
          const slice = clientAllocs.slice(0, 20);
          const invSnaps = await Promise.all(
            slice.map((a) => {
              const docId = String(a.docId || a.id || '').trim();
              return docId ? getDoc(doc(db, 'sales_invoices', docId)).catch(() => null) : Promise.resolve(null);
            })
          );

          slice.forEach((a, idx) => {
            const snap = invSnaps[idx];
            const invData = snap && snap.exists() ? snap.data() : null;
            const origAmt = invData ? extractOriginalInvoiceAmount(invData) : Number(a.originalAmount || 0);
            const confirmedAmt = Number(a.amount ?? a.allocatedAmount ?? 0);
            const serial = a.serialNo || invData?.serialNo || a.docId || a.id || '—';
            builtRows.push({
              key: a.docId || a.id || `${idx}`,
              docId: String(serial),
              subCode: a.orderNo || invData?.orderNo || '',
              docType: a.docType || invData?.docType || 'Invoice',
              isReturn: false,
              originalAmount: origAmt,
              confirmedAmount: confirmedAmt,
              remainingAfter: null,
            });
          });
        }

        if (!cancelled) {
          setVoucherState({
            loading: false,
            error: '',
            batch: batchData,
            rows: builtRows,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setVoucherState({
            loading: false,
            error: err?.message || 'Failed to load voucher details',
            batch: null,
            rows: [],
          });
        }
      }
    }

    loadVoucherBreakdown();
    return () => {
      cancelled = true;
    };
  }, [chipType, tx?.id, tx?.duesBatchId, tx?.clientAllocation, tx?.duesItems, isAr]);

  useEffect(() => {
    if (!anchorRect || !chipType) return undefined;
    const onMouseDown = (e) => {
      if (popRef.current && !popRef.current.contains(e.target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [anchorRect, chipType, onClose]);

  if (!anchorRect || !chipType || !tx) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const width = Math.min(360, vw - 24);
  const placeAbove = anchorRect.bottom + 310 > vh && anchorRect.top > 280;
  const top = placeAbove ? Math.max(12, anchorRect.top - 8) : Math.min(vh - 300, anchorRect.bottom + 6);
  const left = Math.max(12, Math.min(vw - width - 12, anchorRect.left));

  const statusMeta = BANK_TX_STATUS_MAP[tx.status] || BANK_TX_STATUS_MAP.not_yet;
  const typeMeta = BANK_TRANX_TYPE_MAP[tx.tranxType] || { labelAr: tx.tranxType, labelEn: tx.tranxType };
  const isLocked = Boolean(tx.isRevised) && !isGeneralAdmin;
  const isMirror = tx.linkKind === 'own_mirror';
  const editableNow = canEdit && !isLocked && !isMirror;
  const bankGl = resolveBankAccountGlCode(account || {}, accountingLinks, accountsList);
  const attachments = Array.isArray(tx.attachments) ? tx.attachments : [];
  const { standaloneMedia, printedReceipts } = partitionRecordAttachments(attachments);

  return createPortal(
    <div
      ref={popRef}
      dir={isAr ? 'rtl' : 'ltr'}
      style={{
        position: 'fixed',
        top: `${top}px`,
        left: `${left}px`,
        width: `${width}px`,
        transform: placeAbove ? 'translateY(-100%)' : 'none',
        zIndex: 95,
      }}
      className="bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {chipType === 'status' && <BankStatusIcon status={tx.status} className="h-3.5 w-3.5 shrink-0" />}
          {chipType === 'dates' && <Calendar className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
          {chipType === 'counterparty' && <Landmark className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
          {chipType === 'accounting' && <Scale className="h-3.5 w-3.5 text-violet-400 shrink-0" />}
          {chipType === 'voucher' && <FileSpreadsheet className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
          <span className="text-xs font-extrabold truncate">
            {chipType === 'status'
              ? (isAr ? 'حالة التنفيذ والمراجعة' : 'Execution Status & Clearing')
              : chipType === 'dates'
              ? (isAr ? 'دورة التواريخ الثلاثة' : '3-Date Lifecycle')
              : chipType === 'counterparty'
              ? (isAr ? 'الأطراف والمرجع والروابط' : 'Counterparty, Ref & Links')
              : chipType === 'voucher'
              ? (isAr ? 'تفصيل سند الصرف / التحصيل' : 'Payment / Collection Breakdown')
              : (isAr ? 'القيد المحاسبي والعمولة والمرفقات' : 'Accounting, Fees & Evidence')}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/15 text-slate-300 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-3 text-xs max-h-[65vh] overflow-y-auto">
        {chipType === 'status' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-500">
                {isAr ? 'الحالة الحالية:' : 'Current Status:'}
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${statusMeta.badgeClass}`}>
                <BankStatusIcon status={tx.status} className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? statusMeta.labelAr : statusMeta.labelEn}</span>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 bg-slate-50 border border-slate-200/80 rounded-xl p-2 text-[10px]">
              <div>
                <span className="text-slate-400 font-bold block">{isAr ? 'التسجيل' : 'Posting'}</span>
                <span className="font-mono font-bold text-slate-800">{tx.postingDate || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold block">{isAr ? 'المتوقع' : 'Expected'}</span>
                <span className="font-mono font-bold text-sky-700">{tx.expectedValueDate || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold block">{isAr ? 'الفعلي' : 'Value'}</span>
                <span className="font-mono font-extrabold text-emerald-700">{tx.valueDate || '—'}</span>
              </div>
            </div>

            {editableNow && tx.status !== 'cancelled' && tx.status !== 'rejected' && (() => {
              const refTrimmed = quickRefNumber.trim();
              const isChequeType = String(tx.tranxType || '').includes('cheque');
              const refExtraPatch =
                refTrimmed && refTrimmed !== String(tx.refNumber || tx.chequeSerial || '').trim()
                  ? {
                      refNumber: refTrimmed,
                      ...(isChequeType ? { chequeSerial: refTrimmed } : {}),
                    }
                  : null;
              const hasFutureQuickDate = isFutureDoneValueDate('done', quickValueDate, cairoToday);

              return (
                <div className="pt-2 border-t border-slate-100 space-y-2.5">
                  {(tx.status === 'draft' || tx.status === 'expected') && (
                    <div className="p-2.5 rounded-xl bg-purple-50/80 border border-purple-200 space-y-2">
                      <span className="text-[10px] font-extrabold text-purple-900 block">
                        {tx.status === 'draft'
                          ? (isAr ? 'اعتماد المسودة وترحيلها:' : 'Promote Draft:')
                          : (isAr ? 'ترقية التوقع إلى التزام بنكي:' : 'Commit Forecast to Not Yet:')}
                      </span>
                      <input
                        type="text"
                        value={quickRefNumber}
                        onChange={(e) => setQuickRefNumber(e.target.value)}
                        placeholder={
                          isAr
                            ? 'رقم المرجع / الشيك (مطلوب لـ معلق / منفذ — اختياري لـ متوقع)...'
                            : 'Ref / Cheque # (required for Not Yet & Done, optional for Expected)...'
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-purple-200 text-[11px] font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-400"
                      />
                      <div className={`grid gap-1.5 ${tx.status === 'draft' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        <button
                          type="button"
                          disabled={isSaving || !refTrimmed}
                          title={!refTrimmed ? (isAr ? 'أدخل رقم المرجع أو الشيك أولاً' : 'Enter Ref / Cheque # first') : ''}
                          onClick={() => onQuickTransition(tx, 'not_yet', '', refExtraPatch)}
                          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-yellow-100 hover:bg-yellow-200 text-yellow-900 border border-yellow-300 text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                        >
                          <BankStatusIcon status="not_yet" className="h-3.5 w-3.5 shrink-0" />
                          <span>{isAr ? 'معلق (Not Yet)' : 'Not Yet'}</span>
                        </button>
                        {tx.status === 'draft' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => onQuickTransition(tx, 'expected', '', refExtraPatch)}
                            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-100 hover:bg-sky-200 text-sky-900 border border-sky-300 text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            <BankStatusIcon status="expected" className="h-3.5 w-3.5 shrink-0" />
                            <span>{isAr ? 'متوقع (Expected)' : 'Expected'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {tx.status !== 'done' && (() => {
                    const needsRefForDone =
                      (tx.status === 'draft' || tx.status === 'expected') && !refTrimmed;
                    return (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="date"
                            max={cairoToday}
                            value={quickValueDate}
                            onChange={(e) => setQuickValueDate(e.target.value)}
                            className={`flex-1 px-2 py-1.5 rounded-xl border text-[11px] font-mono font-bold ${
                              hasFutureQuickDate
                                ? 'border-rose-400 bg-rose-50 text-rose-800'
                                : 'border-slate-200 text-slate-800'
                            }`}
                          />
                          <button
                            type="button"
                            disabled={isSaving || !quickValueDate || hasFutureQuickDate || needsRefForDone}
                            title={needsRefForDone ? (isAr ? 'أدخل رقم المرجع / الشيك أعلاه أولاً' : 'Enter Ref / Cheque # above first') : ''}
                            onClick={() => onQuickTransition(tx, 'done', quickValueDate, refExtraPatch)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{isAr ? 'تأكيد Done' : 'Confirm Done'}</span>
                          </button>
                        </div>
                        {hasFutureQuickDate && (
                          <p className="text-[10px] font-bold text-rose-600">
                            {isAr
                              ? 'لا يمكن أن يكون تاريخ القيمة الفعلي في المستقبل عند التنفيذ.'
                              : 'Value Date cannot be in the future for Done.'}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {tx.status === 'not_yet' && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => onQuickTransition(tx, 'expected', '')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-[11px] font-bold cursor-pointer"
                      >
                        <Clock className="h-3 w-3" />
                        <span>{isAr ? 'تحويل إلى متوقع' : 'Mark Expected'}</span>
                      </button>
                    )}
                    {canReverse && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => {
                          onClose();
                          onRequestReverse(tx);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                      >
                        <Ban className="h-3 w-3" />
                        <span>{isAr ? 'إلغاء / ارتداد' : 'Cancel / Reject'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {isLocked && (
              <div className="px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-800 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'الحركة مراجعة ومقفلة. قم بإلغاء المراجعة للتعديل.' : 'Marked Revised & locked.'}</span>
              </div>
            )}
          </>
        )}

        {chipType === 'dates' && (
          <div className="space-y-2">
            <div className="space-y-1.5 bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-bold">{isAr ? '١. تاريخ التسجيل (Posting):' : '1. Posting Date:'}</span>
                <span className="font-mono font-bold text-slate-800">{tx.postingDate || '—'}</span>
              </div>
              {(tx.documentDate || tx.chequeDueDate) && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 font-bold">{isAr ? 'تاريخ المستند / الشيك:' : 'Document / Cheque Date:'}</span>
                  <span className="font-mono font-bold text-indigo-700">{tx.documentDate || tx.chequeDueDate}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-bold">{isAr ? '٢. تاريخ القيمة المتوقع:' : '2. Expected Value Date:'}</span>
                <span className="font-mono font-bold text-sky-700">{tx.expectedValueDate || '—'}</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-bold">{isAr ? '٣. تاريخ القيمة الفعلي (Value):' : '3. Actual Value Date:'}</span>
                <span className={`font-mono font-extrabold ${tx.valueDate ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {tx.valueDate || (isAr ? 'بانتظار التحقق' : 'Pending')}
                </span>
              </div>
            </div>
            <p className="text-[10px] text-slate-400 font-semibold">
              {isAr
                ? 'لتغيير حالة التنفيذ أو الاعتماد، اضغط على أيقونة الحالة بجانب رقم الحركة.'
                : 'Click the status icon next to the transaction ID to change execution status.'}
            </p>
          </div>
        )}

        {chipType === 'counterparty' && (
          <div className="space-y-2">
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'نوع الحركة:' : 'Type:'}</span>
                <span className="font-bold text-slate-800">{isAr ? typeMeta.labelAr : typeMeta.labelEn}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'رقم المرجع / الشيك:' : 'Ref / Serial:'}</span>
                <span className="font-mono font-bold text-slate-900">{tx.refNumber || tx.chequeSerial || '—'}</span>
              </div>
              {tx.chequeBookId && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">{isAr ? 'دفتر الشيكات:' : 'Cheque Book:'}</span>
                  <span className="font-mono text-slate-700">{tx.chequeBookId}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'البنك المقابل:' : 'Counterparty Bank:'}</span>
                <span className="font-mono font-bold text-slate-800">{tx.counterpartyBankCode || '—'}</span>
              </div>
              {tx.toOwnAccountId && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">{isAr ? 'حسابنا المقابل:' : 'Own Mirror Account:'}</span>
                  <span className="font-bold text-cyan-800">{tx.toOwnAccountNameAr || tx.toOwnAccountId}</span>
                </div>
              )}
              {tx.linkedSafeId && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">{isAr ? 'الخزينة المرتبطة:' : 'Linked Safe:'}</span>
                  <span className="font-bold text-emerald-800">
                    {tx.linkedSafeNameAr || tx.linkedSafeId} ({tx.linkedCashTxId})
                  </span>
                </div>
              )}
            </div>

            {(tx.mirrorChildId || tx.parentTxId) && (
              <button
                type="button"
                onClick={() => {
                  onJumpToTx(tx.mirrorChildId || tx.parentTxId);
                  onClose();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-50 hover:bg-cyan-100 text-cyan-900 border border-cyan-200 text-[11px] font-extrabold cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>
                  {isAr
                    ? `الانتقال إلى الحركة المرتبطة (${tx.mirrorChildId || tx.parentTxId})`
                    : `Jump to Linked Row (${tx.mirrorChildId || tx.parentTxId})`}
                </span>
              </button>
            )}
          </div>
        )}

        {chipType === 'accounting' && (
          <div className="space-y-2.5">
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'حساب البنك بالأستاذ:' : 'Bank GL:'}</span>
                <span className="font-mono font-bold text-slate-900">{bankGl}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'الحساب المقابل:' : 'Counter GL:'}</span>
                <span className="font-mono font-bold text-slate-800">
                  {tx.counterAccountCode || 'AUTO'} {tx.counterAccountNameAr ? `(${tx.counterAccountNameAr})` : ''}
                </span>
              </div>
              {tx.partnerName && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">
                    {tx.partnerType === 'client' ? (isAr ? 'العميل:' : 'Client:') : (isAr ? 'المورد:' : 'Supplier:')}
                  </span>
                  <span className="font-bold text-indigo-800">{tx.partnerName}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'العمولة البنكية:' : 'Bank Fee:'}</span>
                <span className="font-mono font-bold text-purple-700">
                  {Number(tx.feeAmount || 0).toFixed(2)} {tx.currency || 'EGP'}
                  {tx.feeRuleSource ? ` (${tx.feeRuleSource})` : ''}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-bold">{isAr ? 'الوضع الضريبي:' : 'Ledger Scope:'}</span>
                <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                  <ShieldCheck className="h-3 w-3" />
                  <span>{tx.isTaxOfficial !== false ? (isAr ? 'رسمي (Official)' : 'Official') : (isAr ? 'داخلي فقط' : 'Internal Only')}</span>
                </span>
              </div>
            </div>

            {tx.feeChildId && (
              <button
                type="button"
                onClick={() => {
                  onJumpToTx(tx.feeChildId);
                  onClose();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-[11px] font-bold cursor-pointer"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{isAr ? `عرض سطر العمولة المرتبط (${tx.feeChildId})` : `View Fee Row (${tx.feeChildId})`}</span>
              </button>
            )}

            {standaloneMedia.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-extrabold text-slate-500 block">
                  {isAr ? `المرفقات والصور المستقلة (${standaloneMedia.length}):` : `Standalone Media & Docs (${standaloneMedia.length}):`}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {standaloneMedia.map((att, idx) => (
                    <button
                      key={att.id || idx}
                      type="button"
                      onClick={() => onOpenAttachment(att, attachments)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer max-w-full truncate"
                    >
                      <Paperclip className="h-3 w-3 shrink-0" />
                      <span className="truncate">{att.name || `Doc ${idx + 1}`}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {printedReceipts.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-slate-100">
                <span className="text-[10px] font-extrabold text-violet-800 flex items-center gap-1">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>
                    {isAr
                      ? `الإيصالات المطبوعة — للمعاينة فقط (${printedReceipts.length}):`
                      : `Printed Vouchers — Preview Only (${printedReceipts.length}):`}
                  </span>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {printedReceipts.map((prn, idx) => (
                    <button
                      key={prn.id || idx}
                      type="button"
                      onClick={() => onOpenAttachment(prn, attachments)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-900 border border-violet-200 text-[10px] font-extrabold cursor-pointer"
                    >
                      <Printer className="h-3 w-3 shrink-0 text-violet-700" />
                      <span className="font-mono">v{prn.version || idx + 1}</span>
                      {prn.printedAt && (
                        <span className="text-[9px] font-normal text-violet-700 font-mono">
                          ({String(prn.printedAt).slice(0, 10)})
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {chipType === 'voucher' && (() => {
          const isClient = tx.partnerType === 'client' || Boolean(tx.clientAllocation?.clientId);
          const totalAmount = Math.max(Number(tx.debit) || 0, Number(tx.credit) || 0);
          const allocAmt = Number(tx.allocatedAmount) || 0;
          const unallocAmt = resolveTxUnallocatedAmount(tx, totalAmount);

          const navigateToDues = () => {
            const detail = isClient
              ? { subTab: 'clients', clientId: tx.clientAllocation?.clientId || tx.partnerId }
              : {
                  subTab: 'suppliers',
                  supplierId: tx.partnerId,
                  ...(unallocAmt > 0.01 ? { openAllocModal: true } : {}),
                };
            window.__appFocusDuesTracking = detail;
            window.dispatchEvent(new CustomEvent('app_focus_dues_tracking', { detail }));
            window.dispatchEvent(
              new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'dues_tracking' } })
            );
            onClose();
          };

          return (
            <div className="space-y-2.5">
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-1 text-[11px]">
                {tx.duesBatchId && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">{isAr ? 'رقم الحافظة:' : 'Batch ID:'}</span>
                    <span className="font-mono font-extrabold text-amber-800">{tx.duesBatchId}</span>
                  </div>
                )}
                {tx.partnerName && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">
                      {isClient ? (isAr ? 'العميل:' : 'Client:') : (isAr ? 'المورد:' : 'Supplier:')}
                    </span>
                    <span className="font-extrabold text-slate-900 truncate">{tx.partnerName}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">{isAr ? 'إجمالي الحركة:' : 'Voucher Total:'}</span>
                  <span className="font-mono font-extrabold text-slate-900">
                    {totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {tx.currency || 'EGP'}
                  </span>
                </div>
                {unallocAmt > 0.01 && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">{isAr ? 'غير مخصص:' : 'Unallocated:'}</span>
                    <span className="font-mono font-extrabold text-amber-700">
                      {unallocAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {tx.currency || 'EGP'}
                    </span>
                  </div>
                )}
                {!unallocAmt && allocAmt > 0.01 && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">{isAr ? 'المبلغ المخصص:' : 'Allocated:'}</span>
                    <span className="font-mono font-extrabold text-emerald-700">
                      {allocAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {tx.currency || 'EGP'}
                    </span>
                  </div>
                )}
              </div>

              {voucherState.loading && (
                <div className="flex items-center justify-center gap-2 py-4 text-slate-500 font-bold text-[11px]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                  <span>{isAr ? 'جاري تحميل تفصيل الفواتير / أذون الاستلام...' : 'Loading GRN / Invoice breakdown...'}</span>
                </div>
              )}

              {!voucherState.loading && voucherState.error && (
                <div className="px-2.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                  {voucherState.error}
                </div>
              )}

              {!voucherState.loading && !voucherState.error && voucherState.rows.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-extrabold text-slate-500 block">
                    {isAr ? `بنود الحافظة (${voucherState.rows.length}):` : `Document Breakdown (${voucherState.rows.length}):`}
                  </span>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {voucherState.rows.map((r) => (
                      <div key={r.key} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-1 py-0.2 rounded text-[9px] font-extrabold uppercase ${
                                r.isReturn ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {r.docType}
                            </span>
                            <span className="font-mono font-extrabold text-slate-900 truncate">{r.docId}</span>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-slate-400 font-mono">
                            {r.originalAmount > 0 && (
                              <span>
                                {isAr ? 'أصلي:' : 'Orig:'}{' '}
                                {r.originalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                            {r.remainingAfter !== null && (
                              <span>
                                {isAr ? 'متبقي:' : 'Rem:'}{' '}
                                {r.remainingAfter.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`font-mono font-extrabold shrink-0 ${
                            r.isReturn ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {r.isReturn ? '-' : ''}
                          {r.confirmedAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!voucherState.loading && !voucherState.error && voucherState.rows.length === 0 && (
                <div className="px-2.5 py-2 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[10px] font-bold text-amber-800">
                  {isAr
                    ? 'لم يتم ربط فواتير أو أذون استلام محددة بعد. يمكنك الربط من متابعة المستحقات.'
                    : 'No specific GRNs/invoices linked yet. Allocate from #dues_tracking.'}
                </div>
              )}

              <button
                type="button"
                onClick={navigateToDues}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold cursor-pointer"
              >
                <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'فتح في متابعة المستحقات (#dues_tracking)' : 'Open in #dues_tracking'}</span>
              </button>
            </div>
          );
        })()}
      </div>
    </div>,
    document.body
  );
}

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
  Ban
} from 'lucide-react';
import {
  BANK_TX_STATUS_MAP,
  BANK_TRANX_TYPE_MAP,
  resolveBankAccountGlCode,
  isFutureDoneValueDate,
  resolveDefaultDoneValueDate
} from '../../utils/bankEngine';
import { getCairoTodayDateKey } from '../../utils/cairoTime';

export default function BankSmartChipPopover({
  anchorRect = null,
  chipType = null, // 'dates' | 'counterparty' | 'accounting'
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

  useEffect(() => {
    setQuickValueDate(resolveDefaultDoneValueDate(tx, cairoToday));
  }, [tx?.id, tx?.valueDate, tx?.expectedValueDate, tx?.postingDate, cairoToday]);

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
          {chipType === 'dates' && <Calendar className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
          {chipType === 'counterparty' && <Landmark className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
          {chipType === 'accounting' && <Scale className="h-3.5 w-3.5 text-violet-400 shrink-0" />}
          <span className="text-xs font-extrabold truncate">
            {chipType === 'dates'
              ? (isAr ? 'دورة التواريخ الثلاثة والحالة' : '3-Date Lifecycle & Clearing')
              : chipType === 'counterparty'
              ? (isAr ? 'الأطراف والمرجع والروابط' : 'Counterparty, Ref & Links')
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
        {chipType === 'dates' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-500">
                {isAr ? 'الحالة الحالية:' : 'Current Status:'}
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${statusMeta.badgeClass}`}>
                {isAr ? statusMeta.labelAr : statusMeta.labelEn}
              </span>
            </div>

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
                <span className="font-mono font-bold text-amber-700">{tx.expectedValueDate || '—'}</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-bold">{isAr ? '٣. تاريخ القيمة الفعلي (Value):' : '3. Actual Value Date:'}</span>
                <span className={`font-mono font-extrabold ${tx.valueDate ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {tx.valueDate || (isAr ? 'بانتظار التحقق' : 'Pending')}
                </span>
              </div>
            </div>

            {editableNow && tx.status !== 'cancelled' && tx.status !== 'rejected' && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                {tx.status !== 'done' && (() => {
                  const hasFutureQuickDate = isFutureDoneValueDate('done', quickValueDate, cairoToday);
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
                          disabled={isSaving || !quickValueDate || hasFutureQuickDate}
                          onClick={() => onQuickTransition(tx, 'done', quickValueDate)}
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
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer"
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
            )}

            {isLocked && (
              <div className="px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-800 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'الحركة مراجعة ومقفلة. قم بإلغاء المراجعة للتعديل.' : 'Marked Revised & locked.'}</span>
              </div>
            )}
          </>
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

            {attachments.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-extrabold text-slate-500 block">
                  {isAr ? `المرفقات (${attachments.length}):` : `Attachments (${attachments.length}):`}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((att, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => onOpenAttachment(att)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer max-w-full truncate"
                    >
                      <Paperclip className="h-3 w-3 shrink-0" />
                      <span className="truncate">{att.name || `Doc ${idx + 1}`}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

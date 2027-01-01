import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Calculator,
  X,
  Warehouse,
  User,
  Calendar,
  Hash,
  FileText,
  ExternalLink,
  Package,
} from 'lucide-react';
import {
  formatBreakdownSummary,
  formatBreakdownWithNotes,
  buildBreakdownDisplayRows,
} from '../../utils/multiplierCountHelpers';

/**
 * Read-only audit modal displaying exact physical count calculator steps
 * (multipliers, subtotals, full Bay/location notes, loose qty, total) plus
 * source metadata (counted by, date, warehouse, batch/lot, doc/session ref,
 * and optional direct link to the source tab).
 *
 * Supports single `countBreakdown` or multiple `lots` (e.g. multi-warehouse opening balances).
 */
export function CountBreakdownAuditModal({
  isOpen,
  onClose,
  isAr = false,
  itemTitle = '',
  itemCode = '',
  unitLabel = '',
  sourceLabelAr = 'تفاصيل العد بالحاسبة',
  sourceLabelEn = 'Count Calculator Breakdown',
  sourceHash = '',
  countBreakdown = null,
  meta = null,
  lots = null,
}) {
  const normalizedLots = useMemo(() => {
    if (Array.isArray(lots) && lots.length > 0) {
      return lots.map((lot, idx) => ({
        key: lot.id || lot.ledgerId || lot.lotNumber || `lot_${idx}`,
        warehouse: lot.warehouse || '',
        batchNo: lot.batchNo || lot.lotNumber || '',
        qty: Number(lot.qty ?? 0),
        unit: lot.unit || unitLabel || '',
        unitPrice: lot.unitPrice,
        countedBy: lot.countedBy || lot.receivedBy || meta?.countedBy || '',
        date: lot.date || lot.receiptDate || meta?.date || '',
        docRef: lot.docRef || lot.id || meta?.docRef || '',
        sourceHash: lot.sourceHash || sourceHash || '',
        breakdown: buildBreakdownDisplayRows(lot.countBreakdown),
        notes: lot.notes || '',
      }));
    }
    return [
      {
        key: 'single',
        warehouse: meta?.warehouse || '',
        batchNo: meta?.batchNo || '',
        qty: meta?.qty,
        unit: meta?.unit || unitLabel || '',
        unitPrice: meta?.unitPrice,
        countedBy: meta?.countedBy || '',
        date: meta?.date || '',
        docRef: meta?.docRef || '',
        sourceHash: meta?.sourceHash || sourceHash || '',
        breakdown: buildBreakdownDisplayRows(countBreakdown),
        notes: meta?.notes || '',
      },
    ];
  }, [lots, countBreakdown, meta, unitLabel, sourceHash]);

  if (!isOpen || typeof document === 'undefined') return null;

  const navigateToSource = (targetHash) => {
    if (!targetHash) return;
    window.location.hash = targetHash.startsWith('#') ? targetHash : `#${targetHash}`;
    onClose?.();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? sourceLabelAr : sourceLabelEn}
      dir={isAr ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand-600 flex items-center justify-center shrink-0">
              <Calculator className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black truncate">
                  {isAr ? sourceLabelAr : sourceLabelEn}
                </h3>
                {itemCode && (
                  <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-mono font-bold text-sky-200">
                    {itemCode}
                  </span>
                )}
              </div>
              {itemTitle && (
                <p className="text-[11px] text-slate-300 font-semibold truncate mt-0.5">
                  {itemTitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {normalizedLots.map((lot, lotIdx) => {
            const hasMeta =
              lot.warehouse || lot.batchNo || lot.countedBy || lot.date || lot.docRef;
            const unitSuffix = lot.unit || unitLabel;
            const bd = lot.breakdown;

            return (
              <div
                key={lot.key}
                className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden"
              >
                {/* Lot / Audit Metadata Strip */}
                {(hasMeta || normalizedLots.length > 1) && (
                  <div className="px-3.5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      {normalizedLots.length > 1 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-white font-bold text-[10px]">
                          <Package className="w-3 h-3" />
                          {isAr ? `لوط #${lotIdx + 1}` : `Lot #${lotIdx + 1}`}
                        </span>
                      )}
                      {lot.warehouse && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-bold text-slate-700">
                          <Warehouse className="w-3 h-3 text-slate-500" />
                          <span>{lot.warehouse}</span>
                        </span>
                      )}
                      {lot.batchNo && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 font-mono font-bold text-indigo-800">
                          <Hash className="w-3 h-3 text-indigo-500" />
                          <span>{lot.batchNo}</span>
                        </span>
                      )}
                      {lot.date && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono font-bold text-slate-700">
                          <Calendar className="w-3 h-3 text-slate-500" />
                          <span>{lot.date}</span>
                        </span>
                      )}
                      {lot.countedBy && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">
                          <User className="w-3 h-3 text-emerald-600" />
                          <span>{lot.countedBy}</span>
                        </span>
                      )}
                      {lot.docRef && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 font-mono font-bold text-amber-900">
                          <FileText className="w-3 h-3 text-amber-600" />
                          <span>{lot.docRef}</span>
                        </span>
                      )}
                    </div>

                    {lot.sourceHash && normalizedLots.length > 1 && (
                      <button
                        type="button"
                        onClick={() => navigateToSource(lot.sourceHash)}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-brand-700 hover:text-brand-800 hover:underline cursor-pointer"
                      >
                        <span>{isAr ? 'فتح المصدر' : 'Open Source'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {/* Calculation Steps Table */}
                <div className="p-3">
                  {bd.hasBreakdown ? (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold">
                            <th className="py-1.5 px-2.5 text-center w-8">#</th>
                            <th className="py-1.5 px-2.5 text-center">
                              {isAr ? 'العدد' : 'Count'}
                            </th>
                            <th className="py-1.5 px-1 text-center w-6">×</th>
                            <th className="py-1.5 px-2.5 text-center">
                              {isAr ? 'في المجموعة' : 'Per Group'}
                            </th>
                            <th className="py-1.5 px-2.5 text-center">
                              {isAr ? 'الإجمالي الفرعي' : 'Subtotal'}
                            </th>
                            <th className="py-1.5 px-2.5 text-start">
                              {isAr ? 'ملاحظة / موقع الرصة' : 'Note / Bay Location'}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {bd.pairs.map((p, idx) => (
                            <tr key={idx} className="hover:bg-slate-50">
                              <td className="py-2 px-2.5 text-center font-mono text-slate-400 font-bold">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono font-black text-slate-900">
                                {p.count.toLocaleString()}
                              </td>
                              <td className="py-2 px-1 text-center font-black text-slate-400">×</td>
                              <td className="py-2 px-2.5 text-center font-mono font-bold text-slate-800">
                                {p.unitsPerGroup.toLocaleString()}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono font-black text-brand-700">
                                = {p.subtotal.toLocaleString()}
                              </td>
                              <td className="py-2 px-2.5 text-slate-700 font-medium whitespace-normal break-words">
                                {p.note || <span className="text-slate-300">—</span>}
                              </td>
                            </tr>
                          ))}
                          {bd.looseQty > 0 && (
                            <tr className="bg-amber-50/40">
                              <td className="py-2 px-2.5 text-center font-black text-amber-600">+</td>
                              <td colSpan={3} className="py-2 px-2.5 text-start font-bold text-amber-900">
                                {isAr ? 'إضافي / فرط' : 'Loose / Extra Units'}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono font-black text-amber-800">
                                + {bd.looseQty.toLocaleString()}
                              </td>
                              <td className="py-2 px-2.5 text-slate-400">—</td>
                            </tr>
                          )}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-900 text-white">
                            <td colSpan={4} className="py-2 px-3 text-start font-bold text-[11px]">
                              {isAr ? 'إجمالي خطوات الحاسبة' : 'Calculator Total'}
                            </td>
                            <td colSpan={2} className="py-2 px-3 text-end font-mono font-black text-sm">
                              {bd.total.toLocaleString()}
                              {unitSuffix ? ` ${unitSuffix}` : ''}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-300 bg-white px-3.5 py-3 text-xs text-slate-600 flex items-center justify-between gap-2">
                      <span>
                        {isAr
                          ? 'إدخال رقمي مباشر — لا توجد خطوات حاسبة مسجلة لهذا السجل.'
                          : 'Direct numeric entry — no calculator steps recorded for this entry.'}
                      </span>
                      {lot.qty !== undefined && lot.qty !== null && (
                        <span className="font-mono font-black text-slate-900 shrink-0">
                          {Number(lot.qty).toLocaleString()}
                          {unitSuffix ? ` ${unitSuffix}` : ''}
                        </span>
                      )}
                    </div>
                  )}

                  {lot.notes && (
                    <p className="mt-2 text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                      <span className="font-bold text-slate-700">
                        {isAr ? 'ملاحظات السجل: ' : 'Record notes: '}
                      </span>
                      {lot.notes}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {sourceHash ? (
            <button
              type="button"
              onClick={() => navigateToSource(sourceHash)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-50 border border-brand-200 hover:bg-brand-100 text-xs font-bold text-brand-700 transition cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{isAr ? 'الانتقال إلى الشاشة المصدر' : 'Open Source Tab'}</span>
            </button>
          ) : (
            <div />
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Compact clickable audit pill showing a count calculator formula (e.g. `10×70 + 5 = 705`).
 * Clicking opens the read-only `CountBreakdownAuditModal` with full pairs, subtotals,
 * Bay/location notes, and audit metadata.
 */
export default function CountBreakdownAuditBadge({
  countBreakdown = null,
  lots = null,
  isAr = false,
  itemTitle = '',
  itemCode = '',
  unitLabel = '',
  sourceLabelAr = 'تفاصيل العد بالحاسبة',
  sourceLabelEn = 'Count Calculator Breakdown',
  sourceHash = '',
  meta = null,
  showWhenEmpty = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);

  const hasLots = Array.isArray(lots) && lots.length > 0;
  const lotWithBreakdown = hasLots ? lots.find((l) => formatBreakdownSummary(l?.countBreakdown, { isAr })) : null;
  const activeBreakdown = countBreakdown || lotWithBreakdown?.countBreakdown || null;
  const formula = formatBreakdownSummary(activeBreakdown, { isAr });
  const tooltip = formatBreakdownWithNotes(activeBreakdown, { isAr });

  if (!formula && !hasLots && !showWhenEmpty) return null;

  const badgeText = hasLots && lots.length > 1
    ? `${isAr ? `${lots.length} لوطات` : `${lots.length} lots`}${formula ? ` • ${formula}` : ''}`
    : formula || (isAr ? 'تفاصيل العد' : 'Breakdown');

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={
          tooltip
            ? `${isAr ? 'اضغط لعرض تفاصيل الحاسبة والملاحظات:' : 'Click to view calculator steps & notes:'} ${tooltip}`
            : isAr
            ? 'عرض تفاصيل العد للمراجعة'
            : 'View count breakdown for audit'
        }
        className={
          className ||
          'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-700 text-[10px] font-mono font-bold transition cursor-pointer max-w-full'
        }
      >
        <Calculator className="w-3 h-3 shrink-0" />
        <span className="truncate">{badgeText}</span>
      </button>

      {open && (
        <CountBreakdownAuditModal
          isOpen={open}
          onClose={() => setOpen(false)}
          isAr={isAr}
          itemTitle={itemTitle}
          itemCode={itemCode}
          unitLabel={unitLabel}
          sourceLabelAr={sourceLabelAr}
          sourceLabelEn={sourceLabelEn}
          sourceHash={sourceHash}
          countBreakdown={countBreakdown}
          meta={meta}
          lots={lots}
        />
      )}
    </>
  );
}

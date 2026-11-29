import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Package, ChevronDown, X } from 'lucide-react';
import AnchoredPortalPopover from './AnchoredPortalPopover';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/**
 * Compact Quantities Chip showing total cases/cartons in an issued invoice/DN
 * alongside an edge-safe styled tooltip/popover (hover or click) listing every
 * product name, qty (+bonus), and unit/line price.
 */
export default function InvoiceQuantitiesChip({
  docItem = {},
  parentOrder = {},
  isAr = true,
}) {
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const hoverCloseTimer = useRef(null);

  const isOpen = pinnedOpen || hoverOpen;

  useEffect(() => {
    if (!pinnedOpen) return undefined;
    const handleClickOutside = (e) => {
      if (
        wrapRef.current &&
        !wrapRef.current.contains(e.target) &&
        !e.target?.closest?.('[data-anchored-popover="true"]')
      ) {
        setPinnedOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [pinnedOpen]);

  useEffect(
    () => () => {
      if (hoverCloseTimer.current) clearTimeout(hoverCloseTimer.current);
    },
    []
  );

  const lines = useMemo(() => {
    const snapLines = docItem?.modelSnapshot?.lines;
    if (Array.isArray(snapLines) && snapLines.length > 0) return snapLines;
    const docLines = docItem?.lines;
    if (Array.isArray(docLines) && docLines.length > 0) return docLines;
    return Array.isArray(parentOrder?.lines) ? parentOrder.lines : [];
  }, [docItem?.modelSnapshot?.lines, docItem?.lines, parentOrder?.lines]);

  const { totalPaid, totalBonus, totalCases } = useMemo(() => {
    const paidFromTotals = docItem?.totals?.totalQty;
    const bonusFromTotals = docItem?.totals?.totalBonus;
    if (paidFromTotals !== undefined && paidFromTotals !== null) {
      const p = Number(paidFromTotals || 0);
      const b = Number(bonusFromTotals || 0);
      return { totalPaid: p, totalBonus: b, totalCases: p + b };
    }
    let p = 0;
    let b = 0;
    lines.forEach((l) => {
      p += Number(l?.qty || 0);
      b += Number(l?.bonus || 0);
    });
    return { totalPaid: p, totalBonus: b, totalCases: p + b };
  }, [docItem?.totals?.totalQty, docItem?.totals?.totalBonus, lines]);

  const scheduleHoverOpen = () => {
    if (hoverCloseTimer.current) clearTimeout(hoverCloseTimer.current);
    setHoverOpen(true);
  };

  const scheduleHoverClose = () => {
    if (hoverCloseTimer.current) clearTimeout(hoverCloseTimer.current);
    hoverCloseTimer.current = setTimeout(() => {
      setHoverOpen(false);
    }, 140);
  };

  return (
    <div
      ref={wrapRef}
      className="relative inline-block"
      onMouseEnter={scheduleHoverOpen}
      onMouseLeave={scheduleHoverClose}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setPinnedOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
          isOpen
            ? 'bg-indigo-100 text-indigo-950 border-indigo-400 ring-2 ring-indigo-500/20'
            : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
        }`}
      >
        <Package className="w-3 h-3 text-indigo-600 shrink-0" />
        <span className="font-mono font-black">{totalCases}</span>
        <span>{isAr ? 'كرتونة' : totalCases === 1 ? 'case' : 'cases'}</span>
        {totalBonus > 0 && (
          <span className="text-[10px] font-mono font-bold text-emerald-700">
            (+{totalBonus})
          </span>
        )}
        <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      <AnchoredPortalPopover
        isOpen={isOpen}
        anchorRef={buttonRef}
        preferredAlign="auto"
        preferredSide="bottom"
        dir={isAr ? 'rtl' : 'ltr'}
        zIndexClass="z-[95]"
      >
        <div
          onMouseEnter={scheduleHoverOpen}
          onMouseLeave={scheduleHoverClose}
          onClick={(e) => e.stopPropagation()}
          className="w-[360px] max-w-[92vw] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden text-xs"
        >
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="font-black text-slate-900 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {isAr
                  ? `الأصناف والكميات والأسعار (${lines.length})`
                  : `Line Items, Qty & Prices (${lines.length})`}
              </span>
            </span>
            {pinnedOpen && (
              <button
                type="button"
                onClick={() => {
                  setPinnedOpen(false);
                  setHoverOpen(false);
                }}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {lines.length === 0 ? (
              <div className="p-4 text-center text-slate-400 font-bold text-[11px]">
                {isAr ? 'لا توجد بنود مسجلة' : 'No line items found'}
              </div>
            ) : (
              lines.map((line, idx) => {
                const name = isAr
                  ? line.nameAr || line.productNameAr || line.nameEn || line.productNameEn || '—'
                  : line.nameEn || line.productNameEn || line.nameAr || line.productNameAr || '—';
                const qty = Number(line.qty || 0);
                const bonus = Number(line.bonus || 0);
                const unitPrice = Number(
                  line.adjustedUnitPrice ??
                    line.baseUnitPrice ??
                    line.detectedUnitPrice ??
                    line.unitPrice ??
                    0
                );
                const lineVal = Number(
                  line.grossLineTotal ?? line.netAmount ?? qty * unitPrice
                );

                return (
                  <div
                    key={line.lineKey || line.productId || idx}
                    className="px-3 py-2 flex items-start justify-between gap-2 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800 text-[11.5px] leading-snug break-words">
                        {name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        {isAr ? 'سعر الوحدة:' : 'Unit:'} {fmtMoney(unitPrice)} EGP
                      </div>
                    </div>

                    <div className="text-end shrink-0">
                      <div className="font-mono font-black text-slate-900 text-[11.5px]">
                        {qty}
                        {bonus > 0 && (
                          <span className="text-emerald-700 ms-1">+{bonus}</span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono font-bold text-indigo-700">
                        {fmtMoney(lineVal)} EGP
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] font-bold">
            <span className="text-slate-600">
              {isAr ? 'إجمالي الكراتين:' : 'Total Cases:'}{' '}
              <strong className="font-mono text-slate-900">{totalCases}</strong>
              {totalBonus > 0 && (
                <span className="text-emerald-700 font-mono ms-1">
                  ({totalPaid} + {totalBonus})
                </span>
              )}
            </span>
            {docItem?.hideBonus && (
              <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                {isAr ? 'البونص مخفي بالمطبوع' : 'Bonus Hidden on Print'}
              </span>
            )}
          </div>
        </div>
      </AnchoredPortalPopover>
    </div>
  );
}

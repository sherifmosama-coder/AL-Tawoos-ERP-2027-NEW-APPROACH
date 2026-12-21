import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Calculator, Plus, Trash2, X, Check } from 'lucide-react';
import {
  createEmptyPair,
  normalizeCountBreakdown,
  computeMultiplierTotal,
  formatBreakdownSummary,
  roundCountQty,
} from '../../utils/multiplierCountHelpers';

/**
 * Reusable interactive multi-pair multiplier count widget.
 * Supports unlimited `Count × Units/Group (+ Note)` rows plus optional loose quantity.
 *
 * Designed per `DESIGN.md` & `PRODUCT.md`:
 * - Virtual `placeholder="0"` (never pre-fills literal `0` in empty numeric inputs)
 * - `brand-600` primary action
 * - Logical RTL properties (`ps`/`pe`/`ms`/`me`)
 * - Modals use `role="dialog" aria-modal="true"` and do NOT close on Escape
 */
export default function MultiplierCountInput({
  value = '',
  breakdown = null,
  onChange,
  disabled = false,
  isAr = false,
  defaultUnitsPerGroup = '',
  groupLabelAr = 'عدد المجموعات / الباليتات',
  groupLabelEn = 'Groups / Pallets',
  unitLabelAr = 'وحدة / كرتونة بالمجموعة',
  unitLabelEn = 'Units / Group',
  looseLabelAr = 'إضافي / فرط',
  looseLabelEn = 'Loose Units',
  resultUnitLabelAr = 'كرتونة',
  resultUnitLabelEn = 'ctns',
  titleAr = 'حاسبة الجرد التفاعلية (الضرب والجمع)',
  titleEn = 'Interactive Multiplier Count Calculator',
  itemSubtitle = '',
  compact = false,
  triggerClassName = '',
  className = '',
}) {
  const [isOpen, setIsOpen] = useState(false);

  const controlledBreakdown = useMemo(
    () => normalizeCountBreakdown(breakdown || value, defaultUnitsPerGroup),
    [breakdown, value, defaultUnitsPerGroup]
  );

  // Local draft used strictly inside compact modal mode until "Apply Total"
  const [draftPairs, setDraftPairs] = useState(controlledBreakdown.pairs);
  const [draftLoose, setDraftLoose] = useState(controlledBreakdown.looseQty);

  useEffect(() => {
    if (isOpen) {
      const next = normalizeCountBreakdown(breakdown || value, defaultUnitsPerGroup);
      setDraftPairs(next.pairs.length > 0 ? next.pairs : [createEmptyPair(defaultUnitsPerGroup)]);
      setDraftLoose(next.looseQty);
    }
  }, [isOpen, breakdown, value, defaultUnitsPerGroup]);

  const activePairs = compact ? draftPairs : controlledBreakdown.pairs;
  const activeLoose = compact ? draftLoose : controlledBreakdown.looseQty;

  const liveTotal = useMemo(
    () => computeMultiplierTotal(activePairs, activeLoose === '' ? 0 : Number(activeLoose)),
    [activePairs, activeLoose]
  );

  const emitInlineChange = (nextPairs, nextLoose) => {
    const cleanLoose = nextLoose === '' ? '' : Math.max(0, Number(nextLoose) || 0);
    const total = computeMultiplierTotal(nextPairs, cleanLoose === '' ? 0 : cleanLoose);
    onChange?.({
      total,
      breakdown: {
        pairs: nextPairs,
        looseQty: cleanLoose,
        total,
      },
    });
  };

  const handlePairChange = (idx, field, rawVal) => {
    if (disabled) return;
    const nextPairs = activePairs.map((p, i) => {
      if (i !== idx) return p;
      if (field === 'note') {
        return { ...p, note: rawVal };
      }
      return {
        ...p,
        [field]: rawVal === '' ? '' : Math.max(0, roundCountQty(rawVal)),
      };
    });
    if (compact) {
      setDraftPairs(nextPairs);
    } else {
      emitInlineChange(nextPairs, activeLoose);
    }
  };

  const handleAddPair = () => {
    if (disabled) return;
    const nextPairs = [...activePairs, createEmptyPair(defaultUnitsPerGroup)];
    if (compact) {
      setDraftPairs(nextPairs);
    } else {
      emitInlineChange(nextPairs, activeLoose);
    }
  };

  const handleRemovePair = (idx) => {
    if (disabled) return;
    const nextPairs =
      activePairs.length <= 1
        ? [createEmptyPair(defaultUnitsPerGroup)]
        : activePairs.filter((_, i) => i !== idx);
    if (compact) {
      setDraftPairs(nextPairs);
    } else {
      emitInlineChange(nextPairs, activeLoose);
    }
  };

  const handleLooseChange = (rawVal) => {
    if (disabled) return;
    const parsed = rawVal === '' ? '' : Math.max(0, roundCountQty(rawVal));
    if (compact) {
      setDraftLoose(parsed);
    } else {
      emitInlineChange(activePairs, parsed);
    }
  };

  const handleApplyModal = () => {
    const cleanLoose = draftLoose === '' ? '' : Math.max(0, Number(draftLoose) || 0);
    const total = computeMultiplierTotal(draftPairs, cleanLoose === '' ? 0 : cleanLoose);
    const nonEmptyPairs = draftPairs.filter(
      (p) =>
        (p.count !== '' && Number(p.count) > 0) ||
        (p.unitsPerGroup !== '' && Number(p.unitsPerGroup) > 0) ||
        String(p.note || '').trim()
    );
    onChange?.({
      total,
      breakdown:
        nonEmptyPairs.length > 0 || (cleanLoose !== '' && Number(cleanLoose) > 0)
          ? {
              pairs: nonEmptyPairs.length > 0 ? nonEmptyPairs : [createEmptyPair(defaultUnitsPerGroup)],
              looseQty: cleanLoose,
              total,
            }
          : null,
    });
    setIsOpen(false);
  };

  const handleClearModal = () => {
    if (disabled) return;
    setDraftPairs([createEmptyPair(defaultUnitsPerGroup)]);
    setDraftLoose('');
  };

  const formulaSummary = formatBreakdownSummary(breakdown, { isAr, showTotal: false });
  const resultUnit = isAr ? resultUnitLabelAr : resultUnitLabelEn;

  const editorBody = (
    <div className={`space-y-2.5 ${className}`}>
      <div className="space-y-2">
        {activePairs.map((pair, idx) => {
          const c = Number(pair.count);
          const u = Number(pair.unitsPerGroup);
          const rowSubtotal =
            Number.isFinite(c) && c > 0 && Number.isFinite(u) && u > 0
              ? roundCountQty(c * u)
              : 0;

          return (
            <div
              key={idx}
              className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 border border-slate-200"
            >
              <div className="col-span-4 sm:col-span-3">
                <label className="block text-[10px] font-bold text-slate-500 mb-1 truncate">
                  {isAr ? groupLabelAr : groupLabelEn}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  disabled={disabled}
                  value={pair.count === '' ? '' : pair.count}
                  onChange={(e) => handlePairChange(idx, 'count', e.target.value)}
                  placeholder="0"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                />
              </div>

              <div className="col-span-1 text-center font-black text-slate-400 text-sm pt-4 select-none">
                ×
              </div>

              <div className="col-span-4 sm:col-span-3">
                <label className="block text-[10px] font-bold text-slate-500 mb-1 truncate">
                  {isAr ? unitLabelAr : unitLabelEn}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  disabled={disabled}
                  value={pair.unitsPerGroup === '' ? '' : pair.unitsPerGroup}
                  onChange={(e) => handlePairChange(idx, 'unitsPerGroup', e.target.value)}
                  placeholder={defaultUnitsPerGroup ? String(defaultUnitsPerGroup) : '0'}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                />
              </div>

              <div className="col-span-3 sm:col-span-2 text-center pt-4">
                <span className="inline-flex items-center justify-center w-full h-9 px-2 rounded-lg bg-brand-50 border border-brand-200 font-mono text-xs font-black text-brand-700">
                  = {rowSubtotal.toLocaleString()}
                </span>
              </div>

              <div className="col-span-10 sm:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 mb-1 truncate">
                  {isAr ? 'ملاحظة / موقع' : 'Note / Bay'}
                </label>
                <input
                  type="text"
                  disabled={disabled}
                  value={pair.note || ''}
                  onChange={(e) => handlePairChange(idx, 'note', e.target.value)}
                  placeholder={isAr ? 'مثال: رصة أ' : 'e.g. Bay A'}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                />
              </div>

              <div className="col-span-2 sm:col-span-1 flex justify-end pt-4">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleRemovePair(idx)}
                  aria-label={isAr ? 'حذف الصف' : 'Remove pair'}
                  title={isAr ? 'حذف الصف' : 'Remove pair'}
                  className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Controls Row: + Add Pair | + Loose Units | Live Grand Total */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={handleAddPair}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-brand-400 bg-brand-50/70 hover:bg-brand-100/70 text-brand-700 text-[11px] font-black transition cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isAr ? 'إضافة صف ضرب جديد' : 'Add Pair'}</span>
          </button>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
              + {isAr ? looseLabelAr : looseLabelEn}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              disabled={disabled}
              value={activeLoose === '' ? '' : activeLoose}
              onChange={(e) => handleLooseChange(e.target.value)}
              placeholder="0"
              className="w-20 h-7 px-2 rounded-md border border-slate-300 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
            />
          </div>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 text-white shadow-2xs">
          <span className="text-[10px] font-bold text-slate-300">
            {isAr ? 'الإجمالي المحسوب:' : 'Total:'}
          </span>
          <span className="font-mono text-sm font-black tabular-nums">
            {liveTotal.toLocaleString()}
          </span>
          <span className="text-[10px] font-bold text-sky-300">{resultUnit}</span>
        </div>
      </div>
    </div>
  );

  if (!compact) {
    return editorBody;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={disabled && !formulaSummary}
        title={
          formulaSummary
            ? `${isAr ? 'تفاصيل العد:' : 'Count breakdown:'} ${formulaSummary}`
            : isAr
            ? 'فتح حاسبة الضرب والجمع (باليت × كرتونة)'
            : 'Open multiplier calculator (pallets × cartons)'
        }
        aria-label={isAr ? 'فتح حاسبة الضرب والجمع' : 'Open multiplier calculator'}
        className={
          triggerClassName ||
          `inline-flex items-center justify-center gap-1 px-1.5 h-8 rounded-lg border transition cursor-pointer shrink-0 ${
            formulaSummary
              ? 'bg-brand-50 border-brand-300 text-brand-700 hover:bg-brand-100'
              : 'bg-slate-50 border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-brand-700'
          } disabled:opacity-40 disabled:cursor-not-allowed`
        }
      >
        <Calculator className="w-3.5 h-3.5 shrink-0" />
        {formulaSummary && (
          <span className="text-[10px] font-mono font-black hidden sm:inline">
            {controlledBreakdown.activePairsCount > 0
              ? `×${controlledBreakdown.activePairsCount}`
              : '+'}
          </span>
        )}
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isAr ? titleAr : titleEn}
            dir={isAr ? 'rtl' : 'ltr'}
            className="fixed inset-0 z-[120] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          >
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-brand-600/90 flex items-center justify-center shrink-0">
                    <Calculator className="w-4 h-4 text-white" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black truncate">
                      {isAr ? titleAr : titleEn}
                    </h3>
                    {itemSubtitle && (
                      <p className="text-[11px] text-slate-300 font-semibold truncate">
                        {itemSubtitle}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 overflow-y-auto flex-1">
                {editorBody}
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleClearModal}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-200/70 transition cursor-pointer disabled:opacity-40"
                >
                  {isAr ? 'تفريغ' : 'Clear'}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    {disabled ? (isAr ? 'إغلاق' : 'Close') : isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  {!disabled && (
                    <button
                      type="button"
                      onClick={handleApplyModal}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {isAr
                          ? `اعتماد الإجمالي (${liveTotal.toLocaleString()})`
                          : `Apply Total (${liveTotal.toLocaleString()})`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

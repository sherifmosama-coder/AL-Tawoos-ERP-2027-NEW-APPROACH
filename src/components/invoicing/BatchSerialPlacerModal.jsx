import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ListChecks,
  AlertTriangle,
  Receipt,
  FileCheck,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import {
  DOC_TYPES,
  auditInvoiceSequences,
  buildBatchSerialAssignments,
  detectSerialSkipWarning,
  getSequenceTypeForDocType,
  resolveOrderEffectiveFulfillmentStatus,
} from '../../utils/salesInvoicingEngine';
import { resolveOrderSerial } from '../salesOrders/salesOrderConstants';
import { formatDateKey } from '../../utils/pricingEngine';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/**
 * Option B Quick Batch Serial Placer:
 * Strictly separates Tax (`Tawoos` + `PL`) vs Delivery Note (`DeliveryNote`) sequences,
 * lets the user select Ready-to-Invoice uncommitted slots, assigns consecutive or
 * gap-filling draft serials, surfaces skip & date-sync alerts, and writes drafts
 * directly onto Pending Issuance cards for review & commit.
 */
export default function BatchSerialPlacerModal({
  isOpen,
  onClose,
  initialSeqType = 'tax',
  actionableOrders = [],
  allOrders = [],
  activeInvoices = [],
  companyProfile = {},
  clientsMap = {},
  existingSlotDrafts = {},
  isAr = true,
  onApplyDrafts = () => {},
}) {
  const [seqType, setSeqType] = useState(initialSeqType === 'dn' ? 'dn' : 'tax');
  const [startingSerialInput, setStartingSerialInput] = useState('');
  const [fillMissingFirst, setFillMissingFirst] = useState(false);
  const [sortBy, setSortBy] = useState('date_asc'); // 'date_asc' | 'serial_asc'
  const [checkedKeys, setCheckedKeys] = useState({});
  const [dateOverrides, setDateOverrides] = useState({});
  const [manualSerialOverrides, setManualSerialOverrides] = useState({});

  const sequenceAudit = useMemo(
    () => auditInvoiceSequences(activeInvoices, companyProfile),
    [activeInvoices, companyProfile]
  );
  const activeAudit = seqType === 'dn' ? sequenceAudit.dn : sequenceAudit.tax;

  // Build eligible uncommitted slots strictly from Ready-to-Invoice orders matching active seqType
  const eligibleSlots = useMemo(() => {
    const slots = [];
    (actionableOrders || []).forEach(({ order, evaluation }) => {
      if (!order || !evaluation) return;
      const effFulfillment = resolveOrderEffectiveFulfillmentStatus(order, allOrders);
      const isReady = effFulfillment && effFulfillment !== 'not_yet';
      if (!isReady) return;

      const reqTypes = Array.isArray(evaluation.needs?.requiredDocTypes)
        ? evaluation.needs.requiredDocTypes
        : [];
      reqTypes.forEach((dt) => {
        if (getSequenceTypeForDocType(dt) !== seqType) return;
        const alreadyCommitted = Boolean(evaluation.activeDocsByType?.[dt]);
        if (alreadyCommitted) return;

        const key = `${order.id}::${dt}`;
        const existingDraft = existingSlotDrafts?.[key] || {};
        const orderOrigDate = String(order.invoiceDate || '').slice(0, 10);
        const fallbackDate =
          String(order.invoiceDate || order.loadingDate || '').slice(0, 10) ||
          formatDateKey(new Date());
        const client = clientsMap?.[order.clientId] || null;
        const orderSerial = resolveOrderSerial(order, allOrders);

        slots.push({
          rowKey: key,
          orderId: order.id,
          orderNo: orderSerial,
          docType: dt,
          clientName: client?.tradeNameAr || client?.name || order.clientName || '—',
          orderOrigInvoiceDate: orderOrigDate,
          defaultDate: existingDraft.invoiceDate || fallbackDate,
          existingSerial: existingDraft.serialNo || '',
          grandTotal: Number(order.grandTotal || 0),
          fulfillmentStatus: effFulfillment,
        });
      });
    });

    slots.sort((a, b) => {
      if (sortBy === 'serial_asc') {
        return String(a.orderNo || '').localeCompare(String(b.orderNo || ''), undefined, {
          numeric: true,
        });
      }
      const dCmp = String(a.defaultDate || '').localeCompare(String(b.defaultDate || ''));
      if (dCmp !== 0) return dCmp;
      return String(a.orderNo || '').localeCompare(String(b.orderNo || ''), undefined, {
        numeric: true,
      });
    });
    return slots;
  }, [actionableOrders, allOrders, seqType, existingSlotDrafts, clientsMap, sortBy]);

  // Reset state cleanly when opened or sequence type switches
  useEffect(() => {
    if (!isOpen) return;
    setSeqType(initialSeqType === 'dn' ? 'dn' : 'tax');
  }, [isOpen, initialSeqType]);

  useEffect(() => {
    if (!isOpen) return;
    const nextSuggested = String(activeAudit?.suggestedNextSerial || 1);
    setStartingSerialInput(nextSuggested);
    setFillMissingFirst(false);
    setManualSerialOverrides({});
    setDateOverrides({});
    const initialChecked = {};
    eligibleSlots.forEach((sl) => {
      initialChecked[sl.rowKey] = true;
    });
    setCheckedKeys(initialChecked);
  }, [isOpen, seqType, activeAudit?.suggestedNextSerial, eligibleSlots.length]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const checkedSlots = useMemo(
    () => eligibleSlots.filter((sl) => checkedKeys[sl.rowKey]),
    [eligibleSlots, checkedKeys]
  );

  const computedAssignments = useMemo(() => {
    const startNum = Math.max(1, Math.floor(Number(startingSerialInput || activeAudit?.suggestedNextSerial || 1)));
    const autoAssigned = buildBatchSerialAssignments({
      slots: checkedSlots,
      seqType,
      startingNum: startNum,
      fillMissingFirst,
      activeDocs: activeInvoices,
      companyProfile,
    });
    const byKey = {};
    autoAssigned.forEach((a) => {
      byKey[a.rowKey] = a;
    });
    return byKey;
  }, [checkedSlots, seqType, startingSerialInput, fillMissingFirst, activeInvoices, companyProfile, activeAudit?.suggestedNextSerial]);

  if (!isOpen) return null;

  const isDnSeq = seqType === 'dn';
  const taxReadyCount = (actionableOrders || []).reduce((sum, { order, evaluation }) => {
    const eff = resolveOrderEffectiveFulfillmentStatus(order, allOrders);
    if (!eff || eff === 'not_yet') return sum;
    const cnt = (evaluation?.needs?.requiredDocTypes || []).filter(
      (dt) => getSequenceTypeForDocType(dt) === 'tax' && !evaluation?.activeDocsByType?.[dt]
    ).length;
    return sum + cnt;
  }, 0);
  const dnReadyCount = (actionableOrders || []).reduce((sum, { order, evaluation }) => {
    const eff = resolveOrderEffectiveFulfillmentStatus(order, allOrders);
    if (!eff || eff === 'not_yet') return sum;
    const cnt = (evaluation?.needs?.requiredDocTypes || []).filter(
      (dt) => getSequenceTypeForDocType(dt) === 'dn' && !evaluation?.activeDocsByType?.[dt]
    ).length;
    return sum + cnt;
  }, 0);

  const anyRowSkipped = checkedSlots.some((sl) => {
    const manualVal = manualSerialOverrides[sl.rowKey];
    const auto = computedAssignments[sl.rowKey];
    const effectiveSerial = manualVal !== undefined ? manualVal : auto?.assignedSerial || '';
    if (!effectiveSerial) return false;
    const extraNums = checkedSlots
      .filter((other) => other.rowKey !== sl.rowKey)
      .map((other) => {
        const mv = manualSerialOverrides[other.rowKey];
        const au = computedAssignments[other.rowKey];
        return Number(mv !== undefined ? mv : au?.assignedNumeric || 0);
      })
      .filter((n) => n > 0);
    return detectSerialSkipWarning({
      docType: sl.docType,
      serialNo: effectiveSerial,
      activeDocs: activeInvoices,
      companyProfile,
      extraAssignedNums: extraNums,
    }).isSkipping;
  });

  const handleApply = () => {
    if (checkedSlots.length === 0) return;
    const draftUpdates = {};
    checkedSlots.forEach((sl) => {
      const auto = computedAssignments[sl.rowKey];
      const finalSerial =
        manualSerialOverrides[sl.rowKey] !== undefined
          ? String(manualSerialOverrides[sl.rowKey]).trim()
          : auto?.assignedSerial || '';
      const finalDate =
        dateOverrides[sl.rowKey] !== undefined ? dateOverrides[sl.rowKey] : sl.defaultDate;
      if (finalSerial) {
        draftUpdates[sl.rowKey] = {
          serialNo: finalSerial,
          invoiceDate: finalDate,
        };
      }
    });
    onApplyDrafts(draftUpdates);
    onClose?.();
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <ListChecks className={`w-5 h-5 ${isDnSeq ? 'text-amber-600' : 'text-indigo-600'}`} />
            <div>
              <h3 className="font-black text-sm text-slate-900">
                {isAr
                  ? 'الوضع التسلسلي السريع (المستندات الجاهزة للفوترة)'
                  : 'Quick Batch Serial Placer (Ready-to-Invoice)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? 'يعبّئ أرقام المسلسل في مسودات البطاقات مع الفصل التام بين الضريبية وإذون التسليم للمراجعة قبل الاعتماد.'
                  : 'Pre-fills draft serials directly onto Ready-to-Invoice cards cleanly separating Tax vs DN sequences.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Strict Tax vs DN Sequence Switcher + Settings */}
        <div className="p-4 border-b border-slate-200 space-y-3 bg-white shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => setSeqType('tax')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition ${
                  seqType === 'tax'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>{isAr ? 'تسلسل الفواتير الضريبية (طاووس + خاصة)' : 'Tax Sequence (Tawoos + PL)'}</span>
                <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-mono">
                  {taxReadyCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSeqType('dn')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition ${
                  seqType === 'dn'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <FileCheck className="w-3.5 h-3.5" />
                <span>{isAr ? 'تسلسل إذون التسليم (DN)' : 'Delivery Notes Sequence (DN)'}</span>
                <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-mono">
                  {dnReadyCount}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono font-bold text-slate-700">
              <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                {isAr ? 'البادئة:' : 'Prefix:'} {activeAudit?.prefix || (isAr ? 'بدون' : 'None')}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                {isAr
                  ? `التالي المتوقع: #${activeAudit?.suggestedNextSerialFormatted || '1'}`
                  : `Expected Next: #${activeAudit?.suggestedNextSerialFormatted || '1'}`}
              </span>
              {Number(activeAudit?.skippedCount || 0) > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  {isAr
                    ? `متخطى سابقاً: ${activeAudit.missingNumbers.slice(0, 5).map((n) => `#${n}`).join('، ')}`
                    : `Missing Gaps: ${activeAudit.missingNumbers.slice(0, 5).map((n) => `#${n}`).join(', ')}`}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'بدء الترقيم من رقم:' : 'Start Numbering From:'}
              </label>
              <input
                type="number"
                min="1"
                dir="ltr"
                value={startingSerialInput}
                onChange={(e) => {
                  setStartingSerialInput(e.target.value);
                  setManualSerialOverrides({});
                }}
                className="w-36 px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-black text-slate-900"
              />
            </div>

            {Number(activeAudit?.skippedCount || 0) > 0 && (
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={fillMissingFirst}
                  onChange={(e) => {
                    setFillMissingFirst(e.target.checked);
                    setManualSerialOverrides({});
                  }}
                  className="accent-amber-600"
                />
                <span>
                  {isAr ? 'ملء الأرقام المتخطاة أولاً' : 'Fill missing gap serials first'}
                </span>
              </label>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'ترتيب التوزيع:' : 'Assignment Order:'}
              </label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold text-slate-800"
              >
                <option value="date_asc">{isAr ? 'الأقدم تاريخاً أولاً' : 'Date Ascending'}</option>
                <option value="serial_asc">{isAr ? 'رقم الأمر تصاعدياً' : 'Order # Ascending'}</option>
              </select>
            </div>

            <div className="ms-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = {};
                  eligibleSlots.forEach((s) => (next[s.rowKey] = true));
                  setCheckedKeys(next);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
              >
                {isAr ? 'تحديد الكل' : 'Select All'}
              </button>
              <button
                type="button"
                onClick={() => setCheckedKeys({})}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold text-slate-600 cursor-pointer"
              >
                {isAr ? 'إلغاء الكل' : 'Clear'}
              </button>
            </div>
          </div>

          {anyRowSkipped && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {isAr
                  ? 'تنبيه: الرقم البادئ أو أحد الأرقام اليدوية سيتخطى مسلسلاً متوقعاً. راجع الشارات الصفراء أدناه قبل التطبيق.'
                  : 'Alert: Your starting serial or manual edit skips an expected serial number. Review the amber warnings below.'}
              </span>
            </div>
          )}
        </div>

        {/* Slots Table */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {eligibleSlots.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-400">
              {isAr
                ? 'لا توجد مستندات جاهزة للفوترة غير مصدرة في هذا التسلسل حالياً.'
                : 'No uncommitted Ready-to-Invoice documents found in this sequence.'}
            </div>
          ) : (
            eligibleSlots.map((sl) => {
              const checked = Boolean(checkedKeys[sl.rowKey]);
              const auto = computedAssignments[sl.rowKey];
              const serialVal =
                manualSerialOverrides[sl.rowKey] !== undefined
                  ? manualSerialOverrides[sl.rowKey]
                  : checked
                    ? auto?.assignedSerial || ''
                    : '';
              const dateVal =
                dateOverrides[sl.rowKey] !== undefined ? dateOverrides[sl.rowKey] : sl.defaultDate;
              const dateChanged = Boolean(
                sl.orderOrigInvoiceDate && dateVal && dateVal !== sl.orderOrigInvoiceDate
              );

              const extraNums = checkedSlots
                .filter((other) => other.rowKey !== sl.rowKey)
                .map((other) => {
                  const mv = manualSerialOverrides[other.rowKey];
                  const au = computedAssignments[other.rowKey];
                  return Number(mv !== undefined ? mv : au?.assignedNumeric || 0);
                })
                .filter((n) => n > 0);
              const skipWarn =
                checked && serialVal
                  ? detectSerialSkipWarning({
                      docType: sl.docType,
                      serialNo: serialVal,
                      activeDocs: activeInvoices,
                      companyProfile,
                      extraAssignedNums: extraNums,
                    })
                  : null;

              return (
                <div
                  key={sl.rowKey}
                  className={`p-3 rounded-xl border text-xs transition ${
                    checked
                      ? 'bg-slate-50/70 border-slate-300'
                      : 'bg-white border-slate-200 opacity-65'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setCheckedKeys((prev) => ({
                            ...prev,
                            [sl.rowKey]: e.target.checked,
                          }))
                        }
                        className="w-4 h-4 accent-indigo-600"
                      />
                      <span className="font-mono font-black text-slate-900">SO-#{sl.orderNo}</span>
                      <span className="px-2 py-0.5 rounded-md border bg-white border-slate-200 font-bold text-[10.5px] text-slate-700">
                        {sl.docType === DOC_TYPES.PL
                          ? isAr
                            ? 'ضريبية (خاصة)'
                            : 'Tax (PL)'
                          : sl.docType === DOC_TYPES.TAWOOS
                            ? isAr
                              ? 'ضريبية (طاووس)'
                              : 'Tax (Tawoos)'
                            : isAr
                              ? 'إذن تسليم'
                              : 'Delivery Note'}
                      </span>
                      <span className="font-bold text-slate-800 truncate">{sl.clientName}</span>
                      <span className="font-mono font-bold text-indigo-700">
                        {fmtMoney(sl.grandTotal)} EGP
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        <input
                          type="date"
                          disabled={!checked}
                          value={dateVal}
                          onChange={(e) =>
                            setDateOverrides((prev) => ({
                              ...prev,
                              [sl.rowKey]: e.target.value,
                            }))
                          }
                          className={`px-2 py-1 rounded-lg border font-mono text-[11px] bg-white ${
                            dateChanged ? 'border-amber-400 bg-amber-50' : 'border-slate-300'
                          }`}
                        />
                      </div>

                      <input
                        type="text"
                        dir="ltr"
                        disabled={!checked}
                        value={serialVal}
                        placeholder={checked ? '' : '—'}
                        onChange={(e) =>
                          setManualSerialOverrides((prev) => ({
                            ...prev,
                            [sl.rowKey]: e.target.value,
                          }))
                        }
                        className={`w-36 px-2.5 py-1 rounded-lg border font-mono font-black text-center ${
                          skipWarn?.isSkipping
                            ? 'border-amber-400 bg-amber-50 text-amber-950'
                            : 'border-slate-300 bg-white text-slate-900'
                        }`}
                      />
                    </div>
                  </div>

                  {(skipWarn?.isSkipping || skipWarn?.fillsExistingGap || dateChanged) && (
                    <div className="mt-2 ps-6 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                      {skipWarn?.isSkipping && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300">
                          <AlertTriangle className="w-3 h-3 text-amber-700" />
                          <span>
                            {isAr
                              ? `يتخطى: ${skipWarn.skippedRangeLabel}`
                              : `Skips: ${skipWarn.skippedRangeLabel}`}
                          </span>
                        </span>
                      )}
                      {skipWarn?.fillsExistingGap && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                          <span>{isAr ? 'يملأ رقماً متخطى' : 'Fills missing gap'}</span>
                        </span>
                      )}
                      {dateChanged && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300">
                          <span>
                            {isAr
                              ? `سيتم تعديل تاريخ الأمر من ${sl.orderOrigInvoiceDate} إلى ${dateVal}`
                              : `Syncs Order date ${sl.orderOrigInvoiceDate} -> ${dateVal}`}
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <span className="font-bold text-slate-600">
            {isAr
              ? `تم تحديد ${checkedSlots.length} مستند للتعبئة في مسودات البطاقات (لن يتم الاعتماد النهائي تلقائياً).`
              : `${checkedSlots.length} document(s) selected to pre-fill onto Pending cards (manual review & commit preserved).`}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={checkedSlots.length === 0}
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isAr
                  ? `تطبيق الأرقام على البطاقات (${checkedSlots.length})`
                  : `Apply Serials to Cards (${checkedSlots.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

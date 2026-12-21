import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ArrowRightLeft,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Eye,
  Lock,
  Wand2,
  Sparkles,
} from 'lucide-react';
import {
  DOC_TYPES,
  resolveEtaCashSalesCap,
  autoPackOrderIntoCashSalesSlices,
  validateTransformationSlices,
  isValidSplitLoadShare,
  buildInvoiceDocumentModel,
  formatSerialWithPrefix,
} from '../../utils/salesInvoicingEngine';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { formatDateKey } from '../../utils/pricingEngine';
import { round2 } from '../../utils/numberUtils';

export default function InternalTaxTransformModal({
  isOpen,
  onClose,
  order = null,
  client = null,
  productsMap = {},
  allActiveDocs = [],
  existingOrderDocs = [],
  sequenceAudit = null,
  isAr = true,
  onOpenSlicePreview = null,
  zIndexClass = 'z-[70]',
}) {
  const { companyProfile } = useCompanyProfile();
  const capEgp = useMemo(() => resolveEtaCashSalesCap(companyProfile), [companyProfile]);

  const rawClientTaxCard = String(
    client?.taxCardNumber ||
      client?.taxCard ||
      client?.taxNumber ||
      client?.vatNumber ||
      order?.clientTaxCard ||
      ''
  ).trim();
  const hasBuyerTaxCard = Boolean(rawClientTaxCard);

  // Determine available tax docTypes for this order (Tawoos and/or PL)
  const docTypeOptions = useMemo(() => {
    if (!order) return [DOC_TYPES.TAWOOS];
    const lines = Array.isArray(order.lines) ? order.lines : [];
    const hasTw = lines.some((l) => {
      const prod = l?.productId ? productsMap?.[l.productId] : null;
      return !(l?.isPrivateLabel ?? (prod?.isPrivateLabel || prod?.brandOwnership === 'private_label'));
    });
    const hasPl = lines.some((l) => {
      const prod = l?.productId ? productsMap?.[l.productId] : null;
      return Boolean(l?.isPrivateLabel ?? (prod?.isPrivateLabel || prod?.brandOwnership === 'private_label'));
    });
    const opts = [];
    if (hasTw) opts.push(DOC_TYPES.TAWOOS);
    if (hasPl) opts.push(DOC_TYPES.PL);
    return opts.length > 0 ? opts : [DOC_TYPES.TAWOOS];
  }, [order, productsMap]);

  const [selectedDocType, setSelectedDocType] = useState(DOC_TYPES.TAWOOS);
  const [cashSales, setCashSales] = useState(!hasBuyerTaxCard);
  const [mode, setMode] = useState('full'); // 'full' | 'split' | 'partial'
  const [slices, setSlices] = useState([]);
  const [reason, setReason] = useState('');

  const packResult = useMemo(() => {
    if (!order) return null;
    return autoPackOrderIntoCashSalesSlices(order, selectedDocType, productsMap, capEgp);
  }, [order, selectedDocType, productsMap, capEgp]);

  const nextBaseSerial = Number(sequenceAudit?.tax?.suggestedNextSerial || 1);
  const defaultDate =
    String(order?.invoiceDate || order?.loadingDate || '').slice(0, 10) ||
    formatDateKey(new Date());

  // Initialize when modal opens or docType/cashSales changes
  useEffect(() => {
    if (!isOpen || !order || !packResult) return;
    setSelectedDocType((prev) =>
      docTypeOptions.includes(prev) ? prev : docTypeOptions[0]
    );
  }, [isOpen, order?.id, docTypeOptions]);

  useEffect(() => {
    if (!isOpen || !order || !packResult) return;
    const defaultCash = !hasBuyerTaxCard ? true : Boolean(cashSales);
    if (!hasBuyerTaxCard) setCashSales(true);

    const needsSplit = defaultCash && packResult.exceedsCap;
    const initialMode = needsSplit ? 'split' : 'full';
    setMode(initialMode);

    const sourceSlices = needsSplit
      ? packResult.splitSlices
      : [
          {
            sliceIndex: 1,
            lines: packResult.baseLines.map((bl) => ({
              productId: bl.productId,
              qty: bl.maxQty,
              bonus: bl.maxBonus,
            })),
          },
        ];

    setSlices(
      sourceSlices.map((sl, idx) => ({
        sliceIndex: idx + 1,
        serialNo: formatSerialWithPrefix(nextBaseSerial + idx, selectedDocType, companyProfile),
        invoiceDate: defaultDate,
        lines: sl.lines.map((l) => ({
          productId: l.productId,
          qty: Number(l.qty || 0),
          bonus: Number(l.bonus || 0),
        })),
      }))
    );

    setReason(
      order.internalTaxTransformation?.reason ||
        (isAr
          ? 'تحويل ضريبي داخلي (شامل الضريبة دون تغيير سعر العميل)'
          : 'Internal tax transformation (VAT-inclusive, client total unchanged)')
    );
  }, [isOpen, order?.id, selectedDocType, hasBuyerTaxCard, packResult?.orderGrandTotal, capEgp]);

  // Re-pack when user toggles mode between split / partial / full or buyer mode
  const applyModePreset = (targetMode, targetCashSales = cashSales) => {
    if (!packResult) return;
    setMode(targetMode);
    let preset = [];
    if (targetMode === 'split' && targetCashSales && packResult.exceedsCap) {
      preset = packResult.splitSlices;
    } else if (targetMode === 'partial') {
      preset = [packResult.partialSlice];
    } else {
      preset = [
        {
          sliceIndex: 1,
          lines: packResult.baseLines.map((bl) => ({
            productId: bl.productId,
            qty: bl.maxQty,
            bonus: bl.maxBonus,
          })),
        },
      ];
    }
    setSlices(
      preset.map((sl, idx) => ({
        sliceIndex: idx + 1,
        serialNo: formatSerialWithPrefix(nextBaseSerial + idx, selectedDocType, companyProfile),
        invoiceDate: defaultDate,
        lines: sl.lines.map((l) => ({
          productId: l.productId,
          qty: Number(l.qty || 0),
          bonus: Number(l.bonus || 0),
        })),
      }))
    );
  };

  const committedBySlice = useMemo(() => {
    const map = {};
    (existingOrderDocs || []).forEach((d) => {
      if (d?.docType !== selectedDocType) return;
      const st = String(d.status || 'issued').toLowerCase();
      if (st === 'voided' || st === 'superseded' || d.isLatestVersion === false) return;
      const idx = Number(d.sliceIndex || 1);
      map[idx] = d;
    });
    return map;
  }, [existingOrderDocs, selectedDocType]);

  const validation = useMemo(() => {
    if (!order || !packResult) return { valid: false, errors: [], sliceModels: [], totalEndorsedAmount: 0, unendorsedAmount: 0 };
    return validateTransformationSlices({
      order,
      docType: selectedDocType,
      slices,
      mode,
      cashSales,
      productsMap,
      companyProfile,
      capEgp,
    });
  }, [order, packResult, selectedDocType, slices, mode, cashSales, productsMap, companyProfile, capEgp]);

  if (!isOpen || !order || !packResult) return null;

  const updateSliceLine = (sIdx, productId, field, rawVal) => {
    const base = packResult.baseLines.find((b) => b.productId === productId);
    const maxVal = field === 'qty' ? Number(base?.maxQty || 0) : Number(base?.maxBonus || 0);
    const val = rawVal === '' ? '' : Math.max(0, Math.min(maxVal, Math.floor(Number(rawVal) || 0)));

    setSlices((prev) =>
      prev.map((sl, idx) =>
        idx !== sIdx
          ? sl
          : {
              ...sl,
              lines: sl.lines.map((l) =>
                l.productId === productId ? { ...l, [field]: val } : l
              ),
            }
      )
    );
  };

  const handleAddSlice = () => {
    setSlices((prev) => {
      const nextIdx = prev.length + 1;
      // Put any remaining unallocated qty/bonus into the new slice automatically
      const allocatedQty = {};
      const allocatedBonus = {};
      prev.forEach((sl) =>
        sl.lines.forEach((l) => {
          allocatedQty[l.productId] = (allocatedQty[l.productId] || 0) + Number(l.qty || 0);
          allocatedBonus[l.productId] = (allocatedBonus[l.productId] || 0) + Number(l.bonus || 0);
        })
      );
      return [
        ...prev,
        {
          sliceIndex: nextIdx,
          serialNo: String(nextBaseSerial + prev.length),
          invoiceDate: defaultDate,
          lines: packResult.baseLines.map((bl) => ({
            productId: bl.productId,
            qty: Math.max(0, bl.maxQty - (allocatedQty[bl.productId] || 0)),
            bonus: Math.max(0, bl.maxBonus - (allocatedBonus[bl.productId] || 0)),
          })),
        },
      ];
    });
  };

  const handleRemoveSlice = (sIdx) => {
    setSlices((prev) =>
      prev
        .filter((_, idx) => idx !== sIdx)
        .map((sl, idx) => ({ ...sl, sliceIndex: idx + 1 }))
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4`}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-indigo-50/80 border-b border-indigo-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
              <ArrowRightLeft className="w-4 h-4" />
            </div>
            <div>
              <h3
                className="text-sm font-black text-slate-900 flex items-center gap-2 flex-wrap"
                title={
                  isAr
                    ? `يتم التحويل بنظام (شامل ضريبة القيمة المضافة 14%) مع الحفاظ على أسعار البيع وتخفيف البونص • حد الفاتورة النقدية ETA: ${capEgp.toLocaleString()} ج.م`
                    : `Forces VAT-Inclusive (14%) preserving client pricing & diluting bonuses • ETA Cash Sales Cap: ${capEgp.toLocaleString()} EGP`
                }
              >
                <span>
                  {isAr
                    ? `تحويل ضريبي داخلي #${order.serial || order.id}`
                    : `Tax Transformation #${order.serial || order.id}`}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-bold text-indigo-800">
                  {isAr
                    ? `شامل 14% • حد ${capEgp.toLocaleString()} ج.م`
                    : `14% Incl • ≤${capEgp.toLocaleString()} EGP`}
                </span>
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Controls Strip: DocType (if mixed), Buyer Mode (Named vs Cash Sales), Strategy Mode */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
            {/* Buyer Identity */}
            <div className="space-y-1.5">
              <div className="font-black text-slate-700">
                {isAr ? 'هوية المشتري على الفاتورة الضريبية:' : 'Tax Invoice Buyer Identity:'}
              </div>
              {hasBuyerTaxCard ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCashSales(false);
                      applyModePreset('full', false);
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-bold cursor-pointer ${
                      !cashSales
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {isAr ? 'العميل مسجل ضريبياً' : 'Named Client (Tax Card)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCashSales(true);
                      applyModePreset(packResult.exceedsCap ? 'split' : 'full', true);
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-bold cursor-pointer ${
                      cashSales
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {isAr ? 'بيع نقدي (إخفاء المشتري)' : 'Cash Sales (Masked)'}
                  </button>
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-amber-100/80 border border-amber-300 text-amber-950 font-bold flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isAr
                      ? 'العميل بدون بطاقة ضريبية — بيع نقدي إلزامي (الحد الأقصى ' + capEgp.toLocaleString() + ' ج.م/فاتورة)'
                      : `Blank Tax Card — Cash Sales forced (ETA Cap ${capEgp.toLocaleString()} EGP/inv)`}
                  </span>
                </div>
              )}
            </div>

            {/* Split / Partial / Full Mode Selector */}
            <div className="space-y-1.5">
              <div className="font-black text-slate-700">
                {isAr ? 'أسلوب الاعتماد الضريبي:' : 'Endorsement Mode:'}
              </div>
              {cashSales && packResult.exceedsCap ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyModePreset('split', true)}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-bold cursor-pointer ${
                      mode === 'split'
                        ? 'bg-indigo-600 text-white border-indigo-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {isAr
                      ? `تقسيم على فواتير (≤ ${(capEgp / 1000).toFixed(0)}k)`
                      : `Split Invoices (≤ ${(capEgp / 1000).toFixed(0)}k)`}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyModePreset('partial', true)}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-bold cursor-pointer ${
                      mode === 'partial'
                        ? 'bg-purple-600 text-white border-purple-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {isAr ? 'اعتماد جزئي فقط (≤ 25k)' : 'Partial Only (≤ 25k)'}
                  </button>
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {isAr
                      ? `تحويل كامل في فاتورة واحدة (${packResult.orderGrandTotal.toLocaleString()} ج.م)`
                      : `Full Single-Invoice Endorsement (${packResult.orderGrandTotal.toLocaleString()} EGP)`}
                  </span>
                </div>
              )}
            </div>

            {/* Summary KPI + Auto-Pack Reset */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-black text-slate-700">
                  {isAr ? 'ملخص الاعتماد:' : 'Endorsement Summary:'}
                </span>
                {cashSales && packResult.exceedsCap && (
                  <button
                    type="button"
                    onClick={() => applyModePreset(mode, cashSales)}
                    className="inline-flex items-center gap-1 text-[11px] font-black text-indigo-700 hover:underline cursor-pointer"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>{isAr ? 'توزيع تلقائي' : 'Auto-Pack'}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono">
                <span className="text-slate-600 font-bold">
                  {isAr ? 'المعتمد:' : 'Endorsed:'}{' '}
                  <strong className="text-emerald-700">
                    {validation.totalEndorsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </strong>
                </span>
                <span className="text-slate-600 font-bold">
                  {isAr ? 'المتبقي (غير مفوتر):' : 'Unendorsed:'}{' '}
                  <strong className="text-amber-700">
                    {round2(Math.max(0, packResult.orderGrandTotal - validation.totalEndorsedAmount)).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Optional Tax DocType Selector (only if order mixes Tawoos & Private Label) */}
          {docTypeOptions.length > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-700">
                {isAr ? 'تصنيف الأصناف:' : 'Product Brand Group:'}
              </span>
              {docTypeOptions.map((dt) => (
                <button
                  key={dt}
                  type="button"
                  onClick={() => setSelectedDocType(dt)}
                  className={`px-3 py-1 rounded-lg border font-black cursor-pointer ${
                    selectedDocType === dt
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {dt === DOC_TYPES.PL
                    ? isAr
                      ? 'العلامة الخاصة (PL)'
                      : 'Private Label (PL)'
                    : isAr
                      ? 'طاووس (Tawoos)'
                      : 'Tawoos'}
                </button>
              ))}
            </div>
          )}

          {/* Global Validation Warnings */}
          {validation.errors.length > 0 && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold space-y-1">
              {validation.errors.map((err, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{isAr ? err.messageAr : err.messageEn}</span>
                </div>
              ))}
            </div>
          )}

          {/* Per-Slice Allocation Cards */}
          <div className="space-y-3">
            {slices.map((slice, sIdx) => {
              const sliceModel = validation.sliceModels?.[sIdx] || null;
              const sliceGrand = Number(sliceModel?.totals?.grandTotal || 0);
              const overCap = cashSales && sliceGrand > capEgp + 0.01;
              const pct = capEgp > 0 ? Math.min(100, Math.round((sliceGrand / capEgp) * 100)) : 0;
              const committed = committedBySlice[slice.sliceIndex] || null;

              const serialCheck = isValidSplitLoadShare(
                {
                  docType: selectedDocType,
                  serialNo: slice.serialNo,
                  orderId: order.id,
                  clientId: order.clientId || '',
                  invoiceDate: slice.invoiceDate,
                  sliceIndex: mode === 'split' || slices.length > 1 ? slice.sliceIndex : null,
                },
                allActiveDocs
              );

              const siblingDup = slices.some(
                (other, oIdx) => oIdx !== sIdx && String(other.serialNo).trim() === String(slice.serialNo).trim()
              );

              const canPreviewSlice =
                !committed &&
                !overCap &&
                sliceGrand > 0 &&
                serialCheck.allowed &&
                !siblingDup &&
                !validation.hasLineOverflow;

              return (
                <div
                  key={slice.sliceIndex}
                  className={`rounded-2xl border p-3.5 space-y-3 ${
                    committed
                      ? 'bg-emerald-50/40 border-emerald-300'
                      : overCap
                        ? 'bg-rose-50/40 border-rose-300'
                        : 'bg-white border-slate-200'
                  }`}
                >
                  {/* Slice Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-900 font-black text-xs">
                        {mode === 'partial'
                          ? isAr
                            ? 'شريحة الاعتماد الجزئي'
                            : 'Partial Endorsement'
                          : slices.length > 1
                            ? isAr
                              ? `فاتورة شريحة (${slice.sliceIndex}/${slices.length})`
                              : `Invoice Slice (${slice.sliceIndex}/${slices.length})`
                            : isAr
                              ? 'الفاتورة الضريبية الكاملة'
                              : 'Full Tax Invoice'}
                      </span>

                      <input
                        type="text"
                        disabled={Boolean(committed)}
                        value={committed ? committed.serialNo : slice.serialNo}
                        onChange={(e) =>
                          setSlices((prev) =>
                            prev.map((s, idx) =>
                              idx === sIdx ? { ...s, serialNo: e.target.value } : s
                            )
                          )
                        }
                        className={`w-24 px-2 py-1 rounded-lg border font-mono font-black text-xs text-center ${
                          committed
                            ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                            : !serialCheck.allowed || siblingDup
                              ? 'bg-rose-50 border-rose-400 text-rose-900'
                              : 'bg-white border-slate-300'
                        }`}
                      />

                      <input
                        type="date"
                        disabled={Boolean(committed)}
                        value={committed ? committed.invoiceDate : slice.invoiceDate}
                        onChange={(e) =>
                          setSlices((prev) =>
                            prev.map((s, idx) =>
                              idx === sIdx ? { ...s, invoiceDate: e.target.value } : s
                            )
                          )
                        }
                        className="px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-end">
                        <div
                          className={`font-mono font-black text-xs ${
                            overCap ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {sliceGrand.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                          {cashSales && (
                            <span className="text-[11px] font-bold text-slate-500 ms-1">
                              / {capEgp.toLocaleString()} ({pct}%)
                            </span>
                          )}
                        </div>
                        {cashSales && (
                          <div className="w-32 h-1.5 rounded-full bg-slate-200 overflow-hidden mt-0.5">
                            <div
                              className={`h-full transition-all ${
                                overCap ? 'bg-rose-600' : pct > 85 ? 'bg-emerald-600' : 'bg-indigo-600'
                              }`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                        )}
                      </div>

                      {!committed && slices.length > 1 && mode === 'split' && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSlice(sIdx)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 cursor-pointer"
                          title={isAr ? 'حذف الشريحة' : 'Remove Slice'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {committed ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-black">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isAr ? `معتمد #${committed.serialNo}` : `Committed #${committed.serialNo}`}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!canPreviewSlice}
                          onClick={() => {
                            if (typeof onOpenSlicePreview === 'function') {
                              onOpenSlicePreview({
                                docType: selectedDocType,
                                serialNo: slice.serialNo,
                                invoiceDate: slice.invoiceDate,
                                cashSales,
                                endorsedLineOverrides: slice.lines,
                                sliceIndex:
                                  slices.length > 1 || mode === 'split' || mode === 'partial'
                                    ? slice.sliceIndex
                                    : null,
                                sliceTotal:
                                  mode === 'split' && slices.length > 1 ? slices.length : null,
                                isInternalTaxTransformation: true,
                                transformationMode: mode,
                                transformationReason: reason,
                                vatModeOverride: 'inclusive',
                              });
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition ${
                            canPreviewSlice
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-2xs'
                              : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>
                            {isAr ? 'معاينة واعتماد الشريحة' : 'Preview & Commit Slice'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Sibling or serial conflict */}
                  {(siblingDup || !serialCheck.allowed) && !committed && (
                    <div className="text-[11px] font-bold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
                      {siblingDup
                        ? isAr
                          ? 'رقم المسلسل مكرر بين الشرائح — يجب استخدام مسلسل فريد لكل فاتورة.'
                          : 'Serial number duplicated across slices — each slice needs a unique serial.'
                        : isAr
                          ? serialCheck.reasonAr
                          : serialCheck.reason}
                    </div>
                  )}

                  {/* Per-SKU Quantities & Diluted Prices Table (Prices locked) */}
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 text-slate-700 font-black">
                        <tr>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'الصنف' : 'Product'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'المتاح بالطلب' : 'Order Max'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'كمية الشريحة' : 'Slice Qty'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'بونص الشريحة' : 'Slice Bonus'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'السعر المخفف (شامل)' : 'Diluted Price'}</th>
                          <th className="py-1.5 px-2 text-end">{isAr ? 'الإجمالي' : 'Total'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {slice.lines.map((slLine) => {
                          const base = packResult.baseLines.find((b) => b.productId === slLine.productId);
                          const computedLine = sliceModel?.lines?.find((l) => l.productId === slLine.productId);
                          const lineTotal = Number(computedLine?.lineTotal || 0);
                          const adjIncl =
                            computedLine && computedLine.totalQty > 0
                              ? lineTotal / computedLine.totalQty
                              : Number(base?.unitGrossAfterDiscounts || 0);

                          return (
                            <tr key={slLine.productId} className="hover:bg-slate-50/70">
                              <td className="py-1.5 px-2.5 font-bold text-slate-900">
                                {isAr ? base?.nameAr : base?.nameEn}
                              </td>
                              <td className="py-1.5 px-2 text-center font-mono text-slate-500">
                                {base?.maxQty || 0}
                                {Number(base?.maxBonus || 0) > 0 ? ` (+${base.maxBonus})` : ''}
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={base?.maxQty || 0}
                                  disabled={Boolean(committed) || mode === 'full'}
                                  value={slLine.qty === 0 || slLine.qty === '' || slLine.qty === undefined ? '' : slLine.qty}
                                  placeholder="0"
                                  onChange={(e) =>
                                    updateSliceLine(sIdx, slLine.productId, 'qty', e.target.value)
                                  }
                                  className="w-16 px-1.5 py-0.5 rounded border border-slate-300 font-mono font-black text-center disabled:bg-slate-100"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={base?.maxBonus || 0}
                                  disabled={Boolean(committed) || mode === 'full' || Number(base?.maxBonus || 0) === 0}
                                  value={slLine.bonus === 0 || slLine.bonus === '' || slLine.bonus === undefined ? '' : slLine.bonus}
                                  placeholder="0"
                                  onChange={(e) =>
                                    updateSliceLine(sIdx, slLine.productId, 'bonus', e.target.value)
                                  }
                                  className="w-16 px-1.5 py-0.5 rounded border border-slate-300 font-mono font-bold text-center text-emerald-700 disabled:bg-slate-100"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-center font-mono text-slate-700">
                                {adjIncl.toFixed(2)}
                              </td>
                              <td className="py-1.5 px-2 text-end font-mono font-black text-slate-900">
                                {lineTotal.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}

            {mode === 'split' && cashSales && packResult.exceedsCap && (
              <button
                type="button"
                onClick={handleAddSlice}
                className="w-full py-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 hover:bg-indigo-100/70 text-indigo-800 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة شريحة فاتورة أخرى' : 'Add Another Invoice Slice'}</span>
              </button>
            )}
          </div>

          {/* Internal Audit Note */}
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
            <label className="block font-bold text-slate-700 mb-1">
              {isAr ? 'سبب / ملاحظة التحويل الضريبي الداخلي (لأغراض التدقيق):' : 'Internal Tax Transformation Audit Reason:'}
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium bg-white"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs shrink-0">
          <div className="text-slate-600 font-bold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <span>
              {isAr
                ? 'سيتم تحديث أمر البيع بشارة "تحويل ضريبي داخلي" بعد اعتماد أول شريحة.'
                : 'Original Sales Order will be tagged "Internal Tax" upon committing the first slice.'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}

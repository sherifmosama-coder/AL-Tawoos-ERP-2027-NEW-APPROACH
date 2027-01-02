import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { Download, Upload, Save, Search, Wand2, AlertTriangle } from 'lucide-react';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import MultiplierCountInput from '../shared/MultiplierCountInput';
import CountBreakdownAuditBadge from '../shared/CountBreakdownAuditBadge';
import { RowCommentButton } from '../comments';
import OpenRecordInNewTabButton from './OpenRecordInNewTabButton';
import { useOpeningDeepLinkTarget } from '../../hooks/useOpeningDeepLinkTarget';
import { useNotification } from '../../context/NotificationContext';
import { resolveDisplayPackingOptionLabel } from '../../utils/packingOptionUtils';
import { formatBreakdownSummary } from '../../utils/multiplierCountHelpers';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import {
  flattenFinishedGoodsOptions,
  computeFgOptionValue,
  summarizeFgRecords,
  isOpeningDataRecord,
  roundQty,
  isMissingOpeningCost,
  generateUniqueOpeningLotCode,
  findDuplicateLotCodes,
  getWarehouseColor,
} from '../../utils/openingBalancesInventoryHelpers';
import {
  exportFgOpeningTemplate,
  parseFgOpeningImport,
} from '../../utils/openingBalancesExcel';

/**
 * Opening Balances — Finished Goods & All Packaging Options (`ob_finished_goods`, GL `1020203`).
 * Uses `MultiplierCountInput` (e.g. `10 pallets × 70 ctns + 5 loose`), saving breakdown pairs for audit.
 */
export default function OpeningFinishedGoodsTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [products, setProducts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [savedByKey, setSavedByKey] = useState({});
  const [draftsByKey, setDraftsByKey] = useState({});
  const [dirtyKeys, setDirtyKeys] = useState(new Set());
  const [searchTerm, setSearchTerm] = useState('');
  const [missingCostOnly, setMissingCostOnly] = useState(false);
  const [duplicateLotOnly, setDuplicateLotOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const productsByCode = useMemo(() => {
    const m = {};
    products.forEach((p) => {
      m[p.code || p.id] = p;
    });
    return m;
  }, [products]);

  const defaultFgWh = useMemo(() => {
    const fg = warehouses.find(
      (w) =>
        String(w.nameEn || w.nameAr || w.code || '').toLowerCase().includes('fg') ||
        String(w.nameAr || '').includes('تام')
    );
    return fg?.code || fg?.id || warehouses[0]?.code || warehouses[0]?.id || '';
  }, [warehouses]);

  const flattenedOpts = useMemo(
    () => flattenFinishedGoodsOptions(products, defaultFgWh),
    [products, defaultFgWh]
  );

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'finished_products')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'warehouses')).catch(() => ({ docs: [] })),
    ]).then(([pSnap, wSnap]) => {
      setProducts(pSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })));
      setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((w) => !w.isDeleted));
    });
  }, []);

  useEffect(() => {
    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'finished_goods')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          const data = d.data() || {};
          if (!isOpeningDataRecord(data)) return;
          const k = data.optionKey || `${data.productCode}::${data.suffix || 'A'}`;
          map[k] = { id: d.id, ...data };
        });
        setSavedByKey(map);
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load FG opening records:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    setDraftsByKey((prev) => {
      const next = { ...prev };
      flattenedOpts.forEach((opt) => {
        if (dirtyKeys.has(opt.optionKey)) return;
        const rec = savedByKey[opt.optionKey];
        next[opt.optionKey] = {
          warehouse: rec?.warehouse || opt.defaultWarehouse || defaultFgWh,
          batchNo: rec?.batchNo || '',
          qtyLarge: Number(rec?.qtyLarge) > 0 ? String(rec.qtyLarge) : '',
          costPerLarge:
            Number(rec?.costPerLarge) > 0
              ? String(rec.costPerLarge)
              : opt.defaultCostPerLarge > 0
              ? String(opt.defaultCostPerLarge)
              : '',
          countBreakdown: rec?.countBreakdown || null,
          notes: rec?.notes || '',
        };
      });
      return next;
    });
  }, [flattenedOpts, savedByKey, dirtyKeys, defaultFgWh]);

  const effectiveByKey = useMemo(() => {
    const out = {};
    flattenedOpts.forEach((opt) => {
      const d = draftsByKey[opt.optionKey];
      if (!d) return;
      out[opt.optionKey] = {
        ...opt,
        ...d,
        qtyLarge: Number(d.qtyLarge) || 0,
        costPerLarge: Number(d.costPerLarge) || 0,
      };
    });
    return out;
  }, [flattenedOpts, draftsByKey]);

  const summary = useMemo(
    () => summarizeFgRecords(flattenedOpts, effectiveByKey),
    [flattenedOpts, effectiveByKey]
  );

  const missingCostCount = useMemo(
    () =>
      flattenedOpts.filter((o) => {
        const d = effectiveByKey[o.optionKey] || {};
        return isMissingOpeningCost(d.qtyLarge, d.costPerLarge);
      }).length,
    [flattenedOpts, effectiveByKey]
  );

  const duplicateLotSet = useMemo(
    () => findDuplicateLotCodes(flattenedOpts.map((o) => effectiveByKey[o.optionKey]?.batchNo)),
    [flattenedOpts, effectiveByKey]
  );

  const duplicateLotRowCount = useMemo(
    () =>
      flattenedOpts.filter((o) =>
        duplicateLotSet.has(String(effectiveByKey[o.optionKey]?.batchNo || '').trim().toUpperCase())
      ).length,
    [flattenedOpts, effectiveByKey, duplicateLotSet]
  );

  const filteredOpts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return flattenedOpts.filter((o) => {
      const d = effectiveByKey[o.optionKey] || {};
      if (missingCostOnly && !isMissingOpeningCost(d.qtyLarge, d.costPerLarge)) return false;
      if (duplicateLotOnly && !duplicateLotSet.has(String(d.batchNo || '').trim().toUpperCase())) return false;
      if (q) {
        const hay = `${o.productCode} ${o.optionCode} ${o.nameAr} ${o.nameEn} ${o.shortName || ''} ${o.optionNameAr} ${o.optionNameEn} ${d.batchNo || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flattenedOpts, effectiveByKey, searchTerm, missingCostOnly, duplicateLotOnly, duplicateLotSet]);

  const makeFgRecId = (optKey) => `OBREC-finished_goods-${String(optKey || '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_finished_goods',
    loading,
    hasRecord: (id) => flattenedOpts.some((o) => makeFgRecId(o.optionKey) === id || o.optionKey === id),
    onRevealRecord: (id) => {
      if (!filteredOpts.some((o) => makeFgRecId(o.optionKey) === id || o.optionKey === id)) {
        setSearchTerm('');
        setMissingCostOnly(false);
        setDuplicateLotOnly(false);
      }
    },
    onNotFound: (id) => {
      showToast(
        isAr ? `السجل (${id}) غير موجود في الأرصدة الافتتاحية للمنتج التام` : `Record (${id}) was not found in Finished Goods`,
        'warning'
      );
    },
  });

  const handleGenerateLotForOpt = (opt) => {
    if (isLocked) return;
    const existing = new Set(
      flattenedOpts
        .filter((o) => o.optionKey !== opt.optionKey)
        .map((o) => effectiveByKey[o.optionKey]?.batchNo)
    );
    const code = generateUniqueOpeningLotCode(opt, existing);
    updateDraft(opt.optionKey, { batchNo: code });
  };

  const handleBulkGenerateLots = () => {
    if (isLocked) return;
    const existing = new Set(
      flattenedOpts
        .map((o) => effectiveByKey[o.optionKey]?.batchNo)
        .filter((b) => String(b || '').trim())
    );
    let generated = 0;
    const nextDrafts = { ...draftsByKey };
    const nextDirty = new Set(dirtyKeys);
    for (const opt of flattenedOpts) {
      const cur = effectiveByKey[opt.optionKey] || {};
      if (Number(cur.qtyLarge) > 0 && !String(cur.batchNo || '').trim()) {
        const code = generateUniqueOpeningLotCode(opt, existing);
        existing.add(code);
        nextDrafts[opt.optionKey] = { ...(nextDrafts[opt.optionKey] || cur), batchNo: code };
        nextDirty.add(opt.optionKey);
        generated += 1;
      }
    }
    if (generated === 0) {
      showToast(isAr ? 'لا توجد صفوف بكمية وبدون كود لوط فارغ' : 'No counted rows with blank LOT codes');
      return;
    }
    setDraftsByKey(nextDrafts);
    setDirtyKeys(nextDirty);
    showToast(isAr ? `تم توليد ${generated} كود لوط فريد` : `Generated ${generated} unique LOT code(s)`);
  };

  const updateDraft = (optionKey, patch) => {
    if (isLocked) return;
    setDraftsByKey((prev) => ({
      ...prev,
      [optionKey]: { ...(prev[optionKey] || {}), ...patch },
    }));
    setDirtyKeys((prev) => new Set(prev).add(optionKey));
  };

  const handleSaveDraft = async () => {
    if (isLocked) return;
    setSaving(true);
    try {
      const ops = [];
      for (const opt of flattenedOpts) {
        const d = draftsByKey[opt.optionKey];
        if (!d) continue;
        const qtyLarge = roundQty(Math.max(0, Number(d.qtyLarge) || 0));
        const qtySmall = roundQty(qtyLarge * opt.packagingRatio);
        const costPerLarge = Math.max(0, Number(d.costPerLarge) || 0);
        const isDirty = dirtyKeys.has(opt.optionKey);
        const existing = savedByKey[opt.optionKey];
        if (!isDirty && !existing && qtyLarge === 0) continue;

        const safeKey = opt.optionKey.replace(/[^a-zA-Z0-9_-]/g, '_');
        const recId = `OBREC-finished_goods-${safeKey}`;
        ops.push((b) =>
          b.set(
            doc(db, OPENING_RECORDS_COLLECTION, recId),
            {
              tabId: 'finished_goods',
              entityId: safeKey,
              optionKey: opt.optionKey,
              productId: opt.productId,
              productCode: opt.productCode,
              suffix: opt.suffix,
              optionCode: opt.optionCode,
              nameAr: opt.nameAr,
              nameEn: opt.nameEn,
              largeUnitName: opt.largeUnitName,
              smallUnit: opt.smallUnit,
              packagingRatio: opt.packagingRatio,
              warehouse: d.warehouse || defaultFgWh,
              batchNo: String(d.batchNo || '').trim(),
              qtyLarge,
              qtySmall,
              costPerLarge,
              totalValueEgp: computeFgOptionValue(qtyLarge, costPerLarge),
              countBreakdown: d.countBreakdown || null,
              notes: String(d.notes || '').trim(),
              isDeleted: false,
              ...(existing
                ? {}
                : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
              updatedBy: actorId,
              updatedByName: actorName,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      for (let i = 0; i < ops.length; i += 350) {
        const batch = writeBatch(db);
        ops.slice(i, i + 350).forEach((fn) => fn(batch));
        await batch.commit();
      }

      const sessionBatch = writeBatch(db);
      sessionBatch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'finished_goods'),
        {
          tabId: 'finished_goods',
          status: 'in_progress',
          totalItems: summary.totalItems,
          completedItems: summary.completedItems,
          totalDebitEgp: summary.totalDebitEgp,
          totalCreditEgp: 0,
          netSuspenseDeltaEgp: summary.totalDebitEgp,
          lastActiveUserId: actorId,
          lastActiveUserName: actorName,
          lastSavedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await sessionBatch.commit();

      setDirtyKeys(new Set());
      showToast(isAr ? 'تم حفظ مسودة أرصدة المنتج التام بنجاح' : 'Finished goods opening draft saved');
    } catch (err) {
      console.error('Failed to save FG opening:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      const exportRows = flattenedOpts.map((opt) => ({
        ...opt,
        ...(draftsByKey[opt.optionKey] || {}),
      }));
      await exportFgOpeningTemplate(exportRows, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للمنتج التام' : 'FG Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const { updates, matched, skipped } = await parseFgOpeningImport(file, flattenedOpts);
      if (matched === 0) {
        showAlert({
          title: isAr ? 'لا توجد صفوف مطابقة' : 'No Matching Rows',
          message: isAr ? 'تأكد من تطابق option_key أو option_code.' : 'Check option_key or option_code columns.',
          variant: 'warning',
        });
        return;
      }
      setDraftsByKey((prev) => {
        const next = { ...prev };
        Object.entries(updates).forEach(([k, val]) => {
          next[k] = { ...(next[k] || {}), ...val, countBreakdown: null };
        });
        return next;
      });
      setDirtyKeys((prev) => {
        const next = new Set(prev);
        Object.keys(updates).forEach((k) => next.add(k));
        return next;
      });
      showToast(
        isAr
          ? `تم استيراد ${matched} خيار تعبئة (تجاهل ${skipped}) — اضغط حفظ المسودة.`
          : `Imported ${matched} pack option(s) (${skipped} skipped) — click Save Draft.`
      );
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في الاستيراد' : 'Import Error', message: err?.message, variant: 'error' });
    }
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'بحث...' : 'Search...'}
              title={isAr ? 'بحث بالمنتج أو خيار التعبئة أو اللوط' : 'Search by product, packing option, or lot'}
              className="h-8 ps-8 pe-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none w-56"
            />
          </div>

          <button
            type="button"
            onClick={() => setMissingCostOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
              missingCostOnly
                ? 'bg-rose-600 border-rose-700 text-white'
                : missingCostCount > 0
                ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                : 'bg-white border-slate-300 text-slate-500 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'بدون تكلفة' : 'Missing Cost'}</span>
            <span className="font-mono text-[10px] px-1.5 rounded-full bg-white/80 text-slate-900">{missingCostCount}</span>
          </button>

          {duplicateLotRowCount > 0 && (
            <button
              type="button"
              onClick={() => setDuplicateLotOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                duplicateLotOnly
                  ? 'bg-amber-600 border-amber-700 text-white'
                  : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'لوط مكرر' : 'Duplicate LOT'}</span>
              <span className="font-mono text-[10px] px-1.5 rounded-full bg-white/80 text-slate-900">{duplicateLotRowCount}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isLocked && (
            <button
              type="button"
              onClick={handleBulkGenerateLots}
              title={isAr ? 'توليد أكواد لوط فريدة للصفوف الفارغة التي تحتوي على كمية (دون تعديل الأكواد الموجودة)' : 'Generate unique LOT codes for blank counted rows (keeps existing codes)'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-bold text-indigo-800 transition cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'توليد أكواد اللوط' : 'Generate LOTs'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للمنتج التام' : 'Download finished goods Excel template'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Excel Template'}</span>
          </button>

          {!isLocked && (
            <>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImportFile} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={isAr ? 'استيراد أرصدة المنتج التام من Excel' : 'Import finished goods balances from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة أرصدة المنتج التام' : 'Save finished goods opening draft'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
                <span>
                  {isAr ? 'حفظ المسودة' : 'Save Draft'}
                  {dirtyKeys.size > 0 ? ` (${dirtyKeys.size})` : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {filteredOpts.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد منتجات.' : 'No products.'}
          subtitle={
            isAr
              ? 'لا توجد منتجات تامة مطابقة لمعايير البحث'
              : 'No finished goods match the current search'
          }
          actionLabel={searchTerm ? (isAr ? 'مسح البحث' : 'Clear Search') : ''}
          onAction={searchTerm ? () => setSearchTerm('') : null}
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th
                  className="py-2 px-3 text-start font-black min-w-[220px]"
                  title={isAr ? 'اسم المنتج وخيار التعبئة وكود الصنف والتشغيلة' : 'Product name, packing option, SKU code, and batch'}
                >
                  {isAr ? 'المنتج' : 'Product'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[120px]">{isAr ? 'المستودع' : 'Warehouse'}</th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[105px]"
                  title={isAr ? 'رقم التشغيلة أو اللوط' : 'Batch or lot number'}
                >
                  {isAr ? 'التشغيلة' : 'Batch'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[155px]"
                  title={isAr ? 'الكمية بالوحدة الكبرى (كرتونة/باليت)' : 'Quantity in large unit (carton/pallet)'}
                >
                  {isAr ? 'الكمية' : 'Qty'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[100px]"
                  title={isAr ? 'تكلفة الوحدة الكبرى' : 'Cost per large unit'}
                >
                  {isAr ? 'التكلفة' : 'Unit Cost'}
                </th>
                <th
                  className="py-2 px-3 text-end font-black min-w-[115px]"
                  title={isAr ? 'إجمالي القيمة بالجنيه المصري' : 'Total value in EGP'}
                >
                  {isAr ? 'القيمة' : 'Value'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[130px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2 px-2 text-center w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOpts.map((opt) => {
                const d = draftsByKey[opt.optionKey] || {};
                const qtyLarge = Number(d.qtyLarge) || 0;
                const val = computeFgOptionValue(qtyLarge, d.costPerLarge);
                const formula = formatBreakdownSummary(d.countBreakdown, { isAr });
                const packLabel = opt.hasMultiOptions
                  ? resolveDisplayPackingOptionLabel({
                      product: productsByCode[opt.productCode] || null,
                      suffix: opt.suffix,
                      code: opt.optionCode,
                      rawNameAr: opt.optionNameAr,
                      rawNameEn: opt.optionNameEn,
                      isAr,
                      fallbackMultiCount: 2,
                    })
                  : '';
                const safeKey = opt.optionKey.replace(/[^a-zA-Z0-9_-]/g, '_');
                const recId = `OBREC-finished_goods-${safeKey}`;

                const whCode = d.warehouse || defaultFgWh;
                const whColor = getWarehouseColor(warehouses, whCode);
                const missingCost = isMissingOpeningCost(qtyLarge, d.costPerLarge);
                const normBatch = String(d.batchNo || '').trim().toUpperCase();
                const isDupLot = Boolean(normBatch && duplicateLotSet.has(normBatch));

                return (
                  <tr
                    key={opt.optionKey}
                    id={`row-${recId}`}
                    data-comment-doc={recId}
                    data-highlight-id={recId}
                    data-comment-tab={tab?.routeTabId || 'ob_finished_goods'}
                    data-comment-module="opening_balances"
                    style={{ borderInlineStartColor: whColor }}
                    className={`border-s-[4px] scroll-mt-44 transition-colors ${
                      highlightedRecordId === recId
                        ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                        : missingCost
                        ? 'bg-rose-50/35 hover:bg-rose-50/60'
                        : dirtyKeys.has(opt.optionKey)
                        ? 'bg-amber-50/40'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="font-black text-slate-900 truncate max-w-[230px]">
                        {isAr ? opt.nameAr : opt.nameEn}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <CopyableCode code={opt.optionCode} />
                        {packLabel && (
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-sans font-bold text-[10px]">
                            {packLabel}
                          </span>
                        )}
                        {String(d.batchNo || '').trim() && (
                          <CopyableCode code={String(d.batchNo).trim()} prefix="LOT" />
                        )}
                      </div>
                    </td>

                    <td className="py-1.5 px-2">
                      <select
                        disabled={isLocked}
                        value={whCode}
                        onChange={(e) => updateDraft(opt.optionKey, { warehouse: e.target.value })}
                        style={{
                          borderColor: `${whColor}80`,
                          backgroundColor: `${whColor}14`,
                          color: whColor,
                        }}
                        className="w-full h-8 px-1.5 rounded-lg border font-bold text-[11px] focus:outline-none disabled:opacity-75"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.code || w.id} style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                            {isAr ? w.nameAr || w.code || w.id : w.nameEn || w.code || w.id}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          disabled={isLocked}
                          value={d.batchNo || ''}
                          onChange={(e) => updateDraft(opt.optionKey, { batchNo: e.target.value })}
                          placeholder="OB-LOT-01"
                          title={
                            isDupLot
                              ? isAr
                                ? 'كود لوط مكرر — يُرجى التعديل أو التوليد الفريد'
                                : 'Duplicate LOT code — must be unique'
                              : undefined
                          }
                          className={`w-full h-8 px-2 rounded-lg border font-mono text-xs focus:outline-none disabled:bg-slate-100 ${
                            isDupLot
                              ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold'
                              : 'border-slate-200 bg-white text-slate-800 placeholder:text-slate-300 focus:border-brand-600'
                          }`}
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => handleGenerateLotForOpt(opt)}
                            title={isAr ? 'توليد كود لوط فريد لهذا الصف' : 'Generate unique LOT code'}
                            aria-label={isAr ? 'توليد كود لوط' : 'Generate LOT'}
                            className="p-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer shrink-0"
                          >
                            <Wand2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {isDupLot && (
                        <div className="text-[9.5px] font-bold text-amber-700 mt-0.5 flex items-center gap-0.5">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{isAr ? 'مكرر' : 'Duplicate'}</span>
                        </div>
                      )}
                    </td>

                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          disabled={isLocked}
                          placeholder="0"
                          value={d.qtyLarge ?? ''}
                          onChange={(e) =>
                            updateDraft(opt.optionKey, {
                              qtyLarge: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
                              countBreakdown: null,
                            })
                          }
                          className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                        />
                        <MultiplierCountInput
                          compact
                          isAr={isAr}
                          disabled={isLocked}
                          value={d.qtyLarge ?? ''}
                          breakdown={d.countBreakdown || null}
                          onChange={({ total, breakdown }) =>
                            updateDraft(opt.optionKey, {
                              qtyLarge: breakdown ? String(total) : '',
                              countBreakdown: breakdown || null,
                            })
                          }
                          defaultUnitsPerGroup={opt.cartonsPerPallet || ''}
                          groupLabelAr="باليت / مجموعة"
                          groupLabelEn="Pallets / Groups"
                          unitLabelAr={opt.largeUnitName}
                          unitLabelEn={opt.largeUnitName}
                          looseLabelAr="فرط"
                          looseLabelEn="Loose"
                          resultUnitLabelAr={opt.largeUnitName}
                          resultUnitLabelEn={opt.largeUnitName}
                          itemSubtitle={`${opt.optionCode} — ${isAr ? opt.nameAr : opt.nameEn}`}
                        />
                      </div>
                      {formula ? (
                        <div className="mt-0.5 max-w-[175px]">
                          <CountBreakdownAuditBadge
                            isAr={isAr}
                            countBreakdown={d.countBreakdown}
                            itemCode={opt.optionCode}
                            itemTitle={isAr ? opt.nameAr : opt.nameEn}
                            unitLabel={opt.largeUnitName}
                            sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (منتج تام)"
                            sourceLabelEn="Finished Goods Opening Balance Breakdown"
                            meta={{
                              warehouse: d.warehouse || '',
                              batchNo: d.batchNo || '',
                              qty: qtyLarge,
                              unit: opt.largeUnitName,
                              countedBy: d.updatedByName || d.createdByName || '',
                              date: d.updatedAt ? String(d.updatedAt).slice(0, 10) : '',
                              docRef: d.id || opt.optionCode,
                              notes: d.notes || '',
                            }}
                          />
                        </div>
                      ) : qtyLarge > 0 && opt.packagingRatio > 1 ? (
                        <div
                          className="text-[10px] font-mono text-slate-400 mt-0.5"
                          title={isAr ? 'المكافئ بالوحدة الصغرى' : 'Equivalent in small unit'}
                        >
                          = {roundQty(qtyLarge * opt.packagingRatio).toLocaleString()} {opt.smallUnit}
                        </div>
                      ) : null}
                    </td>

                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        disabled={isLocked}
                        placeholder="0"
                        value={d.costPerLarge ?? ''}
                        onChange={(e) =>
                          updateDraft(opt.optionKey, {
                            costPerLarge: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
                          })
                        }
                        className={`w-full h-8 px-2 rounded-lg border text-center font-mono text-xs font-bold placeholder:text-slate-300 focus:outline-none disabled:bg-slate-100 ${
                          missingCost
                            ? 'border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-300'
                            : 'border-slate-200 bg-white text-slate-900 focus:border-brand-600'
                        }`}
                      />
                      {missingCost && (
                        <div className="text-[9.5px] font-bold text-rose-600 text-center mt-0.5">
                          {isAr ? 'مطلوب' : 'Required'}
                        </div>
                      )}
                    </td>

                    <td className="py-2 px-3 text-end font-mono font-black text-slate-900 tabular-nums whitespace-nowrap">
                      {val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>

                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={d.notes || ''}
                        onChange={(e) => updateDraft(opt.optionKey, { notes: e.target.value })}
                        placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>

                    <td className="py-1.5 px-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <RowCommentButton
                          docId={recId}
                          docNumber={`FG • ${opt.optionCode}`}
                          tab={tab?.routeTabId || 'ob_finished_goods'}
                          module="opening_balances"
                        />
                        <OpenRecordInNewTabButton
                          tab={tab?.routeTabId || 'ob_finished_goods'}
                          module="opening_balances"
                          recordId={recId}
                          isAr={isAr}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-black">
              <tr>
                <td
                  colSpan={5}
                  className="py-2.5 px-3 text-start"
                  title={isAr ? 'خيارات التعبئة المرصودة وإجمالي الوحدات الكبرى' : 'Counted packing options and total large units'}
                >
                  {isAr
                    ? `المرصود: ${summary.completedItems}/${summary.totalItems} • الوحدات الكبرى: ${summary.totalLargeQty.toLocaleString()}`
                    : `Counted: ${summary.completedItems}/${summary.totalItems} • Large Units: ${summary.totalLargeQty.toLocaleString()}`}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums">
                  {summary.totalDebitEgp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

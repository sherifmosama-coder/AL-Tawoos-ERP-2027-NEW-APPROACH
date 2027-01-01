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
import { Plus, Trash2, Download, Upload, Save, Search, Wand2, AlertTriangle } from 'lucide-react';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import MultiplierCountInput from '../shared/MultiplierCountInput';
import CountBreakdownAuditBadge from '../shared/CountBreakdownAuditBadge';
import { RowCommentButton } from '../comments';
import { useNotification } from '../../context/NotificationContext';
import { formatBreakdownSummary } from '../../utils/multiplierCountHelpers';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import {
  flattenItemVariations,
  computeRawLotValue,
  summarizeRawRecords,
  isOpeningDataRecord,
  roundQty,
  isMissingOpeningCost,
  generateUniqueOpeningLotCode,
  findDuplicateLotCodes,
  getWarehouseColor,
} from '../../utils/openingBalancesInventoryHelpers';
import {
  exportRawOpeningTemplate,
  parseRawOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLotKey() {
  return `lot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — Raw Materials, Packaging & Spare Parts (`ob_raw_materials`).
 * Displays EVERY active non-utility item variation and supports multiple lots/batches per variation
 * with interactive `MultiplierCountInput`, Excel templates, and Comments.
 */
export default function OpeningRawMaterialsTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [suppliersMap, setSuppliersMap] = useState({});
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [flagFilter, setFlagFilter] = useState('all');
  const [missingCostOnly, setMissingCostOnly] = useState(false);
  const [duplicateLotOnly, setDuplicateLotOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const defaultWh = useMemo(() => {
    const raw = warehouses.find((w) => String(w.code || w.id).toUpperCase() === 'WH-01');
    return raw?.code || raw?.id || warehouses[0]?.code || warehouses[0]?.id || 'WH-01';
  }, [warehouses]);

  const flattenedVars = useMemo(
    () => flattenItemVariations(items, defaultWh, suppliersMap),
    [items, defaultWh, suppliersMap]
  );

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'items')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'warehouses')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'suppliers')).catch(() => ({ docs: [] })),
    ]).then(([iSnap, wSnap, sSnap]) => {
      setItems(iSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })));
      setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((w) => !w.isDeleted));
      const sMap = {};
      sSnap.docs.forEach((d) => {
        sMap[d.id] = { id: d.id, ...d.data() };
      });
      setSuppliersMap(sMap);
    });
  }, []);

  useEffect(() => {
    if (items.length === 0) return undefined;
    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'raw_materials')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const saved = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord);
        setSavedIds(new Set(saved.map((r) => r.id)));

        if (!dirty) {
          const byVariantKey = {};
          saved.forEach((r) => {
            const k = r.variantKey || `${r.itemCode}::${r.suffix || 'A'}`;
            (byVariantKey[k] ||= []).push(r);
          });

          const merged = [];
          flattenedVars.forEach((v) => {
            const existingLots = byVariantKey[v.variantKey];
            if (existingLots && existingLots.length > 0) {
              existingLots.forEach((lot) => {
                merged.push({
                  ...v,
                  ...lot,
                  qtySmall: Number(lot.qtySmall) > 0 ? String(lot.qtySmall) : '',
                  unitCost: Number(lot.unitCost) > 0 ? String(lot.unitCost) : '',
                });
              });
            } else {
              const safeKey = v.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_');
              const entityId = `${safeKey}_base`;
              merged.push({
                id: `OBREC-raw_materials-${entityId}`,
                entityId,
                ...v,
                warehouse: v.defaultWarehouse,
                batchNo: '',
                expiryDate: '',
                qtySmall: '',
                unitCost: v.defaultUnitCost > 0 ? String(v.defaultUnitCost) : '',
                countBreakdown: null,
                notes: '',
                isExtraLot: false,
              });
            }
          });
          setRows(merged);
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load raw opening records:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [items, flattenedVars, dirty]);

  const summary = useMemo(
    () =>
      summarizeRawRecords(
        flattenedVars,
        rows.map((r) => ({ ...r, qtySmall: Number(r.qtySmall) || 0, unitCost: Number(r.unitCost) || 0 }))
      ),
    [flattenedVars, rows]
  );

  const missingCostCount = useMemo(
    () => rows.filter((r) => isMissingOpeningCost(r.qtySmall, r.unitCost)).length,
    [rows]
  );

  const duplicateLotSet = useMemo(
    () => findDuplicateLotCodes(rows.map((r) => r.batchNo)),
    [rows]
  );

  const duplicateLotRowCount = useMemo(
    () => rows.filter((r) => duplicateLotSet.has(String(r.batchNo || '').trim().toUpperCase())).length,
    [rows, duplicateLotSet]
  );

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      if (flagFilter !== 'all' && !String(r.flags || '').includes(flagFilter)) return false;
      if (missingCostOnly && !isMissingOpeningCost(r.qtySmall, r.unitCost)) return false;
      if (duplicateLotOnly && !duplicateLotSet.has(String(r.batchNo || '').trim().toUpperCase())) return false;
      if (q) {
        const hay = `${r.itemCode} ${r.variantCode} ${r.nameAr} ${r.nameEn} ${r.shortName || ''} ${r.specsLabel || ''} ${r.packingLabel || ''} ${r.supplierNameAr || ''} ${r.supplierNameEn || ''} ${r.batchNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, searchTerm, flagFilter, missingCostOnly, duplicateLotOnly, duplicateLotSet]);

  const handleGenerateLotForRow = (row) => {
    if (isLocked) return;
    const existing = new Set(rows.filter((x) => x.id !== row.id).map((x) => x.batchNo));
    const code = generateUniqueOpeningLotCode(row, existing);
    updateRow(row.id, { batchNo: code });
  };

  const handleBulkGenerateLots = () => {
    if (isLocked) return;
    const existing = new Set(rows.map((x) => x.batchNo).filter((b) => String(b || '').trim()));
    let generated = 0;
    const nextRows = rows.map((r) => {
      if (Number(r.qtySmall) > 0 && !String(r.batchNo || '').trim()) {
        const code = generateUniqueOpeningLotCode(r, existing);
        existing.add(code);
        generated += 1;
        return { ...r, batchNo: code };
      }
      return r;
    });
    if (generated === 0) {
      showToast(isAr ? 'لا توجد صفوف بكمية وبدون كود لوط فارغ' : 'No counted rows with blank LOT codes');
      return;
    }
    setRows(nextRows);
    setDirty(true);
    showToast(isAr ? `تم توليد ${generated} كود لوط فريد` : `Generated ${generated} unique LOT code(s)`);
  };

  const updateRow = (recId, patch) => {
    if (isLocked) return;
    setRows((prev) => prev.map((r) => (r.id === recId ? { ...r, ...patch } : r)));
    setDirty(true);
  };

  const handleAddLot = (baseRow) => {
    if (isLocked) return;
    const key = `${baseRow.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_')}_${makeLotKey()}`;
    const newRow = {
      ...baseRow,
      id: `OBREC-raw_materials-${key}`,
      entityId: key,
      batchNo: '',
      expiryDate: '',
      qtySmall: '',
      countBreakdown: null,
      notes: '',
      isExtraLot: true,
    };
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.id === baseRow.id);
      if (idx === -1) return [...prev, newRow];
      const next = [...prev];
      next.splice(idx + 1, 0, newRow);
      return next;
    });
    setDirty(true);
  };

  const handleRemoveLot = (row) => {
    if (isLocked) return;
    if (savedIds.has(row.id)) {
      setRemovedIds((prev) => [...prev, row.id]);
    }
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    setDirty(true);
  };

  const handleSaveDraft = async () => {
    if (isLocked) return;
    setSaving(true);
    try {
      const ops = [];
      for (const id of removedIds) {
        ops.push((b) =>
          b.set(
            doc(db, OPENING_RECORDS_COLLECTION, id),
            {
              tabId: 'raw_materials',
              isDeleted: true,
              updatedBy: actorId,
              updatedByName: actorName,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      for (const r of rows) {
        const qtySmall = roundQty(Math.max(0, Number(r.qtySmall) || 0));
        const unitCost = Math.max(0, Number(r.unitCost) || 0);
        const shouldPersist = qtySmall > 0 || savedIds.has(r.id) || String(r.notes || '').trim() || String(r.batchNo || '').trim();
        if (!shouldPersist) continue;

        ops.push((b) =>
          b.set(
            doc(db, OPENING_RECORDS_COLLECTION, r.id),
            {
              tabId: 'raw_materials',
              entityId: r.entityId,
              variantKey: r.variantKey,
              itemCode: r.itemCode,
              suffix: r.suffix,
              variantCode: r.variantCode,
              nameAr: r.nameAr,
              nameEn: r.nameEn,
              smallUnit: r.smallUnit,
              warehouse: r.warehouse || defaultWh,
              batchNo: String(r.batchNo || '').trim(),
              expiryDate: String(r.expiryDate || '').slice(0, 10),
              qtySmall,
              unitCost,
              totalValueEgp: computeRawLotValue(qtySmall, unitCost),
              countBreakdown: r.countBreakdown || null,
              notes: String(r.notes || '').trim(),
              isExtraLot: Boolean(r.isExtraLot),
              isDeleted: false,
              ...(savedIds.has(r.id)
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

      // Commit in chunks of 350 writes
      for (let i = 0; i < ops.length; i += 350) {
        const batch = writeBatch(db);
        ops.slice(i, i + 350).forEach((fn) => fn(batch));
        await batch.commit();
      }

      const sessionBatch = writeBatch(db);
      sessionBatch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'raw_materials'),
        {
          tabId: 'raw_materials',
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

      setRemovedIds([]);
      setDirty(false);
      showToast(isAr ? 'تم حفظ مسودة أرصدة الخامات واللوطات' : 'Raw materials draft saved');
    } catch (err) {
      console.error('Failed to save raw materials opening:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportRawOpeningTemplate(rows, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للخامات' : 'Raw materials Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const { imported, skipped } = await parseRawOpeningImport(file, flattenedVars);
      if (imported.length === 0) {
        showAlert({
          title: isAr ? 'لا توجد صفوف مطابقة' : 'No Matching Rows',
          message: isAr ? 'تأكد من تطابق variant_key أو variant_code.' : 'Check variant_key or variant_code columns.',
          variant: 'warning',
        });
        return;
      }
      setRows((prev) => {
        const next = [...prev];
        imported.forEach((imp) => {
          const existingIdx = next.findIndex(
            (r) => r.variantKey === imp.variantKey && !r.isExtraLot && r.qtySmall === '' && !r.batchNo
          );
          if (existingIdx >= 0) {
            next[existingIdx] = { ...next[existingIdx], ...imp };
          } else {
            const key = `${imp.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_')}_${makeLotKey()}`;
            next.push({
              id: `OBREC-raw_materials-${key}`,
              entityId: key,
              ...imp,
              countBreakdown: null,
              isExtraLot: true,
            });
          }
        });
        return next;
      });
      setDirty(true);
      showToast(
        isAr
          ? `تم استيراد ${imported.length} سطر (تجاهل ${skipped}) — اضغط حفظ المسودة.`
          : `Imported ${imported.length} row(s) (${skipped} skipped) — click Save Draft.`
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
              placeholder={isAr ? 'بحث بالاسم، المواصفات، المورد...' : 'Search name, specs, supplier...'}
              title={isAr ? 'بحث بالاسم أو المواصفات أو التعبئة أو المورد أو الكود أو اللوط' : 'Search by name, specs, packing, supplier, code, or lot'}
              className="h-8 ps-8 pe-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none w-60"
            />
          </div>

          <select
            value={flagFilter}
            onChange={(e) => setFlagFilter(e.target.value)}
            title={isAr ? 'تصفية حسب نوع الصنف (R خامات، M وسيطة، X قطع غيار)' : 'Filter by item type (R Raw, M Intermediate, X Spare Parts)'}
            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 focus:border-brand-600 outline-none"
          >
            <option value="all">{isAr ? 'الكل' : 'All'}</option>
            <option value="R">{isAr ? 'خامات (R)' : 'Raw (R)'}</option>
            <option value="M">{isAr ? 'وسيطة (M)' : 'Intermediate (M)'}</option>
            <option value="X">{isAr ? 'قطع غيار (X)' : 'Spare Parts (X)'}</option>
          </select>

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
            title={isAr ? 'تحميل قالب Excel للخامات' : 'Download raw materials Excel template'}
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
                title={isAr ? 'استيراد أرصدة الخامات من ملف Excel' : 'Import raw materials balances from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة أرصدة الخامات واللوطات' : 'Save raw materials and lots draft'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
                <span>{isAr ? 'حفظ المسودة' : 'Save Draft'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {filteredRows.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد خامات.' : 'No raw materials.'}
          subtitle={
            isAr
              ? 'لا توجد خامات مطابقة لمعايير البحث أو التصفية'
              : 'No raw materials match the current search or filter'
          }
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th
                  className="py-2 px-3 text-start font-black min-w-[270px]"
                  title={isAr ? 'اسم الصنف مع المواصفات والتعبئة والمورد لكل متغير' : 'Item name with variation specs, packing, and supplier'}
                >
                  {isAr ? 'الصنف والمتغير (المواصفات • التعبئة • المورد)' : 'Item & Variation (Specs • Packing • Supplier)'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[115px]">{isAr ? 'المستودع' : 'Warehouse'}</th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[115px]"
                  title={isAr ? 'رقم التشغيلة أو اللوط' : 'Batch or lot number'}
                >
                  {isAr ? 'اللوط' : 'Batch / Lot'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[120px]"
                  title={isAr ? 'تاريخ انتهاء الصلاحية' : 'Expiry date'}
                >
                  {isAr ? 'الصلاحية' : 'Expiry'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[140px]"
                  title={isAr ? 'الكمية بالوحدة الصغرى' : 'Quantity in small unit'}
                >
                  {isAr ? 'الكمية' : 'Qty'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[95px]"
                  title={isAr ? 'التكلفة للوحدة الصغرى' : 'Cost per small unit'}
                >
                  {isAr ? 'التكلفة' : 'Unit Cost'}
                </th>
                <th
                  className="py-2 px-3 text-end font-black min-w-[105px]"
                  title={isAr ? 'إجمالي القيمة بالجنيه المصري' : 'Total value in EGP'}
                >
                  {isAr ? 'القيمة' : 'Value'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[120px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2 px-2 text-center w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.map((r) => {
                const val = computeRawLotValue(r.qtySmall, r.unitCost);
                const formula = formatBreakdownSummary(r.countBreakdown, { isAr });
                const whCode = r.warehouse || defaultWh;
                const whColor = getWarehouseColor(warehouses, whCode);
                const missingCost = isMissingOpeningCost(r.qtySmall, r.unitCost);
                const normBatch = String(r.batchNo || '').trim().toUpperCase();
                const isDupLot = Boolean(normBatch && duplicateLotSet.has(normBatch));
                return (
                  <tr
                    key={r.id}
                    style={{ borderInlineStartColor: whColor }}
                    className={`border-s-[4px] ${
                      missingCost
                        ? 'bg-rose-50/35 hover:bg-rose-50/60'
                        : r.isExtraLot
                        ? 'bg-brand-50/25 hover:bg-brand-50/40'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="font-black text-slate-900 leading-snug">
                        {isAr ? r.nameAr : r.nameEn}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        {r.specsLabel && (
                          <span
                            title={r.specsLabel}
                            className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700 leading-tight"
                          >
                            {r.specsLabel}
                          </span>
                        )}
                        {r.packingLabel && (
                          <span
                            title={isAr ? 'التعبئة / الشدة' : 'Packing'}
                            className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200/80 text-[10px] font-bold text-indigo-800 leading-tight"
                          >
                            {r.packingLabel}
                          </span>
                        )}
                        {(isAr ? r.supplierNameAr : r.supplierNameEn) && (
                          <span
                            title={isAr ? 'المورد' : 'Supplier'}
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-tight ${
                              r.isInHouse
                                ? 'bg-violet-50 border-violet-200 text-violet-800'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            }`}
                          >
                            {isAr ? r.supplierNameAr : r.supplierNameEn}
                          </span>
                        )}
                        {String(r.batchNo || '').trim() && (
                          <CopyableCode code={String(r.batchNo).trim()} prefix="LOT" />
                        )}
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <select
                        disabled={isLocked}
                        value={whCode}
                        onChange={(e) => updateRow(r.id, { warehouse: e.target.value })}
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
                          value={r.batchNo || ''}
                          onChange={(e) => updateRow(r.id, { batchNo: e.target.value })}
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
                            onClick={() => handleGenerateLotForRow(r)}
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
                      <input
                        type="date"
                        disabled={isLocked}
                        dir="ltr"
                        value={r.expiryDate || ''}
                        onChange={(e) => updateRow(r.id, { expiryDate: e.target.value })}
                        className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-700 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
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
                          value={r.qtySmall ?? ''}
                          onChange={(e) =>
                            updateRow(r.id, {
                              qtySmall: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
                              countBreakdown: null,
                            })
                          }
                          className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                        />
                        <MultiplierCountInput
                          compact
                          isAr={isAr}
                          disabled={isLocked}
                          value={r.qtySmall ?? ''}
                          breakdown={r.countBreakdown || null}
                          onChange={({ total, breakdown }) =>
                            updateRow(r.id, {
                              qtySmall: breakdown ? String(total) : '',
                              countBreakdown: breakdown || null,
                            })
                          }
                          groupLabelAr="عبوة/باليت"
                          groupLabelEn="Packs / Pallets"
                          unitLabelAr={r.smallUnit}
                          unitLabelEn={r.smallUnit}
                          looseLabelAr="فرط"
                          looseLabelEn="Loose"
                          resultUnitLabelAr={r.smallUnit}
                          resultUnitLabelEn={r.smallUnit}
                          itemSubtitle={`${r.variantCode} — ${isAr ? r.nameAr : r.nameEn}`}
                        />
                      </div>
                      {formula && (
                        <div className="mt-0.5 max-w-[165px]">
                          <CountBreakdownAuditBadge
                            isAr={isAr}
                            countBreakdown={r.countBreakdown}
                            itemCode={r.variantCode}
                            itemTitle={isAr ? r.nameAr : r.nameEn}
                            unitLabel={r.smallUnit}
                            sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (خامات)"
                            sourceLabelEn="Raw Material Opening Balance Breakdown"
                            meta={{
                              warehouse: r.warehouse || '',
                              batchNo: r.batchNo || '',
                              qty: Number(r.qtySmall) || 0,
                              unit: r.smallUnit,
                              countedBy: r.updatedByName || r.createdByName || '',
                              date: r.updatedAt ? String(r.updatedAt).slice(0, 10) : '',
                              docRef: r.id,
                              notes: r.notes || '',
                            }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        disabled={isLocked}
                        placeholder="0"
                        value={r.unitCost ?? ''}
                        onChange={(e) =>
                          updateRow(r.id, {
                            unitCost: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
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
                        value={r.notes || ''}
                        onChange={(e) => updateRow(r.id, { notes: e.target.value })}
                        placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => handleAddLot(r)}
                            title={isAr ? 'إضافة لوط آخر لنفس المتغير' : 'Add another lot for this variation'}
                            aria-label={isAr ? 'إضافة لوط' : 'Add lot'}
                            className="p-1.5 rounded-lg text-brand-600 hover:bg-brand-50 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <RowCommentButton
                          docId={r.id}
                          docNumber={`RAW • ${r.variantCode}`}
                          tab={tab?.routeTabId || 'ob_raw_materials'}
                          module="opening_balances"
                        />
                        {!isLocked && r.isExtraLot && (
                          <button
                            type="button"
                            onClick={() => handleRemoveLot(r)}
                            aria-label={isAr ? 'حذف اللوط' : 'Remove lot'}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-black">
              <tr>
                <td
                  colSpan={6}
                  className="py-2.5 px-3 text-start"
                  title={isAr ? 'المتغيرات المرصودة من الإجمالي وعدد اللوطات النشطة' : 'Counted variations out of total and active lots count'}
                >
                  {isAr
                    ? `المرصود: ${summary.completedItems}/${summary.totalItems} • اللوطات: ${summary.activeLotsCount}`
                    : `Counted: ${summary.completedItems}/${summary.totalItems} • Lots: ${summary.activeLotsCount}`}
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

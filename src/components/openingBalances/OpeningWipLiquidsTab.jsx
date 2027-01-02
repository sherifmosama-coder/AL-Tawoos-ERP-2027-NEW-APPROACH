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
import { Plus, Trash2, Download, Upload, Save } from 'lucide-react';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import { RowCommentButton } from '../comments';
import OpenRecordInNewTabButton from './OpenRecordInNewTabButton';
import { useOpeningDeepLinkTarget } from '../../hooks/useOpeningDeepLinkTarget';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import {
  computeWipEntryValue,
  summarizeWipRecords,
  isOpeningDataRecord,
  roundQty,
} from '../../utils/openingBalancesInventoryHelpers';
import {
  exportWipOpeningTemplate,
  parseWipOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeWipKey() {
  return `wip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — WIP & Bulk Liquids (`ob_wip_liquids`, GL `1020202`).
 * Captures floor liquid vessels, bulk liquid tanks, and staged WIP materials carried over at cutover.
 */
export default function OpeningWipLiquidsTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [vessels, setVessels] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'floor_liquid_vessels')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'items')).catch(() => ({ docs: [] })),
    ]).then(([vSnap, iSnap]) => {
      setVessels(vSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      const mats = iSnap.docs
        .map((d) => ({ id: d.id, code: d.id, ...d.data() }))
        .filter((it) => !it.isDeleted && String(it.flags || '').toUpperCase().includes('M'));
      setMaterials(mats);
    });
  }, []);

  useEffect(() => {
    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'wip_liquids')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const saved = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord);
        setSavedIds(new Set(saved.map((r) => r.id)));

        if (!dirty) {
          if (saved.length > 0) {
            setRows(
              saved.map((r) => ({
                ...r,
                volumeLiters: Number(r.volumeLiters) > 0 ? String(r.volumeLiters) : '',
                unitCost: Number(r.unitCost) > 0 ? String(r.unitCost) : '',
              }))
            );
          } else if (vessels.length > 0) {
            setRows(
              vessels.map((v) => {
                const key = `vessel_${v.id}`;
                return {
                  id: `OBREC-wip_liquids-${key}`,
                  entityId: key,
                  entryType: 'vessel',
                  tankNumber: String(v.materialCode || v.id),
                  materialCode: v.materialCode || v.id,
                  materialNameAr: v.materialNameAr || v.materialCode || v.id,
                  batchNo: 'OB-VESSEL',
                  volumeLiters: '',
                  unitCost: '',
                  notes: '',
                };
              })
            );
          }
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load WIP opening records:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [vessels, dirty]);

  const summary = useMemo(
    () =>
      summarizeWipRecords(
        rows.map((r) => ({
          ...r,
          volumeLiters: Number(r.volumeLiters) || 0,
          unitCost: Number(r.unitCost) || 0,
        }))
      ),
    [rows]
  );

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_wip_liquids',
    loading,
    hasRecord: (id) => rows.some((r) => r.id === id),
    onNotFound: (id) => {
      showToast(
        isAr ? `السجل (${id}) غير موجود في سوائل تحت التشغيل` : `Record (${id}) was not found in WIP Liquids`,
        'warning'
      );
    },
  });

  const addRow = (entryType) => {
    if (isLocked) return;
    const key = makeWipKey();
    setRows((prev) => [
      ...prev,
      {
        id: `OBREC-wip_liquids-${key}`,
        entityId: key,
        entryType,
        tankNumber: '',
        materialCode: materials[0]?.code || '',
        materialNameAr: materials[0]?.nameAr || '',
        batchNo: '',
        volumeLiters: '',
        unitCost: '',
        notes: '',
      },
    ]);
    setDirty(true);
  };

  const updateRow = (idx, patch) => {
    if (isLocked) return;
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, ...patch };
        if (patch.materialCode !== undefined) {
          const mat = materials.find((m) => m.code === patch.materialCode);
          if (mat) next.materialNameAr = mat.nameAr || mat.code;
        }
        return next;
      })
    );
    setDirty(true);
  };

  const removeRow = (idx) => {
    if (isLocked) return;
    const target = rows[idx];
    if (target?.id && savedIds.has(target.id)) {
      setRemovedIds((prev) => [...prev, target.id]);
    }
    setRows((prev) => prev.filter((_, i) => i !== idx));
    setDirty(true);
  };

  const handleSaveDraft = async () => {
    if (isLocked) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      for (const id of removedIds) {
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, id),
          {
            tabId: 'wip_liquids',
            isDeleted: true,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      for (const r of rows) {
        const recId = r.id || `OBREC-wip_liquids-${makeWipKey()}`;
        const entityId = r.entityId || recId.replace('OBREC-wip_liquids-', '');
        const vol = roundQty(Math.max(0, Number(r.volumeLiters) || 0));
        const uc = Math.max(0, Number(r.unitCost) || 0);
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            tabId: 'wip_liquids',
            entityId,
            entryType: ['vessel', 'tank', 'staged'].includes(r.entryType) ? r.entryType : 'vessel',
            tankNumber: String(r.tankNumber || '').trim(),
            materialCode: String(r.materialCode || '').trim(),
            materialNameAr: String(r.materialNameAr || r.materialCode || '').trim(),
            batchNo: String(r.batchNo || '').trim(),
            volumeLiters: vol,
            unitCost: uc,
            totalValueEgp: computeWipEntryValue(vol, uc),
            notes: String(r.notes || '').trim(),
            isDeleted: false,
            ...(savedIds.has(recId)
              ? {}
              : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'wip_liquids'),
        {
          tabId: 'wip_liquids',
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

      await batch.commit();
      setRemovedIds([]);
      setDirty(false);
      showToast(isAr ? 'تم حفظ مسودة السوائل وتحت التشغيل' : 'WIP & liquids draft saved');
    } catch (err) {
      console.error('Failed to save WIP opening:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportWipOpeningTemplate(rows, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للسوائل' : 'WIP Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const imported = await parseWipOpeningImport(file);
      if (imported.length === 0) {
        showAlert({
          title: isAr ? 'لا توجد صفوف صالحة' : 'No Valid Rows',
          message: isAr ? 'تأكد من تعبئة material_code و volume_liters.' : 'Check material_code and volume_liters columns.',
          variant: 'warning',
        });
        return;
      }
      const mapped = imported.map((item) => {
        const key = makeWipKey();
        return { id: `OBREC-wip_liquids-${key}`, entityId: key, ...item };
      });
      setRows((prev) => [...prev, ...mapped]);
      setDirty(true);
      showToast(
        isAr
          ? `تم استيراد ${mapped.length} سجل — اضغط حفظ المسودة.`
          : `Imported ${mapped.length} row(s) — click Save Draft.`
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
          {!isLocked && (
            <>
              <button
                type="button"
                onClick={() => addRow('vessel')}
                title={isAr ? 'إضافة خزان صالة أو تانك تحضير' : 'Add floor vessel or bulk tank'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-black transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة خزان' : 'Add Tank'}</span>
              </button>
              <button
                type="button"
                onClick={() => addRow('staged')}
                title={isAr ? 'إضافة خامة مرحّلة تحت التشغيل (WIP)' : 'Add staged work-in-progress material'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-black transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة WIP' : 'Add WIP'}</span>
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للسوائل' : 'Download WIP Excel template'}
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
                title={isAr ? 'استيراد أرصدة السوائل من Excel' : 'Import WIP balances from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة السوائل وتحت التشغيل' : 'Save WIP and liquids draft'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
                <span>{isAr ? 'حفظ المسودة' : 'Save Draft'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد أرصدة سوائل.' : 'No WIP liquids.'}
          subtitle={
            isAr
              ? 'لا توجد أرصدة سوائل أو تشغيل تحت التنفيذ مسجلة'
              : 'No WIP or bulk liquid carryover rows added yet'
          }
          actionLabel={!isLocked ? (isAr ? '+ تانك / خزان' : '+ Vessel / Tank') : ''}
          onAction={!isLocked ? () => addRow('vessel') : null}
          secondaryLabel={!isLocked ? (isAr ? '+ تشغيل تحت التنفيذ' : '+ Staged WIP') : ''}
          onSecondary={!isLocked ? () => addRow('staged') : null}
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th
                  className="py-2 px-3 text-start font-black min-w-[180px]"
                  title={isAr ? 'اسم التانك أو الخامة وأكواد المرجع واللوط' : 'Tank or material name with reference and lot codes'}
                >
                  {isAr ? 'التانك / الخامة' : 'Tank / Material'}
                </th>
                <th className="py-2 px-2 text-center font-black w-28">{isAr ? 'النوع' : 'Type'}</th>
                <th className="py-2 px-2 text-start font-black min-w-[100px]">{isAr ? 'رقم التانك' : 'Tank #'}</th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[180px]"
                  title={isAr ? 'الخامة أو الخلطة الوسيطة (M)' : 'Intermediate material or recipe (M)'}
                >
                  {isAr ? 'الخامة' : 'Material'}
                </th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[110px]"
                  title={isAr ? 'مرجع التشغيلة أو اللوط' : 'Batch or lot reference'}
                >
                  {isAr ? 'التشغيلة' : 'Batch'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[105px]"
                  title={isAr ? 'الحجم باللتر أو الوزن بالكجم' : 'Volume in liters or weight in kg'}
                >
                  {isAr ? 'الحجم' : 'Volume'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[100px]"
                  title={isAr ? 'تكلفة الوحدة (لتر أو كجم)' : 'Cost per unit (L or kg)'}
                >
                  {isAr ? 'التكلفة' : 'Unit Cost'}
                </th>
                <th
                  className="py-2 px-3 text-end font-black min-w-[110px]"
                  title={isAr ? 'إجمالي القيمة بالجنيه المصري' : 'Total value in EGP'}
                >
                  {isAr ? 'القيمة' : 'Value'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[120px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2 px-2 text-center w-20" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, idx) => {
                const val = computeWipEntryValue(r.volumeLiters, r.unitCost);
                const matObj = materials.find((m) => m.code === r.materialCode);
                const typeLabel =
                  r.entryType === 'tank'
                    ? (isAr ? 'تانك تحضير' : 'Bulk Tank')
                    : r.entryType === 'staged'
                    ? (isAr ? 'خامة WIP' : 'Staged WIP')
                    : (isAr ? 'خزان صالة' : 'Floor Vessel');
                const displayName = isAr
                  ? (r.materialNameAr || matObj?.nameAr || r.tankNumber || typeLabel)
                  : (matObj?.nameEn || r.materialNameAr || r.tankNumber || typeLabel);
                return (
                  <tr
                    key={r.id || idx}
                    id={r.id ? `row-${r.id}` : undefined}
                    data-comment-doc={r.id || undefined}
                    data-highlight-id={r.id || undefined}
                    data-comment-tab={tab?.routeTabId || 'ob_wip_liquids'}
                    data-comment-module="opening_balances"
                    className={`scroll-mt-44 transition-colors ${
                      highlightedRecordId === r.id
                        ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="font-black text-slate-900 truncate max-w-[190px]">
                        {displayName}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {r.materialCode && <CopyableCode code={r.materialCode} />}
                        {r.tankNumber && r.tankNumber !== r.materialCode && (
                          <CopyableCode code={r.tankNumber} prefix="#" />
                        )}
                        {r.batchNo && <CopyableCode code={r.batchNo} prefix="LOT" />}
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <select
                        disabled={isLocked}
                        value={r.entryType || 'vessel'}
                        onChange={(e) => updateRow(idx, { entryType: e.target.value })}
                        className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-800 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      >
                        <option value="vessel">{isAr ? 'خزان صالة' : 'Floor Vessel'}</option>
                        <option value="tank">{isAr ? 'تانك تحضير' : 'Bulk Tank'}</option>
                        <option value="staged">{isAr ? 'خامة WIP' : 'Staged WIP'}</option>
                      </select>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={r.tankNumber || ''}
                        onChange={(e) => updateRow(idx, { tankNumber: e.target.value })}
                        placeholder="A / #1"
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-800 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      {materials.length > 0 ? (
                        <select
                          disabled={isLocked}
                          value={r.materialCode || ''}
                          onChange={(e) => updateRow(idx, { materialCode: e.target.value })}
                          className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none disabled:bg-slate-100"
                        >
                          <option value="">{isAr ? 'اختر...' : 'Select...'}</option>
                          {materials.map((m) => (
                            <option key={m.code} value={m.code}>
                              {m.code} — {isAr ? m.nameAr : m.nameEn || m.nameAr}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          disabled={isLocked}
                          value={r.materialCode || ''}
                          onChange={(e) => updateRow(idx, { materialCode: e.target.value, materialNameAr: e.target.value })}
                          placeholder="M-001"
                          className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-xs focus:border-brand-600 outline-none disabled:bg-slate-100"
                        />
                      )}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={r.batchNo || ''}
                        onChange={(e) => updateRow(idx, { batchNo: e.target.value })}
                        placeholder="OB-WIP-01"
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-800 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        disabled={isLocked}
                        placeholder="0"
                        value={r.volumeLiters ?? ''}
                        onChange={(e) => updateRow(idx, { volumeLiters: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)) })}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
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
                        onChange={(e) => updateRow(idx, { unitCost: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)) })}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-2 px-3 text-end font-mono font-black text-slate-900 tabular-nums whitespace-nowrap">
                      {val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={r.notes || ''}
                        onChange={(e) => updateRow(idx, { notes: e.target.value })}
                        placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <RowCommentButton
                          docId={r.id}
                          docNumber={`WIP • ${r.tankNumber || idx + 1}`}
                          tab={tab?.routeTabId || 'ob_wip_liquids'}
                          module="opening_balances"
                        />
                        <OpenRecordInNewTabButton
                          tab={tab?.routeTabId || 'ob_wip_liquids'}
                          module="opening_balances"
                          recordId={r.id}
                          isAr={isAr}
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removeRow(idx)}
                            aria-label={isAr ? 'حذف السجل' : 'Remove row'}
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
                  colSpan={7}
                  className="py-2.5 px-3 text-start"
                  title={isAr ? 'إجمالي الحجم باللتر/كجم وعدد السجلات المكتملة' : 'Total volume (L/kg) and completed rows'}
                >
                  {isAr
                    ? `الحجم: ${summary.totalVolumeLiters.toLocaleString()} ل/كجم • السجلات: ${summary.completedItems}/${summary.totalItems}`
                    : `Volume: ${summary.totalVolumeLiters.toLocaleString()} L/kg • Rows: ${summary.completedItems}/${summary.totalItems}`}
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

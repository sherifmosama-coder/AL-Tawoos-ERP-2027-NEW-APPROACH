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
import { Plus, Trash2, Download, Upload, Save, Search, Truck } from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import { RowCommentButton } from '../comments';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import {
  SUPPLIERS_RAW_AP_CODE,
  SUPPLIERS_SERVICE_AP_CODE,
  SUPPLIER_ADVANCES_CODE,
  resolveSupplierPayableGl,
  computeClientRemaining,
  summarizeSuppliersOpening,
  isOpeningDataRecord,
  round2,
} from '../../utils/openingBalancesPartnersHelpers';
import {
  exportSuppliersOpeningTemplate,
  parseSuppliersOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLocalId() {
  return `sup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — Suppliers & Open Pre-ERP Bills (`ob_suppliers`).
 * Auto-routes Raw (`2020101`) vs Service (`2020102`) payable GL + Supplier Advances (`1020407`).
 */
export default function OpeningSuppliersTab({ openingConfig, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [suppliers, setSuppliers] = useState([]);
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [kindFilter, setKindFilter] = useState('all'); // 'all' | 'supplier_bill' | 'supplier_advance'
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const supplierMap = useMemo(() => {
    const map = {};
    suppliers.forEach((s) => {
      map[s.id] = s;
    });
    return map;
  }, [suppliers]);

  useEffect(() => {
    getDocs(collection(db, 'suppliers'))
      .then((snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((s) => !s.isDeleted)
          .sort((a, b) =>
            String(a.nameAr || a.name || a.id).localeCompare(String(b.nameAr || b.name || b.id))
          );
        setSuppliers(list);
      })
      .catch(() => {});

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'suppliers')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord)
          .sort((a, b) =>
            String(a.dueDate || a.paidDate || '').localeCompare(
              String(b.dueDate || b.paidDate || '')
            )
          );
        setSavedIds(new Set(loaded.map((r) => r.id)));
        if (!dirty) {
          setRows(
            loaded.map((r) => ({
              ...r,
              originalTotal: Number(r.originalTotal) > 0 ? String(r.originalTotal) : '',
              preCutoverPaid: Number(r.preCutoverPaid) > 0 ? String(r.preCutoverPaid) : '',
              remainingAmount: Number(r.remainingAmount) > 0 ? String(r.remainingAmount) : '',
              amount: Number(r.amount) > 0 ? String(r.amount) : '',
            }))
          );
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load opening suppliers:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dirty]);

  const summary = useMemo(
    () => summarizeSuppliersOpening(rows, supplierMap),
    [rows, supplierMap]
  );

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (kindFilter !== 'all' && row.recordKind !== kindFilter) return false;
        if (!q) return true;
        const hay = `${row.supplierName || ''} ${row.supplierId || ''} ${row.billNumber || ''} ${row.referenceNo || ''} ${row.notes || ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [rows, kindFilter, searchTerm]);

  const addRow = (recordKind) => {
    if (isLocked) return;
    const key = makeLocalId();
    const recId = `OBREC-suppliers-${key}`;
    const cutover = openingConfig?.cutoverDate || '';
    setRows((prev) => [
      ...prev,
      recordKind === 'supplier_advance'
        ? {
            id: recId,
            entityId: key,
            recordKind: 'supplier_advance',
            supplierId: '',
            supplierName: '',
            paidDate: cutover,
            referenceNo: '',
            amount: '',
            notes: '',
          }
        : {
            id: recId,
            entityId: key,
            recordKind: 'supplier_bill',
            supplierId: '',
            supplierName: '',
            payableGlCode: SUPPLIERS_RAW_AP_CODE,
            billNumber: '',
            billDate: cutover,
            dueDate: cutover,
            isTaxOfficial: false,
            originalTotal: '',
            preCutoverPaid: '',
            remainingAmount: '',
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
        if (patch.supplierId !== undefined) {
          const sup = supplierMap[patch.supplierId];
          next.supplierName = sup?.nameAr || sup?.name || sup?.nameEn || '';
          if (next.recordKind !== 'supplier_advance') {
            next.payableGlCode = resolveSupplierPayableGl(sup);
          }
        }
        if (
          next.recordKind !== 'supplier_advance' &&
          (patch.originalTotal !== undefined || patch.preCutoverPaid !== undefined)
        ) {
          const origNum = Number(next.originalTotal) || 0;
          if (origNum > 0) {
            const rem = computeClientRemaining(next.originalTotal, next.preCutoverPaid, '');
            next.remainingAmount = rem > 0 ? String(rem) : '';
          }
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
            tabId: 'suppliers',
            isDeleted: true,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      for (const r of rows) {
        const recId = r.id || `OBREC-suppliers-${makeLocalId()}`;
        const entityId = r.entityId || recId.replace('OBREC-suppliers-', '');
        const isAdv = r.recordKind === 'supplier_advance';
        const baseMeta = {
          tabId: 'suppliers',
          entityId,
          recordKind: isAdv ? 'supplier_advance' : 'supplier_bill',
          supplierId: String(r.supplierId || '').trim(),
          supplierName: String(r.supplierName || '').trim(),
          notes: String(r.notes || '').trim(),
          isDeleted: false,
          ...(savedIds.has(recId)
            ? {}
            : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
          updatedBy: actorId,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
        };

        if (isAdv) {
          batch.set(
            doc(db, OPENING_RECORDS_COLLECTION, recId),
            {
              ...baseMeta,
              paidDate: String(r.paidDate || '').slice(0, 10),
              referenceNo: String(r.referenceNo || '').trim(),
              amount: round2(Math.max(0, Number(r.amount) || 0)),
            },
            { merge: true }
          );
        } else {
          const orig = round2(Math.max(0, Number(r.originalTotal) || 0));
          const paid = round2(Math.max(0, Number(r.preCutoverPaid) || 0));
          const rem = computeClientRemaining(r.originalTotal, r.preCutoverPaid, r.remainingAmount);
          batch.set(
            doc(db, OPENING_RECORDS_COLLECTION, recId),
            {
              ...baseMeta,
              payableGlCode:
                r.payableGlCode === SUPPLIERS_SERVICE_AP_CODE
                  ? SUPPLIERS_SERVICE_AP_CODE
                  : SUPPLIERS_RAW_AP_CODE,
              billNumber: String(r.billNumber || '').trim(),
              billDate: String(r.billDate || '').slice(0, 10),
              dueDate: String(r.dueDate || r.billDate || '').slice(0, 10),
              isTaxOfficial: Boolean(r.isTaxOfficial),
              originalTotal: orig > 0 ? orig : rem,
              preCutoverPaid: paid,
              remainingAmount: rem,
            },
            { merge: true }
          );
        }
      }

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'suppliers'),
        {
          tabId: 'suppliers',
          status: 'in_progress',
          totalItems: summary.totalItems,
          completedItems: summary.completedItems,
          totalDebitEgp: summary.totalDebitEgp,
          totalCreditEgp: summary.totalCreditEgp,
          netSuspenseDeltaEgp: summary.netSuspenseDeltaEgp,
          lastActiveUserId: actorId,
          lastActiveUserName: actorName,
          lastSavedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await batch.commit();
      setRemovedIds([]);
      setDirty(false);
      showToast(isAr ? 'تم حفظ مسودة الموردين بنجاح' : 'Opening suppliers draft saved');
    } catch (err) {
      console.error('Failed to save opening suppliers draft:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Failed',
        message: err?.message || 'Could not save draft.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => exportSuppliersOpeningTemplate(rows, isAr);

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const imported = await parseSuppliersOpeningImport(file, suppliers);
      if (imported.length === 0) {
        showAlert({
          title: isAr ? 'لا توجد صفوف صالحة' : 'No Valid Rows',
          message: isAr ? 'لم يتم العثور على بيانات صالحة داخل الملف.' : 'No valid rows found in workbook.',
          variant: 'warning',
        });
        return;
      }
      const nextRows = imported.map((item) => {
        const key = makeLocalId();
        return {
          id: `OBREC-suppliers-${key}`,
          entityId: key,
          ...item,
          originalTotal: item.originalTotal ? String(item.originalTotal) : '',
          preCutoverPaid: item.preCutoverPaid ? String(item.preCutoverPaid) : '',
          remainingAmount: item.remainingAmount ? String(item.remainingAmount) : '',
          amount: item.amount ? String(item.amount) : '',
        };
      });
      setRows((prev) => [...prev, ...nextRows]);
      setDirty(true);
      showToast(
        isAr
          ? `تم استيراد ${nextRows.length} سجل — اضغط حفظ المسودة للتثبيت`
          : `Imported ${nextRows.length} rows — click Save Draft to persist`
      );
    } catch (err) {
      showAlert({
        title: isAr ? 'خطأ في الاستيراد' : 'Import Failed',
        message: err?.message || 'Failed to read Excel file.',
        variant: 'error',
      });
    }
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل الموردين...' : 'Loading suppliers...'} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
            <Truck className="w-4 h-4 text-brand-600" />
            <span>{isAr ? 'فواتير مفتوحة:' : 'Open Bills:'}</span>
            <span className="font-mono font-black text-slate-900 tabular-nums">{summary.billCount}</span>
          </span>
          <span className="text-slate-300">|</span>
          <span className="font-semibold text-slate-600">
            {SUPPLIERS_RAW_AP_CODE} (CR){' '}
            <span className="font-mono font-black text-rose-700 tabular-nums">
              {summary.totalRawAp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
          <span className="text-slate-300">|</span>
          <span className="font-semibold text-slate-600">
            {SUPPLIERS_SERVICE_AP_CODE} (CR){' '}
            <span className="font-mono font-black text-rose-700 tabular-nums">
              {summary.totalServiceAp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
          <span className="text-slate-300">|</span>
          <span className="font-semibold text-slate-600">
            {SUPPLIER_ADVANCES_CODE} (DR){' '}
            <span className="font-mono font-black text-emerald-700 tabular-nums">
              {summary.totalSupplierAdvances.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'بحث بالمورد أو رقم الفاتورة...' : 'Search supplier or bill #...'}
              className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
            {[
              { id: 'all', labelAr: 'الكل', labelEn: 'All' },
              { id: 'supplier_bill', labelAr: 'فواتير موردين', labelEn: 'Bills' },
              { id: 'supplier_advance', labelAr: 'دفعات مقدمة', labelEn: 'Advances' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKindFilter(opt.id)}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  kindFilter === opt.id ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr ? opt.labelAr : opt.labelEn}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isLocked && (
            <>
              <button
                type="button"
                onClick={() => addRow('supplier_bill')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-300 bg-brand-50 hover:bg-brand-100 text-brand-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'فاتورة مورد' : 'Open Bill'}</span>
              </button>
              <button
                type="button"
                onClick={() => addRow('supplier_advance')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'دفعة مقدمة' : 'Advance'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Excel Template'}</span>
          </button>

          {!isLocked && (
            <>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImport} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد' : 'Import'}</span>
              </button>

              <button
                type="button"
                disabled={saving || !dirty}
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ المسودة' : 'Save Draft')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Data Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
            <tr>
              <th className="py-2 px-2.5 text-start">{isAr ? 'النوع' : 'Type'}</th>
              <th className="py-2 px-2.5 text-start min-w-[180px]">{isAr ? 'المورد' : 'Supplier'}</th>
              <th className="py-2 px-2.5 text-start">{isAr ? 'حساب GL' : 'GL'}</th>
              <th className="py-2 px-2.5 text-start">{isAr ? 'رقم الفاتورة / المرجع' : 'Bill / Ref'}</th>
              <th className="py-2 px-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
              <th className="py-2 px-2.5 text-start">{isAr ? 'الاستحقاق' : 'Due Date'}</th>
              <th className="py-2 px-2.5 text-end">{isAr ? 'الإجمالي' : 'Orig. Total'}</th>
              <th className="py-2 px-2.5 text-end">{isAr ? 'مدفوع سابقاً' : 'Paid Before'}</th>
              <th className="py-2 px-2.5 text-end">{isAr ? 'المتبقي / المبلغ' : 'Open / Amount'}</th>
              <th className="py-2 px-2.5 text-start min-w-[130px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
              <th className="py-2 px-2 text-center w-16">{isAr ? 'إجراء' : 'Act'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-8 text-center text-slate-400 text-xs">
                  {isAr
                    ? 'لا توجد فواتير موردين مفتوحة أو دفعات مقدمة مسجلة بعد.'
                    : 'No open supplier bills or advances added yet.'}
                </td>
              </tr>
            ) : (
              filteredRows.map(({ row, idx }) => {
                const isAdv = row.recordKind === 'supplier_advance';
                return (
                  <tr key={row.id || idx} className="hover:bg-slate-50/70">
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isAdv
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {isAdv ? (isAr ? 'دفعة مقدمة' : 'Advance') : (isAr ? 'فاتورة' : 'Bill')}
                      </span>
                    </td>
                    <td className="py-2 px-2.5">
                      <select
                        disabled={isLocked}
                        value={row.supplierId || ''}
                        onChange={(e) => updateRow(idx, { supplierId: e.target.value })}
                        className="w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white disabled:bg-slate-50"
                      >
                        <option value="">{isAr ? '— اختر المورد —' : '— Select Supplier —'}</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.code ? `${s.code} - ` : ''}{s.nameAr || s.name || s.nameEn || s.id}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2.5">
                      {isAdv ? (
                        <span className="font-mono text-[11px] font-bold text-emerald-700">
                          {SUPPLIER_ADVANCES_CODE}
                        </span>
                      ) : (
                        <select
                          disabled={isLocked}
                          value={row.payableGlCode || SUPPLIERS_RAW_AP_CODE}
                          onChange={(e) => updateRow(idx, { payableGlCode: e.target.value })}
                          className="px-1.5 py-1 rounded border border-slate-300 text-[11px] font-mono bg-white"
                        >
                          <option value={SUPPLIERS_RAW_AP_CODE}>2020101</option>
                          <option value={SUPPLIERS_SERVICE_AP_CODE}>2020102</option>
                        </select>
                      )}
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={isAdv ? row.referenceNo || '' : row.billNumber || ''}
                        onChange={(e) =>
                          updateRow(
                            idx,
                            isAdv ? { referenceNo: e.target.value } : { billNumber: e.target.value }
                          )
                        }
                        placeholder={isAdv ? 'REF-01' : 'BILL-01'}
                        className="w-24 px-2 py-1 rounded border border-slate-300 text-xs font-mono"
                      />
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="date"
                        disabled={isLocked}
                        value={isAdv ? row.paidDate || '' : row.billDate || ''}
                        onChange={(e) =>
                          updateRow(
                            idx,
                            isAdv ? { paidDate: e.target.value } : { billDate: e.target.value }
                          )
                        }
                        className="px-1.5 py-1 rounded border border-slate-300 text-[11px] font-mono"
                      />
                    </td>
                    <td className="py-2 px-2.5">
                      {isAdv ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <input
                          type="date"
                          disabled={isLocked}
                          value={row.dueDate || ''}
                          onChange={(e) => updateRow(idx, { dueDate: e.target.value })}
                          className="px-1.5 py-1 rounded border border-slate-300 text-[11px] font-mono"
                        />
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-end">
                      {isAdv ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          disabled={isLocked}
                          value={row.originalTotal ?? ''}
                          onChange={(e) => updateRow(idx, { originalTotal: e.target.value })}
                          placeholder="0"
                          className="w-24 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-end tabular-nums"
                        />
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-end">
                      {isAdv ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          disabled={isLocked}
                          value={row.preCutoverPaid ?? ''}
                          onChange={(e) => updateRow(idx, { preCutoverPaid: e.target.value })}
                          placeholder="0"
                          className="w-24 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-end tabular-nums"
                        />
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-end">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={isLocked || (!isAdv && Number(row.originalTotal) > 0)}
                        value={isAdv ? row.amount ?? '' : row.remainingAmount ?? ''}
                        onChange={(e) =>
                          updateRow(
                            idx,
                            isAdv ? { amount: e.target.value } : { remainingAmount: e.target.value }
                          )
                        }
                        placeholder="0"
                        className="w-28 px-2 py-1 rounded border border-slate-300 text-xs font-mono font-bold text-end tabular-nums disabled:bg-slate-50"
                      />
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={row.notes || ''}
                        onChange={(e) => updateRow(idx, { notes: e.target.value })}
                        placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
                        className="w-full px-2 py-1 rounded border border-slate-300 text-xs"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <div className="flex items-center justify-center gap-1">
                        {savedIds.has(row.id) && (
                          <RowCommentButton
                            collectionName={OPENING_RECORDS_COLLECTION}
                            recordId={row.id}
                            recordTitle={row.supplierName || row.billNumber || row.id}
                            currentUser={currentUser}
                          />
                        )}
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removeRow(idx)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                            title={isAr ? 'حذف' : 'Remove'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

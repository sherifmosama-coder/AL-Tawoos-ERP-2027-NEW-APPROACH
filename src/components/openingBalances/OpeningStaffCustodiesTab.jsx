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
import { Plus, Trash2, Download, Upload, Save, Search, Wallet } from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import HairlineEmptyState from '../HairlineEmptyState';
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
  STAFF_CUSTODIES_CODE,
  STAFF_LOANS_CODE,
  summarizeStaffOpening,
  isOpeningDataRecord,
  round2,
} from '../../utils/openingBalancesPartnersHelpers';
import {
  exportStaffOpeningTemplate,
  parseStaffOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLocalId() {
  return `stf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — Staff Custodies & Loans (`ob_staff_custodies`).
 * Open employee custodies (`1020401`) & personal staff loans (`1020402`).
 */
export default function OpeningStaffCustodiesTab({ tab, openingConfig, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [workers, setWorkers] = useState([]);
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [kindFilter, setKindFilter] = useState('all'); // 'all' | 'staff_custody' | 'staff_loan'
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    getDocs(collection(db, 'workers'))
      .then((snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((w) => !w.isDeleted)
          .sort((a, b) =>
            String(a.nameAr || a.name || a.id).localeCompare(String(b.nameAr || b.name || b.id))
          );
        setWorkers(list);
      })
      .catch(() => {});

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'staff_custodies')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord)
          .sort((a, b) =>
            String(a.workerName || '').localeCompare(String(b.workerName || ''))
          );
        setSavedIds(new Set(loaded.map((r) => r.id)));
        if (!dirty) {
          setRows(
            loaded.map((r) => ({
              ...r,
              amount: Number(r.amount) > 0 ? String(r.amount) : '',
            }))
          );
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load opening staff custodies:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dirty]);

  const summary = useMemo(() => summarizeStaffOpening(rows), [rows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (kindFilter !== 'all' && row.recordKind !== kindFilter) return false;
        if (!q) return true;
        const hay = `${row.workerName || ''} ${row.workerId || ''} ${row.referenceNo || ''} ${row.notes || ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [rows, kindFilter, searchTerm]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_staff_custodies',
    loading,
    hasRecord: (id) => rows.some((r) => r.id === id),
    onRevealRecord: (id) => {
      if (!filteredRows.some(({ row }) => row.id === id)) {
        setSearchTerm('');
        setKindFilter('all');
      }
    },
    onNotFound: (id) => {
      showToast(
        isAr ? `السجل (${id}) غير موجود في العهد والسلف الافتتاحية` : `Record (${id}) was not found in Staff Custodies`,
        'warning'
      );
    },
  });

  const addRow = (recordKind) => {
    if (isLocked) return;
    const key = makeLocalId();
    const recId = `OBREC-staff_custodies-${key}`;
    setRows((prev) => [
      ...prev,
      {
        id: recId,
        entityId: key,
        recordKind,
        workerId: '',
        workerName: '',
        issuedDate: openingConfig?.cutoverDate || '',
        referenceNo: '',
        amount: '',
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
        if (patch.workerId !== undefined) {
          const w = workers.find((x) => x.id === patch.workerId);
          next.workerName = w?.nameAr || w?.name || w?.nameEn || '';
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
            tabId: 'staff_custodies',
            isDeleted: true,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      for (const r of rows) {
        const recId = r.id || `OBREC-staff_custodies-${makeLocalId()}`;
        const entityId = r.entityId || recId.replace('OBREC-staff_custodies-', '');
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            tabId: 'staff_custodies',
            entityId,
            recordKind: r.recordKind === 'staff_loan' ? 'staff_loan' : 'staff_custody',
            workerId: String(r.workerId || '').trim(),
            workerName: String(r.workerName || '').trim(),
            issuedDate: String(r.issuedDate || '').slice(0, 10),
            referenceNo: String(r.referenceNo || '').trim(),
            amount: round2(Math.max(0, Number(r.amount) || 0)),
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
        doc(db, OPENING_SESSIONS_COLLECTION, 'staff_custodies'),
        {
          tabId: 'staff_custodies',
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
      showToast(isAr ? 'تم حفظ مسودة العهد والسلف بنجاح' : 'Opening staff custodies draft saved');
    } catch (err) {
      console.error('Failed to save opening staff draft:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Failed',
        message: err?.message || 'Could not save draft.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => exportStaffOpeningTemplate(rows, isAr);

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const imported = await parseStaffOpeningImport(file, workers);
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
          id: `OBREC-staff_custodies-${key}`,
          entityId: key,
          ...item,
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
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span
            className="inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-help"
            title={isAr ? 'إجمالي عدد العهد والسلف المسجلة' : 'Total number of custody and loan entries'}
          >
            <Wallet className="w-4 h-4 text-brand-600" />
            <span>{isAr ? 'السجلات:' : 'Entries:'}</span>
            <span className="font-mono font-black text-slate-900 tabular-nums">{summary.totalItems}</span>
          </span>
          <span className="text-slate-300">|</span>
          <span
            className="font-semibold text-slate-600 cursor-help"
            title={isAr ? `إجمالي العهد المفتوحة للموظفين — GL ${STAFF_CUSTODIES_CODE}` : `Total open employee custodies — GL ${STAFF_CUSTODIES_CODE}`}
          >
            GL {STAFF_CUSTODIES_CODE} ({isAr ? 'عهد' : 'Custodies'}){' '}
            <span className="font-mono font-black text-brand-700 tabular-nums">
              {summary.totalCustodies.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
          <span className="text-slate-300">|</span>
          <span
            className="font-semibold text-slate-600 cursor-help"
            title={isAr ? `إجمالي السلف الشخصية للموظفين — GL ${STAFF_LOANS_CODE}` : `Total personal staff loans — GL ${STAFF_LOANS_CODE}`}
          >
            GL {STAFF_LOANS_CODE} ({isAr ? 'سلف' : 'Loans'}){' '}
            <span className="font-mono font-black text-violet-700 tabular-nums">
              {summary.totalLoans.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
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
              placeholder={isAr ? 'بحث بالموظف/المرجع...' : 'Search employee/ref...'}
              title={
                isAr
                  ? 'بحث باسم الموظف أو الكود أو رقم المرجع أو الملاحظات'
                  : 'Search by employee name, code, reference, or notes'
              }
              className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
            {[
              { id: 'all', labelAr: 'الكل', labelEn: 'All' },
              { id: 'staff_custody', labelAr: 'عهد', labelEn: 'Custodies' },
              { id: 'staff_loan', labelAr: 'سلف', labelEn: 'Loans' },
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
                onClick={() => addRow('staff_custody')}
                title={isAr ? `إضافة عهدة موظف مفتوحة — GL ${STAFF_CUSTODIES_CODE}` : `Add an open employee custody — GL ${STAFF_CUSTODIES_CODE}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-300 bg-brand-50 hover:bg-brand-100 text-brand-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'عهدة' : 'Custody'}</span>
              </button>
              <button
                type="button"
                onClick={() => addRow('staff_loan')}
                title={isAr ? `إضافة سلفة شخصية لموظف — GL ${STAFF_LOANS_CODE}` : `Add a personal staff loan — GL ${STAFF_LOANS_CODE}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-violet-300 bg-violet-50 hover:bg-violet-100 text-violet-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'سلفة' : 'Loan'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExport}
            title={isAr ? 'تصدير قالب Excel لبيانات العهد والسلف الافتتاحية' : 'Export Excel template for opening staff custodies & loans'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Template'}</span>
          </button>

          {!isLocked && (
            <>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImport} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={isAr ? 'استيراد بيانات العهد والسلف من ملف Excel (.xlsx)' : 'Import opening staff custodies & loans from Excel (.xlsx)'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد' : 'Import'}</span>
              </button>

              <button
                type="button"
                disabled={saving || !dirty}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ جميع التعديلات كمسودة' : 'Save all changes as draft'}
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
              <th
                className="py-2 px-2.5 text-start min-w-[200px]"
                title={isAr ? 'اسم الموظف وكوده ورقم مرجع العهدة أو السلفة' : 'Employee name, code, and custody/loan reference'}
              >
                {isAr ? 'الموظف' : 'Employee'}
              </th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? `عهدة (${STAFF_CUSTODIES_CODE}) أو سلفة (${STAFF_LOANS_CODE})` : `Custody (${STAFF_CUSTODIES_CODE}) or Loan (${STAFF_LOANS_CODE})`}
              >
                {isAr ? 'النوع' : 'Type'}
              </th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? 'تاريخ صرف العهدة أو السلفة' : 'Date custody or loan was issued'}
              >
                {isAr ? 'تاريخ الصرف' : 'Issue Date'}
              </th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? 'رقم مرجع سند العهدة أو السلفة' : 'Custody or loan voucher reference number'}
              >
                {isAr ? 'المرجع' : 'Reference'}
              </th>
              <th
                className="py-2 px-2.5 text-end"
                title={isAr ? 'المبلغ بالجنيه المصري (EGP)' : 'Amount in Egyptian Pounds (EGP)'}
              >
                {isAr ? 'المبلغ' : 'Amount'}
              </th>
              <th className="py-2 px-2.5 text-start min-w-[160px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
              <th className="py-2 px-2 text-center w-16">{isAr ? 'إجراء' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-4">
                  <HairlineEmptyState
                    compact
                    isAr={isAr}
                    title={isAr ? 'لا توجد سجلات' : 'No entries yet'}
                    subtitle={
                      isAr
                        ? 'أضف عهدة أو سلفة مفتوحة أو استورد من Excel'
                        : 'Add an open employee custody, loan, or import from Excel'
                    }
                    actionLabel={!isLocked ? (isAr ? '+ عهدة موظف' : '+ Staff Custody') : ''}
                    onAction={!isLocked ? () => addRow('staff_custody') : null}
                    secondaryLabel={!isLocked ? (isAr ? '+ سلفة موظف' : '+ Staff Loan') : ''}
                    onSecondary={!isLocked ? () => addRow('staff_loan') : null}
                  />
                </td>
              </tr>
            ) : (
              filteredRows.map(({ row, idx }) => {
                const isLoan = row.recordKind === 'staff_loan';
                const selectedWorker = workers.find((x) => x.id === row.workerId);
                const workerDisplayName =
                  row.workerName ||
                  selectedWorker?.nameAr ||
                  selectedWorker?.name ||
                  selectedWorker?.nameEn ||
                  '';
                const workerCode = selectedWorker?.code || row.workerCode || row.workerId || '';
                const refCode = row.referenceNo || '';
                return (
                  <tr
                    key={row.id || idx}
                    id={row.id ? `row-${row.id}` : undefined}
                    data-comment-doc={row.id || undefined}
                    data-highlight-id={row.id || undefined}
                    data-comment-tab={tab?.routeTabId || 'ob_staff_custodies'}
                    data-comment-module="opening_balances"
                    className={`scroll-mt-44 transition-colors ${
                      highlightedRecordId === row.id
                        ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                        : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="py-2 px-2.5 min-w-[200px]">
                      {isLocked ? (
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {workerDisplayName || '—'}
                        </div>
                      ) : (
                        <select
                          value={row.workerId || ''}
                          onChange={(e) => updateRow(idx, { workerId: e.target.value })}
                          className={`w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white ${
                            row.workerId ? 'font-bold text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          <option value="">{isAr ? 'اختر الموظف' : 'Select Employee'}</option>
                          {workers.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.code ? `${w.code} - ` : ''}{w.nameAr || w.name || w.nameEn || w.id}
                            </option>
                          ))}
                        </select>
                      )}
                      {(workerCode || refCode) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1">
                          {workerCode && (
                            <CopyableCode code={workerCode} prefix={isAr ? 'كود:' : 'ID:'} />
                          )}
                          {refCode && (
                            <CopyableCode code={refCode} prefix={isAr ? 'مرجع:' : 'Ref:'} />
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span
                        title={
                          isLoan
                            ? isAr ? `سلفة شخصية — GL ${STAFF_LOANS_CODE}` : `Personal loan — GL ${STAFF_LOANS_CODE}`
                            : isAr ? `عهدة مفتوحة — GL ${STAFF_CUSTODIES_CODE}` : `Open custody — GL ${STAFF_CUSTODIES_CODE}`
                        }
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isLoan
                            ? 'bg-violet-50 text-violet-800 border-violet-200'
                            : 'bg-brand-50 text-brand-800 border-brand-200'
                        }`}
                      >
                        {isLoan ? (isAr ? 'سلفة' : 'Loan') : (isAr ? 'عهدة' : 'Custody')}
                      </span>
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="date"
                        disabled={isLocked}
                        value={row.issuedDate || ''}
                        onChange={(e) => updateRow(idx, { issuedDate: e.target.value })}
                        className="px-1.5 py-1 rounded border border-slate-300 text-[11px] font-mono"
                      />
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={row.referenceNo || ''}
                        onChange={(e) => updateRow(idx, { referenceNo: e.target.value })}
                        placeholder="REF-01"
                        className="w-28 px-2 py-1 rounded border border-slate-300 text-xs font-mono"
                      />
                    </td>
                    <td className="py-2 px-2.5 text-end">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={isLocked}
                        value={row.amount ?? ''}
                        onChange={(e) => updateRow(idx, { amount: e.target.value })}
                        placeholder="0"
                        className="w-28 px-2 py-1 rounded border border-slate-300 text-xs font-mono font-bold text-end tabular-nums"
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
                        {row.id && (
                          <>
                            <RowCommentButton
                              docId={row.id}
                              docNumber={row.workerName || row.referenceNo || row.id}
                              tab={tab?.routeTabId || 'ob_staff_custodies'}
                              module="opening_balances"
                            />
                            <OpenRecordInNewTabButton
                              tab={tab?.routeTabId || 'ob_staff_custodies'}
                              module="opening_balances"
                              recordId={row.id}
                              isAr={isAr}
                            />
                          </>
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

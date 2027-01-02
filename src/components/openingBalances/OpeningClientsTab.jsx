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
import { Plus, Trash2, Download, Upload, Save, Search, Users } from 'lucide-react';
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
  CLIENTS_AR_CODE,
  CLIENT_ADVANCES_CODE,
  computeClientRemaining,
  summarizeClientsOpening,
  isOpeningDataRecord,
  round2,
} from '../../utils/openingBalancesPartnersHelpers';
import {
  exportClientsOpeningTemplate,
  parseClientsOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLocalId() {
  return `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — Clients & Unpaid Pre-ERP Invoices (`ob_clients`).
 * Supports individual unpaid invoices/DNs (`1020301`) preserving aging dates
 * and customer advances (`2020205`).
 */
export default function OpeningClientsTab({ tab, openingConfig, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [clients, setClients] = useState([]);
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [kindFilter, setKindFilter] = useState('all'); // 'all' | 'client_invoice' | 'client_advance'
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    getDocs(collection(db, 'clients'))
      .then((snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((c) => !c.isDeleted)
          .sort((a, b) =>
            String(a.nameAr || a.name || a.id).localeCompare(String(b.nameAr || b.name || b.id))
          );
        setClients(list);
      })
      .catch(() => {});

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'clients')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord)
          .sort((a, b) =>
            String(a.dueDate || a.receivedDate || '').localeCompare(
              String(b.dueDate || b.receivedDate || '')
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
        console.warn('Could not load opening clients:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dirty]);

  const summary = useMemo(() => summarizeClientsOpening(rows), [rows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (kindFilter !== 'all' && row.recordKind !== kindFilter) return false;
        if (!q) return true;
        const hay = `${row.clientName || ''} ${row.clientId || ''} ${row.serialNo || ''} ${row.referenceNo || ''} ${row.notes || ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [rows, kindFilter, searchTerm]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_clients',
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
        isAr ? `السجل (${id}) غير موجود في أرصدة العملاء الافتتاحية` : `Record (${id}) was not found in Opening Clients`,
        'warning'
      );
    },
  });

  const addRow = (recordKind) => {
    if (isLocked) return;
    const key = makeLocalId();
    const recId = `OBREC-clients-${key}`;
    const cutover = openingConfig?.cutoverDate || '';
    setRows((prev) => [
      ...prev,
      recordKind === 'client_advance'
        ? {
            id: recId,
            entityId: key,
            recordKind: 'client_advance',
            clientId: '',
            clientName: '',
            receivedDate: cutover,
            referenceNo: '',
            amount: '',
            notes: '',
          }
        : {
            id: recId,
            entityId: key,
            recordKind: 'client_invoice',
            clientId: '',
            clientName: '',
            branchName: '',
            docType: 'Tawoos',
            serialNo: '',
            invoiceDate: cutover,
            dueDate: cutover,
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
        if (patch.clientId !== undefined) {
          const cli = clients.find((c) => c.id === patch.clientId);
          next.clientName = cli?.tradeNameAr || cli?.nameAr || cli?.name || '';
        }
        if (
          next.recordKind !== 'client_advance' &&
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
            tabId: 'clients',
            isDeleted: true,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      for (const r of rows) {
        const recId = r.id || `OBREC-clients-${makeLocalId()}`;
        const entityId = r.entityId || recId.replace('OBREC-clients-', '');
        const isAdv = r.recordKind === 'client_advance';
        const baseMeta = {
          tabId: 'clients',
          entityId,
          recordKind: isAdv ? 'client_advance' : 'client_invoice',
          clientId: String(r.clientId || '').trim(),
          clientName: String(r.clientName || '').trim(),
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
              receivedDate: String(r.receivedDate || '').slice(0, 10),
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
              branchName: String(r.branchName || '').trim(),
              docType: ['Tawoos', 'DeliveryNote', 'PL'].includes(r.docType) ? r.docType : 'Tawoos',
              serialNo: String(r.serialNo || '').trim(),
              invoiceDate: String(r.invoiceDate || '').slice(0, 10),
              dueDate: String(r.dueDate || r.invoiceDate || '').slice(0, 10),
              originalTotal: orig > 0 ? orig : rem,
              preCutoverPaid: paid,
              remainingAmount: rem,
            },
            { merge: true }
          );
        }
      }

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'clients'),
        {
          tabId: 'clients',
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
      showToast(isAr ? 'تم حفظ مسودة العملاء بنجاح' : 'Opening clients draft saved');
    } catch (err) {
      console.error('Failed to save opening clients draft:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Failed',
        message: err?.message || 'Could not save draft.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => exportClientsOpeningTemplate(rows, isAr);

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const imported = await parseClientsOpeningImport(file, clients);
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
          id: `OBREC-clients-${key}`,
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
            title={isAr ? 'عدد الفواتير المفتوحة المسجلة للعملاء' : 'Count of open pre-ERP client invoices'}
          >
            <Users className="w-4 h-4 text-brand-600" />
            <span>{isAr ? 'فواتير مفتوحة:' : 'Invoices:'}</span>
            <span className="font-mono font-black text-slate-900 tabular-nums">{summary.invoiceCount}</span>
          </span>
          <span className="text-slate-300">|</span>
          <span
            className="font-semibold text-slate-600 cursor-help"
            title={isAr ? `إجمالي ذمم العملاء المدينة (GL ${CLIENTS_AR_CODE})` : `Total client receivables AR debit (GL ${CLIENTS_AR_CODE})`}
          >
            GL {CLIENTS_AR_CODE} (DR){' '}
            <span className="font-mono font-black text-emerald-700 tabular-nums">
              {summary.totalReceivableAr.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
          <span className="text-slate-300">|</span>
          <span
            className="font-semibold text-slate-600 cursor-help"
            title={isAr ? `إجمالي دفعات العملاء المقدمة الدائنة (GL ${CLIENT_ADVANCES_CODE})` : `Total customer advances credit (GL ${CLIENT_ADVANCES_CODE})`}
          >
            GL {CLIENT_ADVANCES_CODE} (CR){' '}
            <span className="font-mono font-black text-amber-700 tabular-nums">
              {summary.totalCustomerAdvances.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
        </div>

        <span
          className="text-[11px] font-semibold text-slate-500 cursor-help"
          title={
            isAr
              ? 'يُحفظ تاريخ الاستحقاق الأصلي لتقارير أعمار الديون ومتابعة المستحقات'
              : 'Original due dates are preserved for #dues_tracking aging reports'
          }
        >
          {isAr ? 'حفظ الأعمار' : 'Aging kept'}
        </span>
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
              placeholder={isAr ? 'بحث بالعميل/الرقم...' : 'Search client/serial...'}
              title={
                isAr
                  ? 'بحث باسم العميل أو الكود أو رقم الفاتورة أو المرجع أو الملاحظات'
                  : 'Search by client name, code, serial, reference, or notes'
              }
              className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
            {[
              { id: 'all', labelAr: 'الكل', labelEn: 'All' },
              { id: 'client_invoice', labelAr: 'فواتير', labelEn: 'Invoices' },
              { id: 'client_advance', labelAr: 'دفعات مقدمة', labelEn: 'Advances' },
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
                onClick={() => addRow('client_invoice')}
                title={isAr ? 'إضافة فاتورة عميل مفتوحة قبل بدء النظام' : 'Add an open pre-ERP client invoice'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-300 bg-brand-50 hover:bg-brand-100 text-brand-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'فاتورة' : 'Invoice'}</span>
              </button>
              <button
                type="button"
                onClick={() => addRow('client_advance')}
                title={isAr ? 'إضافة دفعة مقدمة من عميل' : 'Add a customer advance payment'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'دفعة مقدمة' : 'Advance'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExport}
            title={isAr ? 'تصدير قالب Excel لبيانات العملاء الافتتاحية' : 'Export Excel template for opening clients'}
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
                title={isAr ? 'استيراد بيانات العملاء من ملف Excel (.xlsx)' : 'Import opening clients from Excel (.xlsx)'}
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
                title={isAr ? 'اسم العميل وكوده ورقم المستند أو المرجع' : 'Client name, partner code, and document/reference code'}
              >
                {isAr ? 'العميل' : 'Client'}
              </th>
              <th className="py-2 px-2.5 text-start">{isAr ? 'النوع' : 'Type'}</th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? 'نوع المستند ورقم الفاتورة أو مرجع الدفعة المقدمة' : 'Document type and serial number or advance reference'}
              >
                {isAr ? 'المستند' : 'Doc / Ref'}
              </th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? 'تاريخ إصدار الفاتورة أو استلام الدفعة المقدمة' : 'Invoice issue date or advance received date'}
              >
                {isAr ? 'الإصدار' : 'Issue Date'}
              </th>
              <th
                className="py-2 px-2.5 text-start"
                title={isAr ? 'تاريخ الاستحقاق الأصلي لتقرير أعمار الديون' : 'Original due date preserved for aging reports'}
              >
                {isAr ? 'الاستحقاق' : 'Due Date'}
              </th>
              <th
                className="py-2 px-2.5 text-end"
                title={isAr ? 'إجمالي الفاتورة الأصلي' : 'Original invoice total'}
              >
                {isAr ? 'الإجمالي' : 'Total'}
              </th>
              <th
                className="py-2 px-2.5 text-end"
                title={isAr ? 'المبلغ المسدد قبل تاريخ القطع' : 'Amount paid before cutover date'}
              >
                {isAr ? 'المسدد' : 'Paid'}
              </th>
              <th
                className="py-2 px-2.5 text-end"
                title={isAr ? 'المبلغ المتبقي المفتوح أو قيمة الدفعة المقدمة' : 'Remaining open amount or advance amount'}
              >
                {isAr ? 'المتبقي' : 'Open'}
              </th>
              <th className="py-2 px-2.5 text-start min-w-[140px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
              <th className="py-2 px-2 text-center w-16">{isAr ? 'إجراء' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-4">
                  <HairlineEmptyState
                    compact
                    isAr={isAr}
                    title={isAr ? 'لا توجد سجلات' : 'No entries yet'}
                    subtitle={
                      isAr
                        ? 'أضف فاتورة عميل مفتوحة أو دفعة مقدمة أو استورد من Excel'
                        : 'Add an open client invoice, customer advance, or import from Excel'
                    }
                    actionLabel={!isLocked ? (isAr ? '+ فاتورة عميل' : '+ Client Invoice') : ''}
                    onAction={!isLocked ? () => addRow('client_invoice') : null}
                    secondaryLabel={!isLocked ? (isAr ? '+ دفعة مقدمة' : '+ Advance') : ''}
                    onSecondary={!isLocked ? () => addRow('client_advance') : null}
                  />
                </td>
              </tr>
            ) : (
              filteredRows.map(({ row, idx }) => {
                const isAdv = row.recordKind === 'client_advance';
                const selectedClient = clients.find((c) => c.id === row.clientId);
                const clientDisplayName =
                  row.clientName ||
                  selectedClient?.tradeNameAr ||
                  selectedClient?.nameAr ||
                  selectedClient?.name ||
                  '';
                const clientCode = selectedClient?.code || row.clientCode || row.clientId || '';
                const docCode = isAdv ? row.referenceNo : row.serialNo;
                const docPrefix = row.docType === 'DeliveryNote' ? 'DN' : row.docType === 'PL' ? 'PL' : 'INV';
                return (
                  <tr
                    key={row.id || idx}
                    id={row.id ? `row-${row.id}` : undefined}
                    data-comment-doc={row.id || undefined}
                    data-highlight-id={row.id || undefined}
                    data-comment-tab={tab?.routeTabId || 'ob_clients'}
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
                          {clientDisplayName || '—'}
                        </div>
                      ) : (
                        <select
                          value={row.clientId || ''}
                          onChange={(e) => updateRow(idx, { clientId: e.target.value })}
                          className={`w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white ${
                            row.clientId ? 'font-bold text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          <option value="">{isAr ? 'اختر العميل' : 'Select Client'}</option>
                          {clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.code ? `${c.code} - ` : ''}{c.tradeNameAr || c.nameAr || c.name || c.id}
                            </option>
                          ))}
                        </select>
                      )}
                      {(clientCode || docCode) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1">
                          {clientCode && (
                            <CopyableCode code={clientCode} prefix={isAr ? 'كود:' : 'ID:'} />
                          )}
                          {docCode && (
                            <CopyableCode
                              code={docCode}
                              prefix={isAdv ? (isAr ? 'مرجع:' : 'Ref:') : `${docPrefix}:`}
                            />
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span
                        title={
                          isAdv
                            ? isAr ? `دفعة عميل مقدمة — GL ${CLIENT_ADVANCES_CODE}` : `Customer advance — GL ${CLIENT_ADVANCES_CODE}`
                            : isAr ? `فاتورة عميل مفتوحة — GL ${CLIENTS_AR_CODE}` : `Open client invoice — GL ${CLIENTS_AR_CODE}`
                        }
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isAdv
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-brand-50 text-brand-800 border-brand-200'
                        }`}
                      >
                        {isAdv
                          ? isAr ? 'دفعة مقدمة' : 'Advance'
                          : isAr ? 'فاتورة' : 'Invoice'}
                      </span>
                    </td>
                    <td className="py-2 px-2.5">
                      {isAdv ? (
                        <input
                          type="text"
                          disabled={isLocked}
                          value={row.referenceNo || ''}
                          onChange={(e) => updateRow(idx, { referenceNo: e.target.value })}
                          placeholder={isAr ? 'مرجع السند' : 'Ref #'}
                          className="w-28 px-2 py-1 rounded border border-slate-300 text-xs font-mono"
                        />
                      ) : (
                        <div className="flex items-center gap-1">
                          <select
                            disabled={isLocked}
                            value={row.docType || 'Tawoos'}
                            onChange={(e) => updateRow(idx, { docType: e.target.value })}
                            className="px-1.5 py-1 rounded border border-slate-300 text-[11px] bg-white"
                          >
                            <option value="Tawoos">INV</option>
                            <option value="DeliveryNote">DN</option>
                            <option value="PL">PL</option>
                          </select>
                          <input
                            type="text"
                            disabled={isLocked}
                            value={row.serialNo || ''}
                            onChange={(e) => updateRow(idx, { serialNo: e.target.value })}
                            placeholder="00123"
                            className="w-24 px-2 py-1 rounded border border-slate-300 text-xs font-mono"
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5">
                      <input
                        type="date"
                        disabled={isLocked}
                        value={isAdv ? row.receivedDate || '' : row.invoiceDate || ''}
                        onChange={(e) =>
                          updateRow(
                            idx,
                            isAdv ? { receivedDate: e.target.value } : { invoiceDate: e.target.value }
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
                        {row.id && (
                          <>
                            <RowCommentButton
                              docId={row.id}
                              docNumber={row.clientName || row.serialNo || row.id}
                              tab={tab?.routeTabId || 'ob_clients'}
                              module="opening_balances"
                            />
                            <OpenRecordInNewTabButton
                              tab={tab?.routeTabId || 'ob_clients'}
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

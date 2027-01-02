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
import SearchableSelect from '../SearchableSelect';
import { RowCommentButton } from '../comments';
import OpenRecordInNewTabButton from './OpenRecordInNewTabButton';
import { useOpeningDeepLinkTarget } from '../../hooks/useOpeningDeepLinkTarget';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import { summarizeChequesRecords, round2 } from '../../utils/openingBalancesTreasuryHelpers';
import {
  exportChequesOpeningTemplate,
  parseChequesOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLocalId() {
  return `chq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function getPartyDisplayName(p, isAr = true) {
  if (!p) return '';
  if (isAr) {
    return p.tradeNameAr || p.nameAr || p.name || p.tradeNameEn || p.nameEn || p.id || '';
  }
  return p.tradeNameEn || p.nameEn || p.name || p.tradeNameAr || p.nameAr || p.id || '';
}

/**
 * Opening Balances — Post-Dated Cheques in Transit (`ob_cheques`).
 * Client PDCs (`1020302` Notes Receivable) & Supplier PDCs (`2020103` Notes Payable).
 */
export default function OpeningChequesTab({ tab, openingConfig, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [banks, setBanks] = useState([]);
  const [clients, setClients] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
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
      getDocs(collection(db, 'corporate_banks')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'clients')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'suppliers')).catch(() => ({ docs: [] })),
    ]).then(([bSnap, cSnap, sSnap]) => {
      setBanks(bSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.isDeleted));
      setClients(
        cSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((x) => !x.isDeleted)
          .sort((a, b) => getPartyDisplayName(a, isAr).localeCompare(getPartyDisplayName(b, isAr)))
      );
      setSuppliers(
        sSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((x) => !x.isDeleted)
          .sort((a, b) => getPartyDisplayName(a, isAr).localeCompare(getPartyDisplayName(b, isAr)))
      );
    });

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'cheques')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((r) => r.recordKind !== 'tab_attachment' && r.recordKind !== 'session_entry' && !r.isDeleted)
          .sort((a, b) => String(a.chequeDueDate || '').localeCompare(String(b.chequeDueDate || '')));
        setSavedIds(new Set(loaded.map((r) => r.id)));
        if (!dirty) {
          setRows(loaded);
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load opening cheques:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dirty]);

  const summary = useMemo(() => summarizeChequesRecords(rows), [rows]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_cheques',
    loading,
    hasRecord: (id) => rows.some((r) => r.id === id),
    onNotFound: (id) => {
      showToast(
        isAr ? `السجل (${id}) غير موجود في شيكات الأرصدة الافتتاحية` : `Record (${id}) was not found in Opening Cheques`,
        'warning'
      );
    },
  });

  const addRow = (direction) => {
    if (isLocked) return;
    const key = makeLocalId();
    const recId = `OBREC-cheques-${key}`;
    setRows((prev) => [
      ...prev,
      {
        id: recId,
        entityId: key,
        direction,
        chequeSerial: '',
        bankAccountId: banks[0]?.id || '',
        bankAccountNameAr: banks[0]?.bankNameAr || banks[0]?.accountLabel || '',
        partnerType: direction === 'out' ? 'supplier' : 'client',
        partnerId: '',
        partnerName: '',
        documentDate: openingConfig?.cutoverDate || '',
        chequeDueDate: '',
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
        if (patch.bankAccountId !== undefined) {
          const b = banks.find((x) => x.id === patch.bankAccountId);
          next.bankAccountNameAr = b?.bankNameAr || b?.accountLabel || '';
        }
        if (patch.partnerId !== undefined) {
          const list = next.direction === 'out' ? suppliers : clients;
          const p = list.find((x) => x.id === patch.partnerId);
          next.partnerName = p ? getPartyDisplayName(p, isAr) : '';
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
            tabId: 'cheques',
            isDeleted: true,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      for (const r of rows) {
        const recId = r.id || `OBREC-cheques-${makeLocalId()}`;
        const entityId = r.entityId || recId.replace('OBREC-cheques-', '');
        const amt = round2(Math.max(0, Number(r.amount) || 0));
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            tabId: 'cheques',
            entityId,
            direction: r.direction === 'out' ? 'out' : 'in',
            chequeSerial: String(r.chequeSerial || '').trim(),
            bankAccountId: String(r.bankAccountId || '').trim(),
            bankAccountNameAr: String(r.bankAccountNameAr || '').trim(),
            partnerType: r.direction === 'out' ? 'supplier' : 'client',
            partnerId: String(r.partnerId || '').trim(),
            partnerName: String(r.partnerName || '').trim(),
            documentDate: String(r.documentDate || '').slice(0, 10),
            chequeDueDate: String(r.chequeDueDate || '').slice(0, 10),
            amount: amt,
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
        doc(db, OPENING_SESSIONS_COLLECTION, 'cheques'),
        {
          tabId: 'cheques',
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
      showToast(isAr ? 'تم حفظ مسودة الشيكات الآجلة بنجاح' : 'Opening cheques draft saved');
    } catch (err) {
      console.error('Failed to save opening cheques:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportChequesOpeningTemplate(rows, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للشيكات' : 'Cheques Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const imported = await parseChequesOpeningImport(file, { banks, clients, suppliers });
      if (imported.length === 0) {
        showAlert({
          title: isAr ? 'لا توجد شيكات صالحة بالملف' : 'No Valid Cheques Found',
          message: isAr ? 'تأكد من تعبئة رقم الشيك والمبلغ.' : 'Check cheque_serial and amount_egp columns.',
          variant: 'warning',
        });
        return;
      }
      const mapped = imported.map((item) => {
        const key = makeLocalId();
        return { id: `OBREC-cheques-${key}`, entityId: key, ...item };
      });
      setRows((prev) => [...prev, ...mapped]);
      setDirty(true);
      showToast(
        isAr
          ? `تم استيراد ${mapped.length} شيك — اضغط حفظ المسودة.`
          : `Imported ${mapped.length} cheque(s) — click Save Draft.`
      );
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في الاستيراد' : 'Import Error', message: err?.message, variant: 'error' });
    }
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل الشيكات...' : 'Loading cheques...'} />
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
                onClick={() => addRow('in')}
                title={isAr ? 'إضافة شيك قبض من عميل (GL 1020302)' : 'Add client receivable PDC (GL 1020302)'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-black transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'شيك عميل' : 'Client PDC'}</span>
              </button>
              <button
                type="button"
                onClick={() => addRow('out')}
                title={isAr ? 'إضافة شيك دفع لمورد (GL 2020103)' : 'Add supplier payable PDC (GL 2020103)'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-black transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'شيك مورد' : 'Supplier PDC'}</span>
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للشيكات' : 'Download cheques Excel template'}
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
                title={isAr ? 'استيراد الشيكات الآجلة من Excel' : 'Import post-dated cheques from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة الشيكات الآجلة' : 'Save opening cheques draft'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
                <span>{isAr ? 'حفظ المسودة' : 'Save Draft'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Cheques Table */}
      {rows.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد شيكات' : 'No Cheques'}
          subtitle={
            isAr
              ? 'لا توجد شيكات آجلة مسجلة — أضف شيك عميل أو مورد أو استورد من قالب Excel.'
              : 'No pre-ERP post-dated cheques yet — add one above or import Excel.'
          }
          actionLabel={!isLocked ? (isAr ? '+ شيك وارد (عميل)' : '+ Incoming Cheque') : ''}
          onAction={!isLocked ? () => addRow('in') : null}
          secondaryLabel={!isLocked ? (isAr ? '+ شيك صادر (مورد)' : '+ Outgoing Cheque') : ''}
          onSecondary={!isLocked ? () => addRow('out') : null}
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-2 text-center font-black w-28">{isAr ? 'النوع' : 'Type'}</th>
                <th className="py-2 px-2 text-start font-black min-w-[115px]">{isAr ? 'رقم الشيك' : 'Cheque #'}</th>
                <th className="py-2 px-2 text-start font-black min-w-[155px]">{isAr ? 'البنك' : 'Bank'}</th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[165px]"
                  title={isAr ? 'عميل أو مورد' : 'Client or supplier'}
                >
                  {isAr ? 'الطرف' : 'Party'}
                </th>
                <th className="py-2 px-2 text-center font-black min-w-[125px]">{isAr ? 'تاريخ الإصدار' : 'Issue Date'}</th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[125px]"
                  title={isAr ? 'تاريخ استحقاق الشيك' : 'Cheque maturity date'}
                >
                  {isAr ? 'الاستحقاق' : 'Maturity'}
                </th>
                <th className="py-2 px-2 text-end font-black min-w-[115px]">{isAr ? 'المبلغ (ج.م)' : 'Amount (EGP)'}</th>
                <th className="py-2 px-2 text-start font-black min-w-[130px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2 px-2 text-center w-20" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, idx) => {
                const isOut = r.direction === 'out';
                const parties = isOut ? suppliers : clients;

                return (
                  <tr
                    key={r.id || idx}
                    id={r.id ? `row-${r.id}` : undefined}
                    data-comment-doc={r.id || undefined}
                    data-highlight-id={r.id || undefined}
                    data-comment-tab={tab?.routeTabId || 'ob_cheques'}
                    data-comment-module="opening_balances"
                    className={`scroll-mt-44 transition-colors ${
                      highlightedRecordId === r.id
                        ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-1.5 px-2 text-center">
                      <div className="flex flex-col items-center gap-0.5">
                        <span
                          title={
                            isOut
                              ? (isAr ? 'أوراق دفع — شيك مورد (GL 2020103)' : 'Notes Payable — Supplier PDC (GL 2020103)')
                              : (isAr ? 'أوراق قبض — شيك عميل (GL 1020302)' : 'Notes Receivable — Client PDC (GL 1020302)')
                          }
                          className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-black whitespace-nowrap ${
                            isOut
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          }`}
                        >
                          {isOut ? (isAr ? 'دفع' : 'Payable') : isAr ? 'قبض' : 'Receivable'}
                        </span>
                        {r.chequeSerial ? <CopyableCode code={r.chequeSerial} /> : null}
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={r.chequeSerial || ''}
                        onChange={(e) => updateRow(idx, { chequeSerial: e.target.value })}
                        placeholder="CHQ-..."
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <select
                        disabled={isLocked}
                        value={r.bankAccountId || ''}
                        onChange={(e) => updateRow(idx, { bankAccountId: e.target.value })}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      >
                        <option value="">{isAr ? 'اختر البنك...' : 'Select bank...'}</option>
                        {banks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.bankNameAr || b.accountLabel || b.bankNameEn || b.id}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 px-2 min-w-[200px]">
                      <SearchableSelect
                        disabled={isLocked}
                        isAr={isAr}
                        value={r.partnerId || ''}
                        onChange={(val) => updateRow(idx, { partnerId: val })}
                        placeholder={isAr ? 'اختر الطرف...' : 'Select party...'}
                        options={parties.map((p) => {
                          const label = getPartyDisplayName(p, isAr);
                          const code = p.code || p.id;
                          return {
                            value: p.id,
                            label,
                            sublabel: code && code !== label ? code : '',
                          };
                        })}
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="date"
                        disabled={isLocked}
                        dir="ltr"
                        value={r.documentDate || ''}
                        onChange={(e) => updateRow(idx, { documentDate: e.target.value })}
                        className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-800 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="date"
                        disabled={isLocked}
                        dir="ltr"
                        value={r.chequeDueDate || ''}
                        onChange={(e) => updateRow(idx, { chequeDueDate: e.target.value })}
                        className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-800 focus:border-brand-600 outline-none disabled:bg-slate-100"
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
                        value={r.amount === '' ? '' : r.amount ?? ''}
                        onChange={(e) => updateRow(idx, { amount: e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-end font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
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
                          docNumber={`PDC • ${r.chequeSerial || idx + 1}`}
                          tab={tab?.routeTabId || 'ob_cheques'}
                          module="opening_balances"
                        />
                        <OpenRecordInNewTabButton
                          tab={tab?.routeTabId || 'ob_cheques'}
                          module="opening_balances"
                          recordId={r.id}
                          isAr={isAr}
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removeRow(idx)}
                            aria-label={isAr ? 'حذف الشيك' : 'Remove cheque'}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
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
                  title={
                    isAr
                      ? 'شيكات العملاء (DR 1020302) | شيكات الموردين (CR 2020103)'
                      : 'Client PDCs (DR 1020302) | Supplier PDCs (CR 2020103)'
                  }
                >
                  {isAr
                    ? `قبض: ${summary.clientTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} | دفع: ${summary.supplierTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                    : `In: ${summary.clientTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} | Out: ${summary.supplierTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums">
                  Δ {summary.netSuspenseDeltaEgp.toLocaleString(undefined, { minimumFractionDigits: 2 })}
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

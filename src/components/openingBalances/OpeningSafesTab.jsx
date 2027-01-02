import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { Download, Upload, Save } from 'lucide-react';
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
  EGP_SAFE_DENOMS,
  sanitizeDenominationsMap,
  computeSafeDenominationTotal,
  summarizeSafesRecords,
} from '../../utils/openingBalancesTreasuryHelpers';
import {
  exportSafesOpeningTemplate,
  parseSafesOpeningImport,
} from '../../utils/openingBalancesExcel';
import { isVirtualSafe, round2 } from '../../utils/virtualSafeHelpers';

/**
 * Opening Balances — Cash Safes & Physical Banknote Denominations (`ob_safes`).
 * Clean direct denomination grid (no multiplier calculator per user preference).
 */
export default function OpeningSafesTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [safes, setSafes] = useState([]);
  const [savedRecordsById, setSavedRecordsById] = useState({});
  const [draftsById, setDraftsById] = useState({});
  const [dirtyIds, setDirtyIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    const unsubSafes = onSnapshot(
      collection(db, 'cash_safes'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((s) => !s.isDeleted)
          .sort((a, b) => String(a.nameAr || a.id).localeCompare(String(b.nameAr || b.id)));
        setSafes(list);
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load cash_safes:', err?.message);
        setLoading(false);
      }
    );

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'safes')
    );
    const unsubRecs = onSnapshot(
      recQuery,
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          const data = d.data() || {};
          if (data.recordKind === 'tab_attachment' || data.recordKind === 'session_entry') return;
          if (data.entityId) map[data.entityId] = { id: d.id, ...data };
        });
        setSavedRecordsById(map);
      },
      (err) => console.warn('Could not load opening safe records:', err?.message)
    );

    return () => {
      unsubSafes();
      unsubRecs();
    };
  }, []);

  // Hydrate drafts from saved records (keeping user's unsaved dirty rows intact)
  useEffect(() => {
    setDraftsById((prev) => {
      const next = { ...prev };
      safes.forEach((s) => {
        if (dirtyIds.has(s.id)) return;
        const rec = savedRecordsById[s.id];
        const rawDenoms =
          rec?.denominations ||
          s.openingDenominations ||
          s.balances?.EGP?.openingDenominations ||
          {};
        const cleanDenoms = {};
        EGP_SAFE_DENOMS.forEach((d) => {
          const v = Number(rawDenoms[String(d)] ?? rawDenoms[d] ?? 0);
          cleanDenoms[String(d)] = v > 0 ? String(v) : '';
        });
        next[s.id] = {
          denominations: cleanDenoms,
          directAmount:
            rec?.openingBalance !== undefined && rec?.openingBalance !== null
              ? String(rec.openingBalance)
              : s.openingBalance
              ? String(s.openingBalance)
              : '',
          notes: rec?.notes || '',
        };
      });
      return next;
    });
  }, [safes, savedRecordsById, dirtyIds]);

  const effectiveRecordsById = useMemo(() => {
    const out = {};
    safes.forEach((s) => {
      const draft = draftsById[s.id];
      const rec = savedRecordsById[s.id];
      if (!draft && !rec) return;
      const isVirt = isVirtualSafe(s);
      const denoms = isVirt ? {} : sanitizeDenominationsMap(draft?.denominations || rec?.denominations || {});
      const openingBalance = isVirt
        ? round2(Math.max(0, Number(draft?.directAmount ?? rec?.openingBalance ?? 0) || 0))
        : computeSafeDenominationTotal(denoms);
      out[s.id] = {
        entityId: s.id,
        denominations: denoms,
        openingBalance,
        amount: openingBalance,
        notes: draft?.notes ?? rec?.notes ?? '',
      };
    });
    return out;
  }, [safes, draftsById, savedRecordsById]);

  const summary = useMemo(
    () => summarizeSafesRecords(safes, effectiveRecordsById),
    [safes, effectiveRecordsById]
  );

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_safes',
    loading,
    hasRecord: (id) => safes.some((s) => `OBREC-safes-${s.id}` === id || s.id === id || `safe_${s.id}` === id),
    onNotFound: (id) => {
      showToast(
        isAr ? `الخزينة (${id}) غير موجودة في الأرصدة الافتتاحية` : `Safe (${id}) was not found in Opening Safes`,
        'warning'
      );
    },
  });

  const handleDenomChange = (safeId, denomKey, rawVal) => {
    if (isLocked) return;
    const cleaned = rawVal === '' ? '' : String(Math.max(0, Math.floor(Number(rawVal) || 0)));
    setDraftsById((prev) => ({
      ...prev,
      [safeId]: {
        denominations: { ...(prev[safeId]?.denominations || {}), [denomKey]: cleaned },
        notes: prev[safeId]?.notes || '',
      },
    }));
    setDirtyIds((prev) => new Set(prev).add(safeId));
  };

  const handleDirectAmountChange = (safeId, rawVal) => {
    if (isLocked) return;
    setDraftsById((prev) => ({
      ...prev,
      [safeId]: {
        ...(prev[safeId] || {}),
        denominations: {},
        directAmount: rawVal,
        notes: prev[safeId]?.notes || '',
      },
    }));
    setDirtyIds((prev) => new Set(prev).add(safeId));
  };

  const handleNoteChange = (safeId, val) => {
    if (isLocked) return;
    setDraftsById((prev) => ({
      ...prev,
      [safeId]: {
        ...(prev[safeId] || {}),
        denominations: { ...(prev[safeId]?.denominations || {}) },
        notes: val,
      },
    }));
    setDirtyIds((prev) => new Set(prev).add(safeId));
  };

  const handleSaveDraft = async () => {
    if (isLocked) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const targetSafes = safes.filter((s) => dirtyIds.has(s.id) || !savedRecordsById[s.id]);
      const toWrite = targetSafes.length > 0 ? targetSafes : safes;

      toWrite.forEach((s) => {
        const isVirt = isVirtualSafe(s);
        const draft = draftsById[s.id] || { denominations: {}, directAmount: '', notes: '' };
        const denoms = isVirt ? {} : sanitizeDenominationsMap(draft.denominations);
        const total = isVirt
          ? round2(Math.max(0, Number(draft.directAmount) || 0))
          : computeSafeDenominationTotal(denoms);
        const recId = `OBREC-safes-${s.id}`;
        const existing = savedRecordsById[s.id];
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            tabId: 'safes',
            entityId: s.id,
            entityCode: s.code || s.id,
            entityNameAr: s.nameAr || s.id,
            entityNameEn: s.nameEn || s.nameAr || s.id,
            denominations: denoms,
            openingBalance: total,
            amount: total,
            isVirtualSafe: isVirt,
            notes: String(draft.notes || '').trim(),
            ...(existing ? {} : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      // Omit approval/posting fields so delegated non-admin writes pass Firestore rules
      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'safes'),
        {
          tabId: 'safes',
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
      setDirtyIds(new Set());
      showToast(isAr ? 'تم حفظ مسودة أرصدة وفئات الخزائن بنجاح' : 'Safes opening draft saved');
    } catch (err) {
      console.error('Failed to save opening safes:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Error',
        message: err?.message || 'Could not save safes opening balances.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportSafesOpeningTemplate(safes, effectiveRecordsById, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للخزائن' : 'Safes Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const { updates, matched, skipped } = await parseSafesOpeningImport(file, safes);
      if (matched === 0) {
        showAlert({
          title: isAr ? 'لم يتم العثور على صفوف مطابقة' : 'No Matching Rows',
          message: isAr ? 'تأكد من تطابق عمود safe_id مع القالب المُصدَّر.' : 'Ensure safe_id matches the exported template.',
          variant: 'warning',
        });
        return;
      }
      setDraftsById((prev) => {
        const next = { ...prev };
        Object.entries(updates).forEach(([safeId, val]) => {
          const cleanDenoms = {};
          EGP_SAFE_DENOMS.forEach((d) => {
            const c = val.denominations[String(d)] || 0;
            cleanDenoms[String(d)] = c > 0 ? String(c) : '';
          });
          next[safeId] = { denominations: cleanDenoms, notes: val.notes || '' };
        });
        return next;
      });
      setDirtyIds((prev) => {
        const next = new Set(prev);
        Object.keys(updates).forEach((id) => next.add(id));
        return next;
      });
      showToast(
        isAr
          ? `تم استيراد ${matched} خزنة (تم تجاهل ${skipped}) — اضغط حفظ المسودة.`
          : `Imported ${matched} safe(s) (${skipped} skipped) — click Save Draft.`
      );
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في الاستيراد' : 'Import Error', message: err?.message, variant: 'error' });
    }
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل الخزائن...' : 'Loading safes...'} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="text-xs text-slate-700 font-bold"
          title={
            isAr
              ? 'أدخل عدد الأوراق لكل فئة نقدية بكل خزنة (GL 1020101). يُحظر الحفظ بصفر رقمي ثابت — الحقول الفارغة تعني 0.'
              : 'Enter note counts per denomination for each safe (GL 1020101). Empty inputs equal 0.'
          }
        >
          {isAr ? 'فئات الخزائن' : 'Safe Denominations'}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للخزائن' : 'Download safes Excel template'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Excel Template'}</span>
          </button>

          {!isLocked && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={handleImportFile}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={isAr ? 'استيراد أرصدة وفئات الخزائن من Excel' : 'Import safe denominations from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة أرصدة وفئات الخزائن' : 'Save safes opening draft'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
                <span>
                  {isAr ? 'حفظ المسودة' : 'Save Draft'}
                  {dirtyIds.size > 0 ? ` (${dirtyIds.size})` : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Safes Denomination Table */}
      {safes.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد خزائن' : 'No Safes'}
          subtitle={isAr ? 'لا توجد خزائن مضافة في البيانات الأساسية.' : 'No cash safes configured yet.'}
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th
                  className="py-2.5 px-3 text-start font-black sticky start-0 bg-slate-50 z-10 min-w-[160px]"
                  title={isAr ? 'اسم وكود الخزنة (GL 1020101)' : 'Safe name and code (GL 1020101)'}
                >
                  {isAr ? 'الخزنة' : 'Safe'}
                </th>
                {EGP_SAFE_DENOMS.map((d) => (
                  <th key={d} className="py-2.5 px-1.5 text-center font-mono font-black whitespace-nowrap min-w-[66px]">
                    {d}
                  </th>
                ))}
                <th className="py-2.5 px-3 text-end font-black whitespace-nowrap min-w-[115px]">
                  {isAr ? 'الإجمالي (ج.م)' : 'Total (EGP)'}
                </th>
                <th className="py-2.5 px-3 text-start font-black min-w-[150px]">
                  {isAr ? 'ملاحظات' : 'Notes'}
                </th>
                <th className="py-2.5 px-2 text-center font-black w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {safes.map((safe) => {
                const isVirt = isVirtualSafe(safe);
                const draft = draftsById[safe.id] || { denominations: {}, directAmount: '', notes: '' };
                const total = isVirt
                  ? round2(Math.max(0, Number(draft.directAmount) || 0))
                  : computeSafeDenominationTotal(sanitizeDenominationsMap(draft.denominations));
                const isDirty = dirtyIds.has(safe.id);
                const recId = `OBREC-safes-${safe.id}`;

                return (
                  <tr
                    key={safe.id}
                    id={`row-${recId}`}
                    data-comment-doc={recId}
                    data-highlight-id={recId}
                    data-comment-tab={tab?.routeTabId || 'ob_safes'}
                    data-comment-module="opening_balances"
                    className={`scroll-mt-44 transition ${
                      highlightedRecordId === recId || highlightedRecordId === safe.id || highlightedRecordId === `safe_${safe.id}`
                        ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                        : isDirty
                        ? 'bg-amber-50/40'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-2 px-3 sticky start-0 bg-white z-10 border-e border-slate-100">
                      <div className="font-black text-slate-900 truncate max-w-[165px]">
                        {isAr ? safe.nameAr || safe.nameEn || safe.id : safe.nameEn || safe.nameAr || safe.id}
                      </div>
                      <CopyableCode code={safe.id} className="mt-0.5" />
                    </td>

                    {isVirt ? (
                      <td colSpan={EGP_SAFE_DENOMS.length} className="py-1.5 px-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 whitespace-nowrap">
                            {isAr ? 'رصيد افتراضي مباشر' : 'Direct Virtual Balance'}
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={isLocked}
                            placeholder="0.00"
                            value={draft.directAmount ?? ''}
                            onChange={(e) => handleDirectAmountChange(safe.id, e.target.value)}
                            className="w-40 h-8 px-2.5 rounded-lg border border-indigo-300 bg-white text-end font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                          />
                        </div>
                      </td>
                    ) : (
                      EGP_SAFE_DENOMS.map((d) => {
                        const key = String(d);
                        return (
                          <td key={key} className="py-1.5 px-1">
                            <input
                              type="number"
                              inputMode="numeric"
                              min="0"
                              step="1"
                              disabled={isLocked}
                              placeholder="0"
                              value={draft.denominations?.[key] ?? ''}
                              onChange={(e) => handleDenomChange(safe.id, key, e.target.value)}
                              className="w-16 h-8 px-1.5 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                            />
                          </td>
                        );
                      })
                    )}

                    <td className="py-2 px-3 text-end font-mono font-black text-slate-900 tabular-nums whitespace-nowrap">
                      {total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>

                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={draft.notes || ''}
                        onChange={(e) => handleNoteChange(safe.id, e.target.value)}
                        placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                      />
                    </td>

                    <td className="py-1.5 px-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <RowCommentButton
                          docId={recId}
                          docNumber={`${isAr ? 'خزنة' : 'Safe'} • ${safe.nameAr || safe.id}`}
                          tab={tab?.routeTabId || 'ob_safes'}
                          module="opening_balances"
                        />
                        <OpenRecordInNewTabButton
                          tab={tab?.routeTabId || 'ob_safes'}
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
            <tfoot className="bg-slate-900 text-white font-mono">
              <tr>
                <td colSpan={EGP_SAFE_DENOMS.length + 1} className="py-2.5 px-3 text-start text-xs font-sans font-black">
                  {isAr ? `إجمالي الخزائن (${summary.completedItems}/${summary.totalItems})` : `Total Safes (${summary.completedItems}/${summary.totalItems})`}
                </td>
                <td className="py-2.5 px-3 text-end text-xs font-black tabular-nums">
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

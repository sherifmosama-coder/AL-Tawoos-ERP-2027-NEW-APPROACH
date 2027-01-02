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
  classifyBankNature,
  computeBankOpeningBreakdown,
  summarizeBanksRecords,
} from '../../utils/openingBalancesTreasuryHelpers';
import {
  exportBanksOpeningTemplate,
  parseBanksOpeningImport,
} from '../../utils/openingBalancesExcel';

const NATURE_GROUPS = [
  {
    key: 'bank',
    gl: '1020103',
    labelAr: 'حسابات بنكية',
    labelEn: 'Bank Accounts',
    hintAr: 'الحسابات الجارية والتوفير (GL 1020103)',
    hintEn: 'Current & Saving Accounts (GL 1020103)',
  },
  {
    key: 'investment_fund',
    gl: '1020104',
    labelAr: 'صناديق استثمار',
    labelEn: 'Investment Funds',
    hintAr: 'صناديق الاستثمار قصيرة الأجل (GL 1020104)',
    hintEn: 'Short-Term Investment Funds (GL 1020104)',
  },
  {
    key: 'overdraft',
    gl: '2020401',
    labelAr: 'جاري مدين',
    labelEn: 'Overdrafts',
    hintAr: 'تسهيلات جاري مدين (التزام) (GL 2020401)',
    hintEn: 'Bank Overdrafts (Liability) (GL 2020401)',
  },
  {
    key: 'loan',
    gl: '2020402 / 20301',
    labelAr: 'قروض بنكية',
    labelEn: 'Bank Loans',
    hintAr: 'القروض البنكية (قصير ≤12ش: 2020402 / طويل >12ش: 20301)',
    hintEn: 'Bank Loans (ST ≤12m: 2020402 / LT >12m: 20301)',
  },
];

/**
 * Opening Balances — Corporate Banks, Funds, Overdrafts & Loans (`ob_banks`).
 */
export default function OpeningBanksTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [banks, setBanks] = useState([]);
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
    const unsubBanks = onSnapshot(
      collection(db, 'corporate_banks'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((b) => !b.isDeleted)
          .sort((a, b) => String(a.bankNameAr || a.id).localeCompare(String(b.bankNameAr || b.id)));
        setBanks(list);
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load corporate_banks:', err?.message);
        setLoading(false);
      }
    );

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'banks')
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
      (err) => console.warn('Could not load opening bank records:', err?.message)
    );

    return () => {
      unsubBanks();
      unsubRecs();
    };
  }, []);

  useEffect(() => {
    setDraftsById((prev) => {
      const next = { ...prev };
      banks.forEach((b) => {
        if (dirtyIds.has(b.id)) return;
        const rec = savedRecordsById[b.id];
        const currency = String(b.currency || 'EGP').toUpperCase();
        const fxRaw = rec?.fxRate ?? b.openingExchangeRate ?? b.exchangeRate ?? 1;
        const fmtNum = (v) => {
          const n = Number(v);
          return Number.isFinite(n) && n !== 0 ? String(n) : '';
        };
        next[b.id] = {
          openingBalance: rec?.openingBalance !== undefined ? String(rec.openingBalance) : fmtNum(b.openingBalance),
          fxRate: currency === 'EGP' ? '1' : String(Number(fxRaw) || 1),
          openingUnits: rec?.openingUnits !== undefined ? String(rec.openingUnits) : fmtNum(b.openingUnits),
          openingNav: rec?.openingNav !== undefined ? String(rec.openingNav) : fmtNum(b.openingNav),
          shortTermLoanEgp:
            rec?.shortTermLoanEgp !== undefined ? String(rec.shortTermLoanEgp) : fmtNum(b.openingLoanShortTermEgp),
          longTermLoanEgp:
            rec?.longTermLoanEgp !== undefined ? String(rec.longTermLoanEgp) : fmtNum(b.openingLoanLongTermEgp),
          notes: rec?.notes || '',
        };
      });
      return next;
    });
  }, [banks, savedRecordsById, dirtyIds]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_banks',
    loading,
    hasRecord: (id) => banks.some((b) => `OBREC-banks-${b.id}` === id || b.id === id),
    onNotFound: (id) => {
      showToast(
        isAr ? `الحساب البنكي (${id}) غير موجود في الأرصدة الافتتاحية` : `Bank account (${id}) was not found in Opening Banks`,
        'warning'
      );
    },
  });

  const effectiveRecordsById = useMemo(() => {
    const out = {};
    banks.forEach((b) => {
      const d = draftsById[b.id];
      const rec = savedRecordsById[b.id];
      if (!d && !rec) return;
      out[b.id] = {
        entityId: b.id,
        ...(rec || {}),
        ...(d || {}),
      };
    });
    return out;
  }, [banks, draftsById, savedRecordsById]);

  const summary = useMemo(
    () => summarizeBanksRecords(banks, effectiveRecordsById),
    [banks, effectiveRecordsById]
  );

  const groupedBanks = useMemo(() => {
    const map = { bank: [], investment_fund: [], overdraft: [], loan: [] };
    banks.forEach((b) => {
      map[classifyBankNature(b)].push(b);
    });
    return map;
  }, [banks]);

  const updateDraftField = (bankId, field, value) => {
    if (isLocked) return;
    setDraftsById((prev) => ({
      ...prev,
      [bankId]: { ...(prev[bankId] || {}), [field]: value },
    }));
    setDirtyIds((prev) => new Set(prev).add(bankId));
  };

  const handleSaveDraft = async () => {
    if (isLocked) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const targetBanks = banks.filter((b) => dirtyIds.has(b.id) || !savedRecordsById[b.id]);
      const toWrite = targetBanks.length > 0 ? targetBanks : banks;

      toWrite.forEach((b) => {
        const draft = draftsById[b.id] || {};
        const br = computeBankOpeningBreakdown(b, draft);
        const recId = `OBREC-banks-${b.id}`;
        const existing = savedRecordsById[b.id];
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            tabId: 'banks',
            entityId: b.id,
            entityCode: b.code || b.id,
            entityNameAr: b.bankNameAr || b.accountLabel || b.id,
            entityNameEn: b.bankNameEn || b.bankNameAr || b.id,
            nature: br.nature,
            currency: br.currency,
            fxRate: br.fxRate,
            openingBalance: draft.openingBalance === '' ? 0 : Number(draft.openingBalance) || 0,
            openingUnits: draft.openingUnits === '' ? 0 : Number(draft.openingUnits) || 0,
            openingNav: draft.openingNav === '' ? 0 : Number(draft.openingNav) || 0,
            shortTermLoanEgp: draft.shortTermLoanEgp === '' ? 0 : Number(draft.shortTermLoanEgp) || 0,
            longTermLoanEgp: draft.longTermLoanEgp === '' ? 0 : Number(draft.longTermLoanEgp) || 0,
            totalEgp: br.totalEgp,
            debitEgp: br.debitEgp,
            creditEgp: br.creditEgp,
            notes: String(draft.notes || '').trim(),
            ...(existing ? {} : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'banks'),
        {
          tabId: 'banks',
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
      showToast(isAr ? 'تم حفظ مسودة أرصدة البنوك والتسهيلات' : 'Banks opening draft saved');
    } catch (err) {
      console.error('Failed to save opening banks:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportBanksOpeningTemplate(banks, effectiveRecordsById, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للبنوك' : 'Banks Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const { updates, matched, skipped } = await parseBanksOpeningImport(file, banks);
      if (matched === 0) {
        showAlert({
          title: isAr ? 'لم يتم العثور على صفوف مطابقة' : 'No Matching Rows',
          message: isAr ? 'تأكد من تطابق عمود bank_id مع القالب.' : 'Ensure bank_id matches the exported template.',
          variant: 'warning',
        });
        return;
      }
      setDraftsById((prev) => ({ ...prev, ...updates }));
      setDirtyIds((prev) => {
        const next = new Set(prev);
        Object.keys(updates).forEach((id) => next.add(id));
        return next;
      });
      showToast(
        isAr
          ? `تم استيراد ${matched} حساب بنكي (تم تجاهل ${skipped}) — اضغط حفظ المسودة.`
          : `Imported ${matched} bank account(s) (${skipped} skipped) — click Save Draft.`
      );
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في الاستيراد' : 'Import Error', message: err?.message, variant: 'error' });
    }
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل الحسابات البنكية...' : 'Loading bank accounts...'} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-500">
          <span title={isAr ? 'إجمالي الأرصدة المدينة (GL 1020103/4)' : 'Total Debit balances (GL 1020103/4)'}>
            {isAr ? 'مدين:' : 'DR:'}{' '}
            <span className="font-mono font-black text-emerald-700">
              {summary.totalDebitEgp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
          <span title={isAr ? 'إجمالي الأرصدة الدائنة (GL 2020401/2 & 20301)' : 'Total Credit balances (GL 2020401/2 & 20301)'}>
            {isAr ? 'دائن:' : 'CR:'}{' '}
            <span className="font-mono font-black text-rose-700">
              {summary.totalCreditEgp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للبنوك' : 'Download banks Excel template'}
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
                title={isAr ? 'استيراد أرصدة البنوك والتسهيلات من Excel' : 'Import bank opening balances from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة أرصدة البنوك والتسهيلات' : 'Save banks opening draft'}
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

      {banks.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد حسابات' : 'No Accounts'}
          subtitle={isAr ? 'لا توجد حسابات بنكية مسجلة.' : 'No corporate bank accounts configured yet.'}
        />
      ) : (
        NATURE_GROUPS.map((grp) => {
          const items = groupedBanks[grp.key] || [];
          if (items.length === 0) return null;

          return (
            <div key={grp.key} className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span
                  className="text-xs font-black text-slate-800"
                  title={isAr ? grp.hintAr : grp.hintEn}
                >
                  {isAr ? grp.labelAr : grp.labelEn}
                </span>
                <span className="font-mono text-[10px] font-bold text-slate-500">
                  GL {grp.gl} • {items.length}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="bg-white border-b border-slate-100 text-slate-500">
                    <tr>
                      <th
                        className="py-2 px-3 text-start font-black min-w-[200px]"
                        title={isAr ? 'الحساب البنكي / الصندوق / التسهيل' : 'Bank Account / Fund / Facility'}
                      >
                        {isAr ? 'الحساب' : 'Account'}
                      </th>
                      <th
                        className="py-2 px-2 text-center font-black w-20"
                        title={isAr ? 'سعر الصرف مقابل الجنيه المصري' : 'Exchange rate to EGP'}
                      >
                        {isAr ? 'الصرف' : 'FX'}
                      </th>
                      {grp.key === 'investment_fund' ? (
                        <>
                          <th
                            className="py-2 px-2 text-center font-black min-w-[110px]"
                            title={isAr ? 'عدد الوثائق المملوكة' : 'Held Units'}
                          >
                            {isAr ? 'الوثائق' : 'Units'}
                          </th>
                          <th
                            className="py-2 px-2 text-center font-black min-w-[110px]"
                            title={isAr ? 'سعر الوثيقة عند القطع (NAV)' : 'Cutover NAV per unit'}
                          >
                            {isAr ? 'سعر الوثيقة' : 'NAV'}
                          </th>
                        </>
                      ) : grp.key === 'loan' ? (
                        <>
                          <th
                            className="py-2 px-2 text-center font-black min-w-[120px]"
                            title={isAr ? 'قصير الأجل ≤12 شهر (GL 2020402)' : 'Short-term ≤12 months (GL 2020402)'}
                          >
                            {isAr ? 'قصير الأجل' : 'Short-Term'}
                          </th>
                          <th
                            className="py-2 px-2 text-center font-black min-w-[120px]"
                            title={isAr ? 'طويل الأجل >12 شهر (GL 20301)' : 'Long-term >12 months (GL 20301)'}
                          >
                            {isAr ? 'طويل الأجل' : 'Long-Term'}
                          </th>
                        </>
                      ) : (
                        <th
                          className="py-2 px-2 text-center font-black min-w-[140px]"
                          title={
                            grp.key === 'overdraft'
                              ? (isAr ? 'الرصيد المسحوب (التزام)' : 'Drawn Overdraft (Liability)')
                              : (isAr ? 'الرصيد الافتتاحي بعملة الحساب' : 'Opening balance in account currency')
                          }
                        >
                          {grp.key === 'overdraft'
                            ? isAr ? 'المسحوب' : 'Drawn'
                            : isAr ? 'الرصيد' : 'Balance'}
                        </th>
                      )}
                      <th className="py-2 px-3 text-end font-black min-w-[120px]">
                        {isAr ? 'المعادل (ج.م)' : 'Total (EGP)'}
                      </th>
                      <th className="py-2 px-2 text-start font-black min-w-[150px]">
                        {isAr ? 'ملاحظات' : 'Notes'}
                      </th>
                      <th className="py-2 px-2 text-center w-12" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((b) => {
                      const d = draftsById[b.id] || {};
                      const br = computeBankOpeningBreakdown(b, d);
                      const isEgp = br.currency === 'EGP';
                      const isDirty = dirtyIds.has(b.id);
                      const recId = `OBREC-banks-${b.id}`;

                      return (
                        <tr
                          key={b.id}
                          id={`row-${recId}`}
                          data-comment-doc={recId}
                          data-highlight-id={recId}
                          data-comment-tab={tab?.routeTabId || 'ob_banks'}
                          data-comment-module="opening_balances"
                          className={`scroll-mt-44 transition-colors ${
                            highlightedRecordId === recId || highlightedRecordId === b.id
                              ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
                              : isDirty
                              ? 'bg-amber-50/40'
                              : 'hover:bg-slate-50/50'
                          }`}
                        >
                          <td className="py-2 px-3">
                            <div className="font-black text-slate-900">
                              {b.bankNameAr || b.accountLabel || b.bankNameEn || b.id}
                            </div>
                            <CopyableCode
                              code={b.id}
                              prefix={`${b.currency || 'EGP'} •`}
                              className="mt-0.5"
                            />
                          </td>

                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="any"
                              disabled={isLocked || isEgp}
                              placeholder="1"
                              value={isEgp ? '1' : d.fxRate ?? ''}
                              onChange={(e) => updateDraftField(b.id, 'fxRate', e.target.value)}
                              className="w-16 h-8 px-1.5 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                            />
                          </td>

                          {grp.key === 'investment_fund' ? (
                            <>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  step="any"
                                  disabled={isLocked}
                                  placeholder="0"
                                  value={d.openingUnits ?? ''}
                                  onChange={(e) => updateDraftField(b.id, 'openingUnits', e.target.value)}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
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
                                  value={d.openingNav ?? ''}
                                  onChange={(e) => updateDraftField(b.id, 'openingNav', e.target.value)}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                                />
                              </td>
                            </>
                          ) : grp.key === 'loan' ? (
                            <>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  step="any"
                                  disabled={isLocked}
                                  placeholder="0"
                                  value={d.shortTermLoanEgp ?? ''}
                                  onChange={(e) => updateDraftField(b.id, 'shortTermLoanEgp', e.target.value)}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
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
                                  value={d.longTermLoanEgp ?? ''}
                                  onChange={(e) => updateDraftField(b.id, 'longTermLoanEgp', e.target.value)}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                                />
                              </td>
                            </>
                          ) : (
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                disabled={isLocked}
                                placeholder="0"
                                value={d.openingBalance ?? ''}
                                onChange={(e) => updateDraftField(b.id, 'openingBalance', e.target.value)}
                                className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                              />
                            </td>
                          )}

                          <td className="py-2 px-3 text-end font-mono font-black tabular-nums whitespace-nowrap">
                            <span className={br.creditEgp > 0 ? 'text-rose-700' : 'text-slate-900'}>
                              {br.creditEgp > 0 ? '-' : ''}
                              {br.totalEgp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </td>

                          <td className="py-1.5 px-2">
                            <input
                              type="text"
                              disabled={isLocked}
                              value={d.notes || ''}
                              onChange={(e) => updateDraftField(b.id, 'notes', e.target.value)}
                              placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
                            />
                          </td>

                          <td className="py-1.5 px-2 text-center">
                            <div className="inline-flex items-center gap-1">
                              <RowCommentButton
                                docId={recId}
                                docNumber={`${isAr ? 'بنك' : 'Bank'} • ${b.bankNameAr || b.id}`}
                                tab={tab?.routeTabId || 'ob_banks'}
                                module="opening_balances"
                              />
                              <OpenRecordInNewTabButton
                                tab={tab?.routeTabId || 'ob_banks'}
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
                </table>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

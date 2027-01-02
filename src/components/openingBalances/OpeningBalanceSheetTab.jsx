import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  CheckCircle2,
  AlertTriangle,
  Printer,
  Lock,
  Unlock,
  Plus,
  Download,
  Upload,
  Save,
  Hash,
  Scale,
} from 'lucide-react';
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
  OPENING_SUSPENSE_CODE,
  TAB_OWNED_GL_CODES,
  BALANCE_SHEET_GROUPS,
  FLAT_DEFAULT_BS_ACCOUNTS,
  CUTOVER_SERIAL_COUNTERS,
  isBsAccountRecord,
  summarizeBalanceSheetOpening,
  computeTenTabReconciliation,
  validateSerialCounters,
  buildOpeningSignOffPrintHtml,
  round2,
} from '../../utils/openingBalancesClosingHelpers';
import {
  exportBalanceSheetOpeningTemplate,
  parseBalanceSheetOpeningImport,
} from '../../utils/openingBalancesExcel';

const SERIAL_RECORD_ID = 'OB-BS-SERIAL-COUNTERS';

const GROUP_SHORT_LABELS = {
  ppe: { ar: 'الأصول الثابتة', en: 'Fixed Assets' },
  accum_depr: { ar: 'مجمع الإهلاك', en: 'Accum. Depr.' },
  other_assets: { ar: 'أرصدة مدينة', en: 'Other Assets' },
  tax_liabilities: { ar: 'التزامات ضريبية', en: 'Tax Liabilities' },
  accruals: { ar: 'مصروفات مستحقة', en: 'Accruals' },
  equity: { ar: 'حقوق الملكية', en: 'Equity' },
  custom: { ar: 'حسابات إضافية', en: 'Custom Accounts' },
};

const SERIAL_SHORT_LABELS = {
  tax_invoice: { ar: 'الفاتورة الضريبية', en: 'Tax Invoice' },
  delivery_note: { ar: 'إذن التسليم', en: 'Delivery Note' },
  sales_order: { ar: 'أمر البيع', en: 'Sales Order' },
  purchase_order: { ar: 'أمر الشراء', en: 'Purchase Order' },
  goods_receipt: { ar: 'إذن الاستلام', en: 'Goods Receipt' },
  cash_voucher: { ar: 'سند الخزينة', en: 'Cash Voucher' },
  bank_tx: { ar: 'الحركة البنكية', en: 'Bank Transaction' },
};

/**
 * Opening Balances — Phase 5 Closing, Balance Sheet, Equity, Serial Counters & Sign-Off (`ob_balance_sheet`).
 */
export default function OpeningBalanceSheetTab({
  tab,
  openingConfig,
  sessionsMap = {},
  currentUser,
  isAr = true,
  isLocked = false,
  isGloballyLocked = false,
  isAdmin = false,
  onCutoverLockAction,
  lockBusy = false,
}) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [coaAccounts, setCoaAccounts] = useState([]);
  const [companyProfile, setCompanyProfile] = useState({});
  const [rows, setRows] = useState([]);
  const [serialCounters, setSerialCounters] = useState({});
  const [savedIds, setSavedIds] = useState(new Set());
  const [dirty, setDirty] = useState(false);
  const [activeGroup, setActiveGroup] = useState('all');
  const [customAccCode, setCustomAccCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const effectiveLocked = isLocked || isGloballyLocked;

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'chart_of_accounts')).catch(() => ({ docs: [] })),
      getDoc(doc(db, 'system_config', 'company_profile')).catch(() => ({ exists: () => false })),
    ]).then(([cSnap, pSnap]) => {
      setCoaAccounts(
        cSnap.docs
          .map((d) => ({ id: d.id, code: d.data().code || d.id, ...d.data() }))
          .filter((a) => {
            const c = String(a.code || '');
            return (
              a.type !== 'main' &&
              (c.startsWith('1') || c.startsWith('2')) &&
              !TAB_OWNED_GL_CODES.has(c)
            );
          })
          .sort((a, b) => String(a.code).localeCompare(String(b.code)))
      );
      if (pSnap.exists()) {
        setCompanyProfile(pSnap.data() || {});
      }
    });

    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'balance_sheet')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const docs = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((r) => r.recordKind !== 'tab_attachment' && r.recordKind !== 'session_entry' && !r.isDeleted);

        const serialDoc = docs.find((d) => d.recordKind === 'serial_counters');
        const bsDocs = docs.filter(isBsAccountRecord);
        setSavedIds(new Set(bsDocs.map((r) => r.id)));

        if (!dirty) {
          const byCode = {};
          bsDocs.forEach((d) => {
            byCode[String(d.accountCode || '').trim()] = d;
          });

          const merged = FLAT_DEFAULT_BS_ACCOUNTS.map((def) => {
            const existing = byCode[def.code];
            if (existing) {
              delete byCode[def.code];
              return {
                id: existing.id,
                accountCode: def.code,
                nameAr: def.nameAr,
                nameEn: def.nameEn,
                groupId: def.groupId,
                naturalSide: def.naturalSide,
                debit: Number(existing.debit) > 0 ? String(existing.debit) : '',
                credit: Number(existing.credit) > 0 ? String(existing.credit) : '',
                notes: existing.notes || '',
              };
            }
            return {
              id: `OBREC-bs-${def.code}`,
              accountCode: def.code,
              nameAr: def.nameAr,
              nameEn: def.nameEn,
              groupId: def.groupId,
              naturalSide: def.naturalSide,
              debit: '',
              credit: '',
              notes: '',
            };
          });

          // Append custom saved BS accounts
          Object.values(byCode).forEach((c) => {
            merged.push({
              id: c.id,
              accountCode: c.accountCode,
              nameAr: c.nameAr || c.accountCode,
              nameEn: c.nameEn || c.accountCode,
              groupId: c.groupId || 'custom',
              naturalSide: 'debit',
              debit: Number(c.debit) > 0 ? String(c.debit) : '',
              credit: Number(c.credit) > 0 ? String(c.credit) : '',
              notes: c.notes || '',
            });
          });

          setRows(merged);

          if (serialDoc?.counters) {
            setSerialCounters(serialDoc.counters);
          } else if (openingConfig?.cutoverSerialCounters) {
            setSerialCounters(openingConfig.cutoverSerialCounters);
          }
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load balance sheet opening records:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dirty, openingConfig?.cutoverSerialCounters]);

  const bsSummary = useMemo(() => summarizeBalanceSheetOpening(rows), [rows]);

  // Live preview of 10-tab reconciliation blending unsaved local BS edits if dirty
  const reconciliation = useMemo(() => {
    const mergedSessions = { ...sessionsMap };
    if (dirty) {
      mergedSessions.balance_sheet = {
        ...(mergedSessions.balance_sheet || {}),
        totalDebitEgp: bsSummary.totalDebitEgp,
        totalCreditEgp: bsSummary.totalCreditEgp,
      };
    }
    return computeTenTabReconciliation(mergedSessions);
  }, [sessionsMap, dirty, bsSummary]);

  const availableCustomAccounts = useMemo(() => {
    const existingCodes = new Set(rows.map((r) => r.accountCode));
    return coaAccounts.filter((a) => !existingCodes.has(String(a.code)));
  }, [coaAccounts, rows]);

  const visibleGroups = useMemo(() => {
    const groups = [...BALANCE_SHEET_GROUPS];
    const hasCustom = rows.some((r) => r.groupId === 'custom');
    if (hasCustom) {
      groups.push({
        id: 'custom',
        labelAr: 'حسابات ميزانية إضافية',
        labelEn: 'Custom Balance Sheet Accounts',
        naturalSide: 'debit',
      });
    }
    if (activeGroup === 'all') return groups;
    return groups.filter((g) => g.id === activeGroup);
  }, [rows, activeGroup]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_balance_sheet',
    loading,
    hasRecord: (id) => rows.some((r) => r.id === id || `bs_${r.accountCode}` === id || String(r.accountCode) === id),
    onRevealRecord: (id) => {
      const target = rows.find((r) => r.id === id || `bs_${r.accountCode}` === id || String(r.accountCode) === id);
      if (target && activeGroup !== 'all' && target.groupId !== activeGroup) {
        setActiveGroup('all');
      }
    },
    onNotFound: (id) => {
      showToast(
        isAr ? `الحساب (${id}) غير موجود في الميزانية الافتتاحية` : `Account (${id}) was not found in Balance Sheet`,
        'warning'
      );
    },
  });

  const updateRowAmount = (code, side, rawVal) => {
    if (effectiveLocked) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.accountCode !== code) return r;
        const hasVal = rawVal !== '' && Number(rawVal) > 0;
        if (side === 'debit') {
          return { ...r, debit: rawVal, credit: hasVal ? '' : r.credit };
        }
        return { ...r, credit: rawVal, debit: hasVal ? '' : r.debit };
      })
    );
    setDirty(true);
  };

  const updateRowNotes = (code, notes) => {
    if (effectiveLocked) return;
    setRows((prev) => prev.map((r) => (r.accountCode === code ? { ...r, notes } : r)));
    setDirty(true);
  };

  const addCustomAccount = () => {
    if (effectiveLocked || !customAccCode) return;
    const acc = coaAccounts.find((a) => String(a.code) === customAccCode);
    if (!acc) return;
    setRows((prev) => [
      ...prev,
      {
        id: `OBREC-bs-${acc.code}`,
        accountCode: String(acc.code),
        nameAr: acc.nameAr || String(acc.code),
        nameEn: acc.nameEn || acc.nameAr || String(acc.code),
        groupId: 'custom',
        naturalSide: acc.nature === 'credit' ? 'credit' : 'debit',
        debit: '',
        credit: '',
        notes: '',
      },
    ]);
    setCustomAccCode('');
    setDirty(true);
  };

  const updateSerialField = (key, val) => {
    if (effectiveLocked) return;
    setSerialCounters((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
  };

  const handleSaveDraft = async () => {
    if (effectiveLocked) return;
    const serialCheck = validateSerialCounters(serialCounters);
    if (!serialCheck.valid) {
      showAlert({
        title: isAr ? 'تحقق من بداية الترقيم' : 'Invalid Starting Serials',
        message: serialCheck.errors.join('\n'),
        variant: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      const batch = writeBatch(db);
      for (const r of rows) {
        const debit = round2(Math.max(0, Number(r.debit) || 0));
        const credit = round2(Math.max(0, Number(r.credit) || 0));
        if (debit === 0 && credit === 0 && !String(r.notes || '').trim() && !savedIds.has(r.id)) {
          continue;
        }
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, r.id),
          {
            tabId: 'balance_sheet',
            entityId: r.accountCode,
            recordKind: 'bs_account',
            accountCode: r.accountCode,
            nameAr: r.nameAr,
            nameEn: r.nameEn,
            groupId: r.groupId || 'custom',
            debit,
            credit,
            notes: String(r.notes || '').trim(),
            isDeleted: false,
            ...(savedIds.has(r.id)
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
        doc(db, OPENING_RECORDS_COLLECTION, SERIAL_RECORD_ID),
        {
          tabId: 'balance_sheet',
          entityId: 'serial_counters',
          recordKind: 'serial_counters',
          counters: serialCheck.cleaned,
          isDeleted: false,
          updatedBy: actorId,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'balance_sheet'),
        {
          tabId: 'balance_sheet',
          status: 'in_progress',
          totalItems: bsSummary.totalItems,
          completedItems: bsSummary.completedItems,
          totalDebitEgp: bsSummary.totalDebitEgp,
          totalCreditEgp: bsSummary.totalCreditEgp,
          netSuspenseDeltaEgp: bsSummary.netSuspenseDeltaEgp,
          lastActiveUserId: actorId,
          lastActiveUserName: actorName,
          lastSavedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await batch.commit();
      setDirty(false);
      showToast(isAr ? 'تم حفظ مسودة الميزانية والتسلسلات' : 'Balance Sheet & serials draft saved');
    } catch (err) {
      console.error('Failed to save BS draft:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Failed',
        message: err?.message || 'Could not save draft.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePrintSignOff = () => {
    const html = buildOpeningSignOffPrintHtml({
      config: openingConfig,
      reconciliation,
      bsRows: rows,
      serialCounters,
      companyProfile,
      isAr,
      logoUrl: isAr ? '/logo.png' : '/logo-en.png',
    });
    const w = window.open('', '_blank', 'width=960,height=780');
    if (!w) {
      showAlert({
        title: isAr ? 'الطباعة محظورة' : 'Popup Blocked',
        message: isAr ? 'يرجى السماح بالنوافذ المنبثقة لفتح محضر الاعتماد.' : 'Please allow popups to print the sign-off report.',
        variant: 'warning',
      });
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
  };

  const handleExport = () => exportBalanceSheetOpeningTemplate(rows, isAr);

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || effectiveLocked) return;
    try {
      const { updates, matched } = await parseBalanceSheetOpeningImport(file);
      if (matched === 0) {
        showAlert({
          title: isAr ? 'لا توجد حسابات صالحة' : 'No Valid Rows',
          message: isAr ? 'لم يتم العثور على صفوف صالحة في الملف.' : 'No valid accounts found in file.',
          variant: 'warning',
        });
        return;
      }
      setRows((prev) => {
        const seen = new Set();
        const next = prev.map((r) => {
          const u = updates[r.accountCode];
          if (!u) return r;
          seen.add(r.accountCode);
          return { ...r, debit: u.debit, credit: u.credit, notes: u.notes || r.notes };
        });
        Object.values(updates).forEach((u) => {
          if (seen.has(u.accountCode) || TAB_OWNED_GL_CODES.has(u.accountCode)) return;
          next.push({
            id: `OBREC-bs-${u.accountCode}`,
            ...u,
            naturalSide: 'debit',
          });
        });
        return next;
      });
      setDirty(true);
      showToast(isAr ? `تم استيراد ${matched} حساب — اضغط حفظ المسودة` : `Imported ${matched} accounts — click Save Draft`);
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
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل الميزانية الافتتاحية...' : 'Loading Balance Sheet...'} />
      </div>
    );
  }

  const delta = reconciliation.suspense20105Balance;

  return (
    <div className="space-y-5">
      {/* 1. Final Closing & Reconciliation Console Banner */}
      <div
        className={`p-4 rounded-xl border-2 space-y-3 ${
          reconciliation.isZeroBalanced
            ? 'bg-emerald-50/80 border-emerald-400'
            : 'bg-slate-900 border-slate-700 text-white'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {reconciliation.isZeroBalanced ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className={`text-[10px] font-black uppercase tracking-wide ${reconciliation.isZeroBalanced ? 'text-emerald-700' : 'text-emerald-400'}`}>
                {isAr ? 'وحدة الإقفال النهائي والتسوية' : 'Final Closing & Reconciliation Console'}
              </div>
              <div
                className={`text-sm font-black ${reconciliation.isZeroBalanced ? 'text-slate-900' : 'text-white'}`}
                title={
                  reconciliation.isZeroBalanced
                    ? isAr
                      ? `ميزان المراجعة الافتتاحي متوازن 100% — حساب ${OPENING_SUSPENSE_CODE} يساوي 0.00`
                      : `Opening Trial Balance Reconciled — Suspense ${OPENING_SUSPENSE_CODE} = 0.00 EGP`
                    : isAr
                    ? `فرق غير متوازن في حساب ${OPENING_SUSPENSE_CODE}: ${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP (${delta > 0 ? 'مطلوب رصيد دائن إضافي' : 'مطلوب رصيد مدين إضافي'})`
                    : `Unbalanced Suspense ${OPENING_SUSPENSE_CODE}: ${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP (${delta > 0 ? 'Credit needed' : 'Debit needed'})`
                }
              >
                {reconciliation.isZeroBalanced
                  ? isAr
                    ? 'ميزان متوازن'
                    : 'Balanced'
                  : isAr
                  ? `فرق ${OPENING_SUSPENSE_CODE}: ${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : `Variance ${OPENING_SUSPENSE_CODE}: ${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </div>
              <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold ${reconciliation.isZeroBalanced ? 'text-slate-600' : 'text-slate-300'}`}>
                <span title={isAr ? 'التبويبات المرحلة' : 'Posted Tabs'}>
                  {isAr ? 'المرحّلة:' : 'Posted:'}{' '}
                  <strong className={`font-mono tabular-nums ${reconciliation.isZeroBalanced ? 'text-slate-900' : 'text-white'}`}>
                    {reconciliation.postedTabsCount}/{reconciliation.totalTabsCount}
                  </strong>
                </span>
                <span>
                  DR{' '}
                  <strong className={`font-mono tabular-nums ${reconciliation.isZeroBalanced ? 'text-slate-900' : 'text-white'}`}>
                    {reconciliation.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </span>
                <span>
                  CR{' '}
                  <strong className={`font-mono tabular-nums ${reconciliation.isZeroBalanced ? 'text-slate-900' : 'text-white'}`}>
                    {reconciliation.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrintSignOff}
              title={isAr ? 'طباعة محضر الاعتماد' : 'Print Sign-Off Report'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-bold transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isAr ? 'محضر الاعتماد' : 'Sign-Off Report'}</span>
            </button>

            {isAdmin && onCutoverLockAction && (
              isGloballyLocked ? (
                <button
                  type="button"
                  disabled={lockBusy}
                  onClick={() => onCutoverLockAction('reopen_cutover')}
                  title={isAr ? 'إعادة فتح فترة القطع' : 'Reopen Cutover Hub'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إعادة فتح' : 'Reopen Cutover'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={lockBusy}
                  onClick={() => onCutoverLockAction('lock_cutover', reconciliation)}
                  title={isAr ? 'إقفال نهائي وإلغاء التفويض' : 'Complete Cutover & Lock'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إقفال نهائي' : 'Lock Cutover'}</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Compact 11-Tab Status Chips */}
        <div className={`flex flex-wrap gap-1.5 pt-2 border-t ${reconciliation.isZeroBalanced ? 'border-emerald-200/70' : 'border-slate-700/80'}`}>
          {reconciliation.tabRows.map((tr) => (
            <span
              key={tr.id}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                tr.isPosted
                  ? reconciliation.isZeroBalanced
                    ? 'bg-emerald-100/80 border-emerald-300 text-emerald-900'
                    : 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : reconciliation.isZeroBalanced
                  ? 'bg-white/80 border-slate-200 text-slate-600'
                  : 'bg-slate-800 border-slate-600 text-slate-300'
              }`}
            >
              <span>{isAr ? tr.labelAr : tr.labelEn}</span>
              <span className="font-mono text-[10px] opacity-75">
                {tr.delta !== 0 ? (tr.delta > 0 ? `+${tr.delta.toFixed(0)}` : tr.delta.toFixed(0)) : '0'}
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* 2. Toolbar & Group Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveGroup('all')}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
              activeGroup === 'all'
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {isAr ? 'الكل' : 'All'}
          </button>
          {BALANCE_SHEET_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setActiveGroup(g.id)}
              title={isAr ? g.labelAr : g.labelEn}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                activeGroup === g.id
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {GROUP_SHORT_LABELS[g.id]
                ? (isAr ? GROUP_SHORT_LABELS[g.id].ar : GROUP_SHORT_LABELS[g.id].en)
                : (isAr ? g.labelAr.split('(')[0].trim() : g.labelEn.split('(')[0].trim())}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!effectiveLocked && availableCustomAccounts.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value={customAccCode}
                onChange={(e) => setCustomAccCode(e.target.value)}
                title={isAr ? 'إضافة حساب ميزانية إضافي' : 'Add custom balance sheet account'}
                className="max-w-[180px] px-2 py-1.5 rounded-lg border border-slate-300 text-[11px] bg-white"
              >
                <option value="">{isAr ? '+ حساب إضافي' : '+ Custom Account'}</option>
                {availableCustomAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {isAr ? a.nameAr || a.nameEn : a.nameEn || a.nameAr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!customAccCode}
                onClick={addCustomAccount}
                className="p-1.5 rounded-lg border border-brand-300 bg-brand-50 text-brand-700 disabled:opacity-40 cursor-pointer"
                title={isAr ? 'إضافة الحساب' : 'Add account'}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleExport}
            title={isAr ? 'تحميل قالب Excel للميزانية' : 'Download Balance Sheet Excel template'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Excel Template'}</span>
          </button>

          {!effectiveLocked && (
            <>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImport} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={isAr ? 'استيراد حسابات الميزانية من Excel' : 'Import Balance Sheet accounts from Excel'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد' : 'Import'}</span>
              </button>

              <button
                type="button"
                disabled={saving || !dirty}
                onClick={handleSaveDraft}
                title={isAr ? 'حفظ مسودة الميزانية والتسلسلات' : 'Save Balance Sheet & serials draft'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? (isAr ? 'حفظ...' : 'Saving...') : (isAr ? 'حفظ المسودة' : 'Save Draft')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 3. Grouped Balance Sheet Grid */}
      <div className="space-y-3">
        {visibleGroups.every((grp) => rows.filter((r) => r.groupId === grp.id).length === 0) ? (
          <HairlineEmptyState
            compact
            isAr={isAr}
            title={isAr ? 'لا توجد حسابات في هذه المجموعة' : 'No accounts in this group'}
            subtitle={
              isAr
                ? 'جرّب اختيار مجموعة أخرى أو عرض جميع الحسابات.'
                : 'Try selecting another group or viewing all accounts.'
            }
            actionLabel={activeGroup !== 'all' ? (isAr ? 'عرض الكل' : 'Show All') : ''}
            onAction={activeGroup !== 'all' ? () => setActiveGroup('all') : null}
          />
        ) : (
          visibleGroups.map((grp) => {
          const grpRows = rows.filter((r) => r.groupId === grp.id);
          if (grpRows.length === 0) return null;
          const gt = bsSummary.groupTotals[grp.id] || { debit: 0, credit: 0 };
          return (
            <div key={grp.id} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span
                  className="inline-flex items-center gap-1.5 font-black text-slate-800"
                  title={isAr ? grp.labelAr : grp.labelEn}
                >
                  <Scale className="w-3.5 h-3.5 text-brand-600" />
                  <span>
                    {GROUP_SHORT_LABELS[grp.id]
                      ? (isAr ? GROUP_SHORT_LABELS[grp.id].ar : GROUP_SHORT_LABELS[grp.id].en)
                      : (isAr ? grp.labelAr : grp.labelEn)}
                  </span>
                </span>
                <span className="font-mono text-[11px] font-bold text-slate-600 tabular-nums">
                  DR {gt.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })} | CR{' '}
                  {gt.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/60 border-b border-slate-100 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-1.5 px-3 text-start min-w-[220px]">{isAr ? 'الحساب' : 'Account'}</th>
                      <th className="py-1.5 px-3 text-end w-36" title="DR">{isAr ? 'مدين' : 'Debit'}</th>
                      <th className="py-1.5 px-3 text-end w-36" title="CR">{isAr ? 'دائن' : 'Credit'}</th>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                      <th className="py-1.5 px-2 text-center w-12"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {grpRows.map((r) => {
                      const recId = r.id || `bs_${r.accountCode}`;
                      const isHl = highlightedRecordId === recId || highlightedRecordId === `bs_${r.accountCode}` || highlightedRecordId === String(r.accountCode);
                      return (
                      <tr
                        key={r.accountCode}
                        id={`row-${recId}`}
                        data-comment-doc={recId}
                        data-highlight-id={recId}
                        data-comment-tab={tab?.routeTabId || 'ob_balance_sheet'}
                        data-comment-module="opening_balances"
                        className={`scroll-mt-44 transition-colors ${
                          isHl ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-1.5 px-3">
                          <div className="font-bold text-slate-900">
                            {isAr ? r.nameAr : r.nameEn}
                          </div>
                          <CopyableCode code={r.accountCode} className="mt-0.5" />
                        </td>
                        <td className="py-1.5 px-3 text-end">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={effectiveLocked}
                            value={r.debit}
                            onChange={(e) => updateRowAmount(r.accountCode, 'debit', e.target.value)}
                            placeholder="0"
                            className="w-32 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-end tabular-nums disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-1.5 px-3 text-end">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={effectiveLocked}
                            value={r.credit}
                            onChange={(e) => updateRowAmount(r.accountCode, 'credit', e.target.value)}
                            placeholder="0"
                            className="w-32 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-end tabular-nums disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="text"
                            disabled={effectiveLocked}
                            value={r.notes}
                            onChange={(e) => updateRowNotes(r.accountCode, e.target.value)}
                            placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
                            className="w-full px-2 py-1 rounded border border-slate-300 text-xs disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <div className="inline-flex items-center gap-1">
                            <RowCommentButton
                              docId={recId}
                              docNumber={`${r.accountCode} - ${isAr ? r.nameAr : r.nameEn}`}
                              tab={tab?.routeTabId || 'ob_balance_sheet'}
                              module="opening_balances"
                            />
                            <OpenRecordInNewTabButton
                              tab={tab?.routeTabId || 'ob_balance_sheet'}
                              module="opening_balances"
                              recordId={recId}
                              subTab={r.groupId && r.groupId !== 'all' ? r.groupId : ''}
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

      {/* 4. Cutover Starting Document Serials */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <span
            className="inline-flex items-center gap-1.5 font-black text-slate-800"
            title={isAr ? 'بداية ترقيم المستندات عند القطع (Cutover Serials)' : 'Cutover Starting Document Serial Counters'}
          >
            <Hash className="w-3.5 h-3.5 text-brand-600" />
            <span>{isAr ? 'بداية الترقيم' : 'Starting Serials'}</span>
          </span>
          <span
            className="text-[11px] font-semibold text-slate-500"
            title={isAr ? 'تتم المزامنة تلقائياً عند الاعتماد والترحيل' : 'Synced automatically on Approve & Post'}
          >
            {isAr ? 'مزامنة تلقائية' : 'Auto-synced'}
          </span>
        </div>

        <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {CUTOVER_SERIAL_COUNTERS.map((def) => (
            <div
              key={def.key}
              className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/40"
            >
              <span
                className="font-bold text-slate-700"
                title={isAr ? def.labelAr : def.labelEn}
              >
                {SERIAL_SHORT_LABELS[def.key]
                  ? (isAr ? SERIAL_SHORT_LABELS[def.key].ar : SERIAL_SHORT_LABELS[def.key].en)
                  : (isAr ? def.labelAr : def.labelEn)}
              </span>
              <div className="flex items-center gap-1.5">
                {def.hasPrefix && def.prefixKey && (
                  <input
                    type="text"
                    disabled={effectiveLocked}
                    value={serialCounters[def.prefixKey] ?? def.defaultPrefix}
                    onChange={(e) => updateSerialField(def.prefixKey, e.target.value)}
                    placeholder={def.defaultPrefix}
                    className="w-16 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-center bg-white disabled:bg-slate-100"
                  />
                )}
                <input
                  type="number"
                  min="1"
                  step="1"
                  disabled={effectiveLocked}
                  value={serialCounters[def.key] ?? ''}
                  onChange={(e) => updateSerialField(def.key, e.target.value)}
                  placeholder="1"
                  className="w-24 px-2 py-1 rounded border border-slate-300 text-xs font-mono text-end tabular-nums bg-white disabled:bg-slate-100"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

import React, { useState, useMemo } from 'react';
import {
  Landmark,
  SlidersHorizontal,
  BookOpen,
  Building2,
  ExternalLink,
  Download,
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Calculator,
  RotateCcw,
  Palette,
  Sparkles
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import HairlineEmptyState from '../HairlineEmptyState';
import { db } from '../../firebase';
import {
  BANK_NATURE_MAP,
  BANK_INSTITUTION_OPTIONS,
  BANK_TRANX_TYPES,
  inferBankGroup,
  resolveBankInstitutionLabel,
  getAccountDisplayName,
  resolveTransactionRuleDefaults,
  checkChequeRangeOverlap,
  normalizeBankCode,
} from '../../utils/bankEngine';
import BankFeeRuleEditorRow from './BankFeeRuleEditorRow';
import BankSeedImportModal from './BankSeedImportModal';
import BankBrandingSection from './BankBrandingSection';
import FacilitiesAndFundsConfigSection from './FacilitiesAndFundsConfigSection';
import BankGroupAvatar from './BankGroupAvatar';
import AdaptiveSelect from './AdaptiveSelect';
import FolderTabs from '../FolderTabs';

export default function BanksConfigTab({
  banksList = [],
  bankConfig = {},
  currentUser = {},
  canEditConfig = false,
  canManageFacilityPrograms = false,
  canManageChequeBooks = false,
  canOpenMasterData = false,
  subSection: controlledSubSection,
  onSubSectionChange,
  onNavigateToBankMaster = () => {},
  isAr = true,
}) {
  const canEditFacilities = Boolean(canEditConfig || canManageFacilityPrograms);
  const canEditBooks = Boolean(canEditConfig || canManageChequeBooks);
  const [localSubSection, setLocalSubSection] = useState(() => {
    if (canEditConfig) return 'accounts';
    if (canManageFacilityPrograms) return 'facilities';
    if (canManageChequeBooks) return 'cheque_books';
    return 'accounts';
  }); // 'accounts' | 'rules' | 'cheque_books' | 'counterparties'
  const subSection = controlledSubSection !== undefined ? controlledSubSection : localSubSection;
  const setSubSection = onSubSectionChange || setLocalSubSection;
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Section 1: Opening Balance Edits & Seed Modal
  const [openingDrafts, setOpeningDrafts] = useState({});
  const [savingAccountId, setSavingAccountId] = useState(null);
  const [seedModalOpen, setSeedModalOpen] = useState(false);

  // Section 2: Fee Rules & Simulator
  const [ruleScope, setRuleScope] = useState('bank'); // 'bank' | 'account'
  const [selectedBankCode, setSelectedBankCode] = useState('QNB');
  const [newBankGroupCode, setNewBankGroupCode] = useState('');
  const [isAddingBankGroup, setIsAddingBankGroup] = useState(false);
  const [selectedOverrideAccountId, setSelectedOverrideAccountId] = useState('');
  const [isSavingRules, setIsSavingRules] = useState(false);

  const [simAccountId, setSimAccountId] = useState('');
  const [simTranxType, setSimTranxType] = useState('cheque_in');
  const [simCounterparty, setSimCounterparty] = useState('HSBC');
  const [simAmount, setSimAmount] = useState('25000');
  const [simPostingDate, setSimPostingDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Section 3: Cheque Books
  const [bookForm, setBookForm] = useState({
    accountId: '',
    fromSerial: '',
    toSerial: '',
    notes: '',
  });
  const [isSavingBooks, setIsSavingBooks] = useState(false);

  // Section 4: Counterparty Banks
  const [cpForm, setCpForm] = useState({ code: '', nameAr: '', nameEn: '' });
  const [isSavingCp, setIsSavingCp] = useState(false);

  const showToast = (msg) => {
    setToastMsg(msg);
    setErrorMsg('');
    setTimeout(() => setToastMsg(''), 4000);
  };

  const counterpartyBanks = Array.isArray(bankConfig.counterpartyBanks) ? bankConfig.counterpartyBanks : [];
  const chequeBookRanges = Array.isArray(bankConfig.chequeBookRanges) ? bankConfig.chequeBookRanges : [];

  const availableBankGroups = useMemo(() => {
    const set = new Set(BANK_INSTITUTION_OPTIONS.filter((b) => b.code !== 'OTHER').map((b) => b.code));
    banksList.forEach((b) => {
      const grp = inferBankGroup(b);
      if (grp && grp !== 'OTHER') set.add(grp);
    });
    Object.keys(bankConfig.bankRules || {}).forEach((k) => set.add(k));
    return Array.from(set);
  }, [banksList, bankConfig.bankRules]);

  const chequeCapableAccounts = useMemo(() => {
    return banksList.filter(
      (b) => b.chequeBookEnabled || ((b.accountType || 'current') === 'current' && !b.isCps)
    );
  }, [banksList]);

  const persistBankConfigPatch = async (patch) => {
    const nowIso = new Date().toISOString();
    await setDoc(
      doc(db, 'system_config', 'bank_configuration'),
      {
        id: 'bank_configuration',
        ...patch,
        updatedAt: nowIso,
        updatedBy: currentUser?.id || 'admin',
      },
      { merge: true }
    );
  };

  // Handler 1: Save Opening Balance on `corporate_banks`
  const handleSaveOpeningBalance = async (bank) => {
    if (!canEditConfig) return;
    const draft = openingDrafts[bank.id] || {};
    const nextOpening = draft.openingBalance !== undefined
      ? (Number(draft.openingBalance) || 0)
      : (Number(bank.openingBalance) || 0);
    const nextDate = draft.openingBalanceDate !== undefined
      ? draft.openingBalanceDate
      : (bank.openingBalanceDate || '2025-01-01');

    setSavingAccountId(bank.id);
    try {
      const payload = {
        openingBalance: nextOpening,
        openingBalanceDate: nextDate,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.id || 'admin',
      };
      if (typeof bank.currentBalance !== 'number' || Number(bank.currentBalance) === Number(bank.openingBalance || 0)) {
        payload.currentBalance = nextOpening;
      }
      await setDoc(doc(db, 'corporate_banks', bank.id), payload, { merge: true });
      setOpeningDrafts((prev) => {
        const next = { ...prev };
        delete next[bank.id];
        return next;
      });
      showToast(isAr ? `تم حفظ الرصيد الافتتاحي لحساب ${bank.id} ✓` : `Saved opening balance for ${bank.id} ✓`);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save opening balance');
    } finally {
      setSavingAccountId(null);
    }
  };

  // Handler 2: Complete BANKS 25-26 Customized Import
  const handleSeedCompleted = (res) => {
    showToast(
      isAr
        ? `تم الاستيراد: +${res.accountsCreated} جديد، ${res.accountsUpdated} محدث، ${res.accountsSkipped} تم الإبقاء عليه`
        : `Import complete: +${res.accountsCreated} created, ${res.accountsUpdated} updated, ${res.accountsSkipped} kept`
    );
  };

  // Handler 3: Save Rules (Bank or Account Override)
  const activeRuleAccount = useMemo(() => {
    const id = selectedOverrideAccountId || banksList[0]?.id || '';
    return banksList.find((b) => b.id === id) || null;
  }, [banksList, selectedOverrideAccountId]);

  const currentRuleMap = useMemo(() => {
    if (ruleScope === 'account' && activeRuleAccount) {
      return bankConfig?.accountRuleOverrides?.[activeRuleAccount.id] || {};
    }
    return bankConfig?.bankRules?.[selectedBankCode] || {};
  }, [ruleScope, activeRuleAccount, selectedBankCode, bankConfig]);

  const handleUpdateRuleForTranx = async (tranxId, nextGroup) => {
    if (!canEditConfig) return;
    setIsSavingRules(true);
    try {
      if (ruleScope === 'account' && activeRuleAccount) {
        const existingOverrides = bankConfig?.accountRuleOverrides || {};
        const nextOverrides = {
          ...existingOverrides,
          [activeRuleAccount.id]: {
            ...(existingOverrides[activeRuleAccount.id] || {}),
            [tranxId]: nextGroup,
          },
        };
        await persistBankConfigPatch({ accountRuleOverrides: nextOverrides });
      } else {
        const existingBankRules = bankConfig?.bankRules || {};
        const nextBankRules = {
          ...existingBankRules,
          [selectedBankCode]: {
            ...(existingBankRules[selectedBankCode] || {}),
            [tranxId]: nextGroup,
          },
        };
        await persistBankConfigPatch({ bankRules: nextBankRules });
      }
      showToast(isAr ? 'تم تحديث القاعدة السحابية ✓' : 'Rule updated ✓');
    } catch (err) {
      setErrorMsg(err.message || 'Failed saving rule');
    } finally {
      setIsSavingRules(false);
    }
  };

  const handleClearAccountOverrides = async () => {
    if (!canEditConfig || !activeRuleAccount) return;
    setIsSavingRules(true);
    try {
      const nextOverrides = { ...(bankConfig?.accountRuleOverrides || {}) };
      delete nextOverrides[activeRuleAccount.id];
      await persistBankConfigPatch({ accountRuleOverrides: nextOverrides });
      showToast(isAr ? 'تم مسح استثناءات الحساب والرجوع لقواعد البنك ✓' : 'Account overrides cleared ✓');
    } catch (err) {
      setErrorMsg(err.message || 'Failed clearing overrides');
    } finally {
      setIsSavingRules(false);
    }
  };

  // Live Rule Simulator Calculation
  const simAccount = useMemo(
    () => banksList.find((b) => b.id === (simAccountId || banksList[0]?.id)) || banksList[0] || null,
    [banksList, simAccountId]
  );

  const simResult = useMemo(() => {
    if (!simAccount) return null;
    return resolveTransactionRuleDefaults({
      account: simAccount,
      bankConfig,
      tranxType: simTranxType,
      amount: Number(simAmount) || 0,
      counterpartyBankCode: simCounterparty,
      postingDate: simPostingDate,
    });
  }, [simAccount, bankConfig, simTranxType, simAmount, simCounterparty, simPostingDate]);

  // Handler 4: Cheque Book Ranges
  const handleAddChequeBook = async (e) => {
    e.preventDefault();
    if (!canEditBooks) return;
    const acc = banksList.find((b) => b.id === bookForm.accountId);
    if (!acc) {
      setErrorMsg(isAr ? 'يرجى اختيار الحساب البنكي' : 'Select a bank account');
      return;
    }
    const fromSerial = parseInt(bookForm.fromSerial, 10);
    const toSerial = parseInt(bookForm.toSerial, 10);
    const candidate = {
      id: `CHQB-${Date.now().toString().slice(-6)}`,
      bankGroup: inferBankGroup(acc),
      accountId: acc.id,
      accountLabel: acc.accountLabel || acc.bankNameEn || acc.bankNameAr,
      fromSerial,
      toSerial,
      isActive: true,
      notes: bookForm.notes.trim(),
      createdAt: new Date().toISOString(),
    };

    const overlapCheck = checkChequeRangeOverlap(chequeBookRanges, candidate);
    if (overlapCheck.error === 'invalid_range') {
      setErrorMsg(isAr ? 'نطاق المسلسل غير صحيح (يجب أن يكون "من" أصغر من أو يساوي "إلى")' : 'Invalid serial range (From must be <= To)');
      return;
    }
    if (overlapCheck.error === 'overlap') {
      setErrorMsg(
        isAr
          ? `يتعارض النطاق مع الدفتر (${overlapCheck.conflict.fromSerial} - ${overlapCheck.conflict.toSerial}) على نفس الحساب.`
          : `Range overlaps existing book (${overlapCheck.conflict.fromSerial} - ${overlapCheck.conflict.toSerial}) on this account.`
      );
      return;
    }

    setIsSavingBooks(true);
    try {
      await persistBankConfigPatch({
        chequeBookRanges: [...chequeBookRanges, candidate],
      });
      setBookForm({ accountId: '', fromSerial: '', toSerial: '', notes: '' });
      showToast(isAr ? 'تم تسجيل دفتر الشيكات بنجاح ✓' : 'Cheque book range registered ✓');
    } catch (err) {
      setErrorMsg(err.message || 'Failed saving cheque book');
    } finally {
      setIsSavingBooks(false);
    }
  };

  const handleToggleChequeBook = async (bookId) => {
    if (!canEditBooks) return;
    const nextBooks = chequeBookRanges.map((b) =>
      b.id === bookId ? { ...b, isActive: !b.isActive } : b
    );
    await persistBankConfigPatch({ chequeBookRanges: nextBooks });
  };

  const handleDeleteChequeBook = async (bookId) => {
    if (!canEditBooks) return;
    const nextBooks = chequeBookRanges.filter((b) => b.id !== bookId);
    await persistBankConfigPatch({ chequeBookRanges: nextBooks });
    showToast(isAr ? 'تم حذف الدفتر' : 'Cheque book removed');
  };

  // Handler 5: Counterparty Banks
  const handleAddCounterparty = async (e) => {
    e.preventDefault();
    if (!canEditConfig) return;
    const cleanCode = normalizeBankCode(cpForm.code);
    if (!cleanCode || !cpForm.nameAr.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال كود واسم البنك' : 'Code and Arabic name required');
      return;
    }
    if (counterpartyBanks.some((c) => normalizeBankCode(c.code) === cleanCode)) {
      setErrorMsg(isAr ? 'كود البنك موجود مسبقاً' : 'Bank code already exists');
      return;
    }
    setIsSavingCp(true);
    try {
      const next = [
        ...counterpartyBanks,
        {
          id: `CP-${cleanCode}`,
          code: cleanCode,
          nameAr: cpForm.nameAr.trim(),
          nameEn: cpForm.nameEn.trim() || cpForm.nameAr.trim(),
          isActive: true,
        },
      ];
      await persistBankConfigPatch({ counterpartyBanks: next });
      setCpForm({ code: '', nameAr: '', nameEn: '' });
      showToast(isAr ? 'تم إضافة البنك لقائمة البنوك الأخرى ✓' : 'Counterparty bank added ✓');
    } catch (err) {
      setErrorMsg(err.message || 'Failed adding counterparty bank');
    } finally {
      setIsSavingCp(false);
    }
  };

  const handleToggleCounterparty = async (cpId) => {
    if (!canEditConfig) return;
    const next = counterpartyBanks.map((c) =>
      c.id === cpId ? { ...c, isActive: c.isActive === false } : c
    );
    await persistBankConfigPatch({ counterpartyBanks: next });
  };

  const SUB_TABS = [
    ...(canEditConfig
      ? [
          { id: 'accounts', labelAr: 'الحسابات والأرصدة الافتتاحية', labelEn: 'Accounts & Opening Balances', icon: Landmark },
          { id: 'branding', labelAr: 'الشعارات والألوان', labelEn: 'Logos & Color Schemes', icon: Palette },
        ]
      : []),
    ...(canEditFacilities
      ? [{ id: 'facilities', labelAr: 'التسهيلات والصناديق', labelEn: 'Facilities and Funds', icon: Sparkles }]
      : []),
    ...(canEditConfig
      ? [{ id: 'rules', labelAr: 'قواعد العمولات وأيام التسوية', labelEn: 'Fee & Clearing Rules', icon: SlidersHorizontal }]
      : []),
    ...(canEditBooks
      ? [{ id: 'cheque_books', labelAr: 'دفاتر ومسلسلات الشيكات', labelEn: 'Cheque Book Serials', icon: BookOpen }]
      : []),
    ...(canEditConfig
      ? [{ id: 'counterparties', labelAr: 'دليل البنوك الأخرى', labelEn: 'Counterparty Banks', icon: Building2 }]
      : []),
  ];

  return (
    <div className="space-y-5">
      {/* Feedback Banners */}
      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-900 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl text-rose-900 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Level-2 Folder-Style Config Subtabs & Merged Content Card */}
      <div>
        <FolderTabs
          size="sm"
          ariaLabel={isAr ? 'أقسام تهيئة البنوك' : 'Bank Configuration Sections'}
          activeId={subSection}
          onChange={setSubSection}
          tabs={SUB_TABS.map((t) => ({
            id: t.id,
            icon: t.icon,
            label: isAr ? t.labelAr : t.labelEn,
          }))}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-5 relative z-10">

      {/* SECTION 1: Accounts, Opening Balances & BANKS 25-26 Seed */}
      {subSection === 'accounts' && (
        <div className="space-y-4">
          <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 max-w-2xl">
              <h4 className="text-xs sm:text-sm font-extrabold text-blue-950">
                {isAr
                  ? 'سجل البيانات الأساسية هو المصدر الوحيد المعتمد للحسابات (SSOT)'
                  : 'Master Data → Bank Accounts Master is the Account SSOT'}
              </h4>
              <p className="text-[11px] text-blue-800/80 leading-relaxed">
                {isAr
                  ? 'لإضافة حساب بنكي جديد أو تعديل الآيبان وطبيعة الحساب (جاري، توفير، سحب على المكشوف، استثمار، قرض)، استخدم شاشة البيانات الأساسية. يمكنك هنا ضبط الأرصدة الافتتاحية وتاريخها أو استيراد الـ ٢٥ حساباً من شيت BANKS 25-26.'
                  : 'Create/edit accounts, IBANs, and account natures (Current, Saving, Overdraft, Investment, Loan) in Master Data. Configure opening balances here or seed the 25 accounts from BANKS 25-26.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canOpenMasterData && (
                <button
                  type="button"
                  onClick={onNavigateToBankMaster}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{isAr ? 'إدارة الحسابات في البيانات الأساسية' : 'Manage in Master Data'}</span>
                </button>
              )}

              {canEditConfig && (
                <button
                  type="button"
                  onClick={() => setSeedModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-bold shadow-2xs transition cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isAr ? 'استيراد وتأسيس ٢٥ حساباً (BANKS 25-26)' : 'Seed 25 Accounts (BANKS 25-26)'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Opening Balances Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                    <th className="p-3 text-start">{isAr ? 'الكود' : 'Code'}</th>
                    <th className="p-3 text-start">{isAr ? 'البنك / الحساب' : 'Account'}</th>
                    <th className="p-3 text-start">{isAr ? 'الطبيعة' : 'Nature'}</th>
                    <th className="p-3 text-start">{isAr ? 'رقم الحساب' : 'Account #'}</th>
                    <th className="p-3 text-start">{isAr ? 'الرصيد الافتتاحي' : 'Opening Balance'}</th>
                    <th className="p-3 text-start">{isAr ? 'تاريخ الافتتاح' : 'As-Of Date'}</th>
                    {canEditConfig && <th className="p-3 text-center">{isAr ? 'حفظ' : 'Save'}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {banksList.length === 0 ? (
                    <tr>
                      <td colSpan={canEditConfig ? 7 : 6} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد حسابات بنكية مسجلة بعد.' : 'No bank accounts configured yet.'}
                          subtitle={
                            isAr
                              ? 'استخدم زر الاستيراد أعلاه أو أضف حساباً من البيانات الأساسية.'
                              : 'Use the Seed button above or add accounts from Master Data.'
                          }
                        />
                      </td>
                    </tr>
                  ) : (
                    banksList.map((bank) => {
                      const natureMeta = BANK_NATURE_MAP[bank.accountType || 'current'] || BANK_NATURE_MAP.current;
                      const draft = openingDrafts[bank.id] || {};
                      const obVal = draft.openingBalance !== undefined ? draft.openingBalance : String(bank.openingBalance ?? 0);
                      const odVal = draft.openingBalanceDate !== undefined ? draft.openingBalanceDate : (bank.openingBalanceDate || '2025-01-01');
                      const isDirty = draft.openingBalance !== undefined || draft.openingBalanceDate !== undefined;

                      return (
                        <tr key={bank.id} className="hover:bg-slate-50/70">
                          <td className="p-3 font-mono font-bold text-slate-500">{bank.id}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              <BankGroupAvatar bankGroup={inferBankGroup(bank)} bankConfig={bankConfig} size="sm" />
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900">{getAccountDisplayName(bank, isAr)}</div>
                                <div className="text-[10px] text-slate-500">{resolveBankInstitutionLabel(inferBankGroup(bank), bankConfig, isAr)} • {bank.currency || 'EGP'}</div>
                              </div>
                            </div>
                          </td>
                          <td className="p-3">
                            <span className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold ${natureMeta.badgeClass}`}>
                              {isAr ? natureMeta.labelAr : natureMeta.labelEn}
                            </span>
                            {bank.isCps && (
                              <span className="ms-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-black">
                                CPS
                              </span>
                            )}
                          </td>
                          <td className="p-3 font-mono text-[11px] font-bold text-slate-700">{bank.accountNumber}</td>
                          <td className="p-3">
                            <input
                              type="number"
                              placeholder="0"
                              step="0.01"
                              disabled={!canEditConfig}
                              value={obVal}
                              onChange={(e) =>
                                setOpeningDrafts((prev) => ({
                                  ...prev,
                                  [bank.id]: { ...prev[bank.id], openingBalance: e.target.value },
                                }))
                              }
                              className="w-32 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono font-bold text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                            />
                          </td>
                          <td className="p-3">
                            <input
                              type="date"
                              disabled={!canEditConfig}
                              value={odVal}
                              onChange={(e) =>
                                setOpeningDrafts((prev) => ({
                                  ...prev,
                                  [bank.id]: { ...prev[bank.id], openingBalanceDate: e.target.value },
                                }))
                              }
                              className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] text-slate-700 disabled:opacity-60"
                            />
                          </td>
                          {canEditConfig && (
                            <td className="p-3 text-center">
                              <button
                                type="button"
                                disabled={!isDirty || savingAccountId === bank.id}
                                onClick={() => handleSaveOpeningBalance(bank)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-35 text-white text-[11px] font-bold transition cursor-pointer"
                              >
                                <Save className="h-3.5 w-3.5" />
                                <span>{isAr ? 'حفظ' : 'Save'}</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 1.5: Bank Group Logos & Color Schemes */}
      {subSection === 'branding' && (
        <BankBrandingSection
          availableBankGroups={availableBankGroups}
          bankConfig={bankConfig}
          canEditConfig={canEditConfig}
          onSaveBrandsMap={(nextBrands) => persistBankConfigPatch({ bankBrands: nextBrands })}
          onToast={showToast}
          onError={(msg) => setErrorMsg(msg)}
          isAr={isAr}
        />
      )}

      {/* SECTION 1.75: Facilities and Funds (CBE Programs & Daily NAV AI Provider) */}
      {subSection === 'facilities' && (
        <FacilitiesAndFundsConfigSection
          customPrograms={bankConfig?.facilityPrograms || []}
          onSaveProgramsCatalog={(nextPrograms) => persistBankConfigPatch({ facilityPrograms: nextPrograms })}
          canEditConfig={canEditFacilities}
          isGeneralAdmin={Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin')}
          onToast={showToast}
          onError={(msg) => setErrorMsg(msg)}
          isAr={isAr}
        />
      )}

      {/* SECTION 2: Bank & Account Fee / Clearing Rules + Rule Simulator */}
      {subSection === 'rules' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setRuleScope('bank')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    ruleScope === 'bank' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  {isAr ? 'قواعد البنك القياسية' : 'Bank Institution Rules'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRuleScope('account');
                    if (!selectedOverrideAccountId && banksList[0]?.id) {
                      setSelectedOverrideAccountId(banksList[0].id);
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    ruleScope === 'account' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  {isAr ? 'تخصيص لحساب محدد' : 'Account-Level Override'}
                </button>
              </div>

              {ruleScope === 'bank' ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    value={selectedBankCode}
                    onChange={(e) => setSelectedBankCode(e.target.value)}
                    className="px-3 py-2 bg-blue-50 border border-blue-200 rounded-xl text-xs font-black text-blue-900 cursor-pointer"
                  >
                    {availableBankGroups.map((code) => (
                      <option key={code} value={code}>
                        {resolveBankInstitutionLabel(code, bankConfig, isAr)} ({code})
                      </option>
                    ))}
                  </select>
                  {canEditConfig && (
                    isAddingBankGroup ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          maxLength={20}
                          value={newBankGroupCode}
                          onChange={(e) => setNewBankGroupCode(e.target.value.toUpperCase())}
                          placeholder={isAr ? 'كود البنك (FAB)' : 'Code (e.g. FAB)'}
                          className="w-28 px-2.5 py-1.5 bg-white border border-blue-300 rounded-xl text-xs font-mono font-bold uppercase"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const clean = normalizeBankCode(newBankGroupCode);
                            if (!clean) return;
                            const nextRules = {
                              ...(bankConfig?.bankRules || {}),
                              [clean]: bankConfig?.bankRules?.[clean] || {},
                            };
                            await persistBankConfigPatch({ bankRules: nextRules });
                            setSelectedBankCode(clean);
                            setNewBankGroupCode('');
                            setIsAddingBankGroup(false);
                            showToast(isAr ? `تمت إضافة مؤسسة ${clean} ✓` : `Bank group ${clean} added ✓`);
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {isAr ? 'حفظ' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsAddingBankGroup(false); setNewBankGroupCode(''); }}
                          className="px-2 py-1.5 rounded-xl bg-slate-100 text-slate-600 text-[11px] font-bold cursor-pointer"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsAddingBankGroup(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 text-[11px] font-bold cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isAr ? 'إضافة بنك جديد' : 'New Bank Group'}</span>
                      </button>
                    )
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="min-w-[230px]">
                    <AdaptiveSelect
                      options={banksList.map((acc) => ({
                        value: acc.id,
                        label: getAccountDisplayName(acc, isAr),
                        sublabel: resolveBankInstitutionLabel(inferBankGroup(acc), bankConfig, isAr),
                      }))}
                      value={activeRuleAccount?.id || ''}
                      onChange={(val) => setSelectedOverrideAccountId(val)}
                      placeholder={isAr ? 'اختر الحساب...' : 'Select account...'}
                      isAr={isAr}
                      className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-950 cursor-pointer max-w-xs"
                    />
                  </div>
                  {canEditConfig && activeRuleAccount && bankConfig?.accountRuleOverrides?.[activeRuleAccount.id] && (
                    <button
                      type="button"
                      disabled={isSavingRules}
                      onClick={handleClearAccountOverrides}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{isAr ? 'إلغاء استثناء الحساب' : 'Clear Account Overrides'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {isSavingRules && (
              <span className="text-[11px] font-bold text-emerald-700">
                {isAr ? 'جاري المزامنة السحابية...' : 'Syncing rules...'}
              </span>
            )}
          </div>

          <div className="space-y-3">
            {BANK_TRANX_TYPES.map((tranxMeta) => (
              <BankFeeRuleEditorRow
                key={tranxMeta.id}
                tranxMeta={tranxMeta}
                ruleGroup={currentRuleMap[tranxMeta.id] || {}}
                counterpartyBanks={counterpartyBanks}
                ownBankCode={ruleScope === 'account' && activeRuleAccount ? inferBankGroup(activeRuleAccount) : selectedBankCode}
                disabled={!canEditConfig}
                isAr={isAr}
                onUpdateRuleGroup={(nextGroup) => handleUpdateRuleForTranx(tranxMeta.id, nextGroup)}
              />
            ))}
          </div>

          {/* Live 3-Date & Fee Simulator */}
          <div className="bg-slate-50 border border-slate-200 text-slate-900 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-brand-600 shrink-0" />
              <h4 className="text-xs sm:text-sm font-black text-slate-900">
                {isAr ? 'محاكي اختبار العمولة وتاريخ الاستحقاق المتوقع (3 Dates & Rule Tester)' : 'Live Fee & Expected Value Date Simulator'}
              </h4>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'الحساب:' : 'Account:'}</label>
                <AdaptiveSelect
                  options={banksList.map((b) => ({
                    value: b.id,
                    label: getAccountDisplayName(b, isAr),
                    sublabel: resolveBankInstitutionLabel(inferBankGroup(b), bankConfig, isAr),
                  }))}
                  value={simAccount?.id || ''}
                  onChange={(val) => setSimAccountId(val)}
                  placeholder={isAr ? 'اختر الحساب...' : 'Select account...'}
                  isAr={isAr}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'نوع الحركة:' : 'Tranx Type:'}</label>
                <select
                  value={simTranxType}
                  onChange={(e) => setSimTranxType(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-brand-500 focus:outline-none"
                >
                  {BANK_TRANX_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'بنك الطرف الآخر:' : 'Counterparty Bank:'}</label>
                <AdaptiveSelect
                  options={[
                    { value: '', label: isAr ? 'نفس البنك / بدون' : 'Same Bank / None' },
                    ...counterpartyBanks.map((c) => ({
                      value: c.code,
                      label: isAr ? (c.nameAr || c.nameEn || c.code) : (c.nameEn || c.nameAr || c.code),
                      sublabel: c.code,
                    })),
                  ]}
                  value={simCounterparty}
                  onChange={(val) => setSimCounterparty(val)}
                  placeholder={isAr ? 'نفس البنك / بدون' : 'Same Bank / None'}
                  isAr={isAr}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'المبلغ:' : 'Amount:'}</label>
                <input
                  type="number"
                  value={simAmount}
                  onChange={(e) => setSimAmount(e.target.value)}
                  placeholder="0"
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'تاريخ التنفيذ (Posting):' : 'Posting Date:'}</label>
                <input
                  type="date"
                  value={simPostingDate}
                  onChange={(e) => setSimPostingDate(e.target.value)}
                  className="w-full px-2 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>
            </div>

            {simResult && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200 text-xs">
                <div className="bg-white border border-slate-200 p-2.5 rounded-xl">
                  <span className="text-[10px] text-slate-500 block">{isAr ? 'العمولة البنكية المحسوبة' : 'Computed Bank Fee'}</span>
                  <span className="text-sm font-mono font-black text-amber-700">
                    {simResult.feeAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 p-2.5 rounded-xl">
                  <span className="text-[10px] text-slate-500 block">{isAr ? 'أيام التسوية' : 'Clearing Offset'}</span>
                  <span className="text-sm font-mono font-black text-brand-700">
                    +{simResult.clearingDays} {simResult.dayMode === 'working_days' ? (isAr ? 'أيام عمل' : 'work days') : (isAr ? 'يوم تقويمي' : 'cal days')}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 p-2.5 rounded-xl">
                  <span className="text-[10px] text-slate-500 block">{isAr ? 'تاريخ التفعيل المتوقع (Expected)' : 'Expected Value Date'}</span>
                  <span className="text-sm font-mono font-black text-emerald-700">{simResult.expectedValueDate}</span>
                </div>
                <div className="bg-white border border-slate-200 p-2.5 rounded-xl">
                  <span className="text-[10px] text-slate-500 block">{isAr ? 'مصدر القاعدة المطبق' : 'Matched Rule Level'}</span>
                  <span className="text-xs font-mono font-bold text-slate-800">{simResult.ruleSource}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 3: Cheque Book Serial Ranges */}
      {subSection === 'cheque_books' && (
        <div className="space-y-4">
          {canEditBooks && (
            <form onSubmit={handleAddChequeBook} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <h4 className="text-xs font-extrabold text-slate-800">
                {isAr ? 'تسجيل دفتر شيكات جديد (Bank Serials Range)' : 'Register Cheque Book Serial Range'}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'الحساب البنكي:' : 'Bank Account:'} *</label>
                  <AdaptiveSelect
                    required
                    options={[
                      { value: '', label: isAr ? 'اختر حساباً يدعم الشيكات...' : 'Select cheque-enabled account...' },
                      ...chequeCapableAccounts.map((acc) => ({
                        value: acc.id,
                        label: getAccountDisplayName(acc, isAr),
                        sublabel: acc.accountNumber || '',
                      })),
                    ]}
                    value={bookForm.accountId}
                    onChange={(val) => setBookForm((p) => ({ ...p, accountId: val }))}
                    placeholder={isAr ? 'اختر حساباً يدعم الشيكات...' : 'Select cheque-enabled account...'}
                    isAr={isAr}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'من مسلسل:' : 'From Serial:'} *</label>
                  <input
                    type="number"
                    required
                    value={bookForm.fromSerial}
                    onChange={(e) => setBookForm((p) => ({ ...p, fromSerial: e.target.value }))}
                    placeholder="68096944"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'إلى مسلسل:' : 'To Serial:'} *</label>
                  <input
                    type="number"
                    required
                    value={bookForm.toSerial}
                    onChange={(e) => setBookForm((p) => ({ ...p, toSerial: e.target.value }))}
                    placeholder="68097043"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={isSavingBooks}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl transition cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{isAr ? 'إضافة الدفتر' : 'Add Book'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                    <th className="p-3 text-start">{isAr ? 'البنك / الحساب' : 'Account'}</th>
                    <th className="p-3 text-start">{isAr ? 'من مسلسل' : 'From Serial'}</th>
                    <th className="p-3 text-start">{isAr ? 'إلى مسلسل' : 'To Serial'}</th>
                    <th className="p-3 text-start">{isAr ? 'عدد الأوراق' : 'Total Leaves'}</th>
                    <th className="p-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                    {canEditBooks && <th className="p-3 text-center">{isAr ? 'إجراء' : 'Action'}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {chequeBookRanges.length === 0 ? (
                    <tr>
                      <td colSpan={canEditBooks ? 6 : 5} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد دفاتر شيكات مسجلة بعد.' : 'No cheque book ranges registered yet.'}
                        />
                      </td>
                    </tr>
                  ) : (
                    chequeBookRanges.map((book) => {
                      const leaves = Math.max(0, Number(book.toSerial) - Number(book.fromSerial) + 1);
                      const matchedAcc = banksList.find((a) => a.id === book.accountId);
                      return (
                        <tr key={book.id} className="hover:bg-slate-50/70">
                          <td className="p-3">
                            <div className="font-bold text-slate-900">
                              {matchedAcc ? getAccountDisplayName(matchedAcc, isAr) : (book.accountLabel || book.accountId)}
                            </div>
                            <span className="font-mono text-[10px] text-slate-500">{book.bankGroup}</span>
                          </td>
                          <td className="p-3 font-mono font-bold text-slate-800">{book.fromSerial}</td>
                          <td className="p-3 font-mono font-bold text-slate-800">{book.toSerial}</td>
                          <td className="p-3 font-mono font-bold text-blue-700">{leaves}</td>
                          <td className="p-3">
                            <button
                              type="button"
                              disabled={!canEditBooks}
                              onClick={() => handleToggleChequeBook(book.id)}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition ${
                                book.isActive !== false
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              {book.isActive !== false ? (isAr ? 'نشط' : 'Active') : (isAr ? 'منتهي / موقوف' : 'Inactive')}
                            </button>
                          </td>
                          {canEditBooks && (
                            <td className="p-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteChequeBook(book.id)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                                title={isAr ? 'حذف الدفتر' : 'Delete Book'}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: Counterparty Banks Directory */}
      {subSection === 'counterparties' && (
        <div className="space-y-4">
          {canEditConfig && (
            <form onSubmit={handleAddCounterparty} className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'كود البنك:' : 'Bank Code:'} *</label>
                <input
                  type="text"
                  required
                  value={cpForm.code}
                  onChange={(e) => setCpForm((p) => ({ ...p, code: e.target.value }))}
                  placeholder="HSBC / FAB / SAIB"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold uppercase"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'الاسم بالعربية:' : 'Arabic Name:'} *</label>
                <input
                  type="text"
                  required
                  value={cpForm.nameAr}
                  onChange={(e) => setCpForm((p) => ({ ...p, nameAr: e.target.value }))}
                  placeholder="HSBC مصر"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? 'الاسم بالإنجليزية:' : 'English Name:'}</label>
                <input
                  type="text"
                  value={cpForm.nameEn}
                  onChange={(e) => setCpForm((p) => ({ ...p, nameEn: e.target.value }))}
                  placeholder="HSBC Egypt"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={isSavingCp}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl transition cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{isAr ? 'إضافة بنك' : 'Add Bank'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {counterpartyBanks.map((cp) => (
              <div
                key={cp.id}
                className="bg-white border border-slate-200 rounded-2xl p-3 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <BankGroupAvatar bankGroup={cp.code} bankConfig={bankConfig} size="sm" />
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-slate-900 truncate">{isAr ? cp.nameAr : cp.nameEn}</div>
                    <div className="font-mono text-[10px] text-slate-500">{cp.code}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canEditConfig}
                  onClick={() => handleToggleCounterparty(cp.id)}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    cp.isActive !== false
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}
                >
                  {cp.isActive !== false ? (isAr ? 'نشط' : 'Active') : (isAr ? 'معطل' : 'Disabled')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
        </div>
      </div>

      {/* Customizable BANKS 25-26 Import Modal */}
      {seedModalOpen && (
        <BankSeedImportModal
          isOpen={seedModalOpen}
          onClose={() => setSeedModalOpen(false)}
          existingBanks={banksList}
          existingConfig={bankConfig}
          currentUser={currentUser}
          onSeedComplete={handleSeedCompleted}
          onError={(msg) => setErrorMsg(msg)}
          isAr={isAr}
        />
      )}
    </div>
  );
}

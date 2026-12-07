import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Landmark,
  Plus,
  Search,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Building2,
  CreditCard,
  FileSpreadsheet,
  Globe,
  Save,
  X,
  Copy,
  Check
} from 'lucide-react';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import {
  BANK_ACCOUNT_NATURES,
  BANK_NATURE_MAP,
  BANK_INSTITUTION_OPTIONS,
  inferBankGroup,
  resolveBankGroupBrand,
  getAccountBookBalance,
  getAccountFacilityMetrics
} from '../utils/bankEngine.js';
import BankGroupAvatar from './banks/BankGroupAvatar.jsx';
import SearchableSelect from './SearchableSelect.jsx';
import AdaptiveSelect from './banks/AdaptiveSelect.jsx';

const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP'];

const buildEmptyBankForm = (code = '') => ({
  isOpen: false,
  isEdit: false,
  id: code,
  code,
  bankGroup: 'QNB',
  accountLabel: '',
  bankNameAr: '',
  bankNameEn: '',
  accountNumber: '',
  iban: '',
  swiftCode: '',
  branchName: '',
  branchAddress: '',
  currency: 'EGP',
  accountType: 'current',
  isCps: false,
  chequeBookEnabled: true,
  creditLimit: '',
  interestRate: '',
  annualInterestRate: '',
  interestFrequency: 'monthly',
  expiryDate: '',
  fundName: '',
  unitBased: false,
  currentUnitPrice: '',
  heldUnits: '',
  expectedYieldRate: '',
  loanPrincipal: '',
  installmentAmount: '',
  totalInstallments: '',
  loanStartDate: '',
  maturityDate: '',
  openingBalance: '0',
  openingBalanceDate: '2025-01-01',
  glAccountCode: '',
  signatories: [],
  isActive: true
});

export default function BankAccountsMaster({ currentUser = {}, permissions = {} }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const bankActions = permissions?.actions?.bank_accounts || {};
  const canCreate = isGeneralAdmin || Boolean(bankActions.canCreate);
  const canEdit = isGeneralAdmin || Boolean(bankActions.canEdit);
  const canDelete = isGeneralAdmin || Boolean(bankActions.canDelete);

  const [banksList, setBanksList] = useState([]);
  const [bankConfig, setBankConfig] = useState({});
  const [accountsList, setAccountsList] = useState([]);
  const [isCustomBankGroup, setIsCustomBankGroup] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCurrencyFilter, setSelectedCurrencyFilter] = useState('all');
  const [selectedNatureFilter, setSelectedNatureFilter] = useState('all');
  const [selectedGroupFilter, setSelectedGroupFilter] = useState('all');
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  // Bank Account Modal State
  const [bankModal, setBankModal] = useState(() => buildEmptyBankForm(''));
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 1. Live Subscriptions
  useEffect(() => {
    const unsubBanks = onSnapshot(collection(db, 'corporate_banks'), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((d) => !d.isDeleted);
      list.sort((a, b) => (a.code || a.id).localeCompare(b.code || b.id));
      setBanksList(list);
    });

    const unsubConfig = onSnapshot(doc(db, 'system_config', 'bank_configuration'), (snap) => {
      if (snap.exists()) {
        setBankConfig(snap.data() || {});
      }
    });

    const unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => !a.isDeleted);
      list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
      setAccountsList(list);
    });

    return () => {
      unsubBanks();
      unsubConfig();
      unsubCoa();
    };
  }, []);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  const handleCopyText = (text, id) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Open Modal for Create
  const handleOpenCreate = () => {
    const existingNums = banksList
      .map((b) => Number(String(b.id || '').replace(/\D+/g, '')))
      .filter((n) => Number.isFinite(n) && n > 0);
    const nextNum = Math.max(banksList.length, ...existingNums, 0) + 1;
    const nextCode = `BANK-${String(nextNum).padStart(2, '0')}`;
    setErrorMsg('');
    setIsCustomBankGroup(false);
    setBankModal({
      ...buildEmptyBankForm(nextCode),
      isOpen: true,
      isEdit: false,
    });
  };

  // Open Modal for Edit
  const handleOpenEdit = (bank) => {
    const resolvedGroup = inferBankGroup(bank);
    const knownCodes = new Set([
      ...BANK_INSTITUTION_OPTIONS.map((i) => i.code),
      ...bankGroupsAvailable,
    ]);
    setIsCustomBankGroup(Boolean(resolvedGroup) && !knownCodes.has(resolvedGroup));
    setErrorMsg('');
    setBankModal({
      ...buildEmptyBankForm(bank.id),
      isOpen: true,
      isEdit: true,
      id: bank.id,
      code: bank.code || bank.id,
      bankGroup: inferBankGroup(bank),
      accountLabel: bank.accountLabel || '',
      bankNameAr: bank.bankNameAr || '',
      bankNameEn: bank.bankNameEn || '',
      accountNumber: bank.accountNumber || '',
      iban: bank.iban || '',
      swiftCode: bank.swiftCode || '',
      branchName: bank.branchName || '',
      branchAddress: bank.branchAddress || '',
      currency: bank.currency || 'EGP',
      accountType: bank.accountType || 'current',
      isCps: Boolean(bank.isCps),
      chequeBookEnabled: bank.chequeBookEnabled !== undefined
        ? Boolean(bank.chequeBookEnabled)
        : (bank.accountType || 'current') === 'current' && !bank.isCps,
      creditLimit: bank.creditLimit ?? '',
      interestRate: bank.interestRate ?? '',
      annualInterestRate: bank.annualInterestRate ?? '',
      interestFrequency: bank.interestFrequency || 'monthly',
      expiryDate: bank.expiryDate || '',
      fundName: bank.fundName || '',
      unitBased: Boolean(bank.unitBased),
      currentUnitPrice: bank.currentUnitPrice ?? '',
      heldUnits: bank.heldUnits ?? '',
      expectedYieldRate: bank.expectedYieldRate ?? '',
      loanPrincipal: bank.loanPrincipal ?? '',
      installmentAmount: bank.installmentAmount ?? '',
      totalInstallments: bank.totalInstallments ?? '',
      loanStartDate: bank.loanStartDate || '',
      maturityDate: bank.maturityDate || '',
      openingBalance: String(bank.openingBalance ?? 0),
      openingBalanceDate: bank.openingBalanceDate || '2025-01-01',
      glAccountCode: bank.glAccountCode || '',
      signatories: Array.isArray(bank.signatories) ? bank.signatories : [],
      isActive: bank.isActive !== false
    });
  };

  // Save Bank Account
  const handleSaveBank = async (e) => {
    e.preventDefault();
    if (!bankModal.bankNameAr.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال اسم البنك بالعربية' : 'Please provide bank name in Arabic');
      return;
    }
    if (!bankModal.accountNumber.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال رقم الحساب البنكي' : 'Please provide account number');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const nowIso = new Date().toISOString();
      const bankRef = doc(db, 'corporate_banks', bankModal.id);
      const openingNum = Number(bankModal.openingBalance) || 0;
      const existingRecord = banksList.find((b) => b.id === bankModal.id);

      if (!bankModal.bankGroup.trim()) {
        setErrorMsg(isAr ? 'يرجى تحديد أو كتابة كود المؤسسة المصرفية' : 'Please enter bank institution group code');
        return;
      }

      const payload = {
        id: bankModal.id,
        code: bankModal.code || bankModal.id,
        bankGroup: String(bankModal.bankGroup || 'OTHER').trim().toUpperCase(),
        accountLabel: bankModal.accountLabel.trim() || bankModal.bankNameEn.trim() || bankModal.bankNameAr.trim(),
        bankNameAr: bankModal.bankNameAr.trim(),
        bankNameEn: bankModal.bankNameEn.trim() || bankModal.bankNameAr.trim(),
        accountNumber: bankModal.accountNumber.trim(),
        iban: bankModal.iban.trim().toUpperCase(),
        swiftCode: bankModal.swiftCode.trim().toUpperCase(),
        branchName: bankModal.branchName.trim(),
        branchAddress: bankModal.branchAddress.trim(),
        currency: bankModal.currency,
        accountType: bankModal.accountType,
        isCps: bankModal.accountType === 'current' ? Boolean(bankModal.isCps) : false,
        chequeBookEnabled: ['current', 'loan'].includes(bankModal.accountType)
          ? Boolean(bankModal.chequeBookEnabled)
          : false,
        openingBalance: openingNum,
        openingBalanceDate: bankModal.openingBalanceDate || '2025-01-01',
        glAccountCode: String(bankModal.glAccountCode || '').trim(),
        isActive: bankModal.isActive,
        updatedAt: nowIso
      };

      // Nature-specific attributes
      if (bankModal.accountType === 'saving') {
        payload.annualInterestRate = Number(bankModal.annualInterestRate) || 0;
        payload.interestFrequency = bankModal.interestFrequency || 'monthly';
      } else if (bankModal.accountType === 'overdraft') {
        payload.creditLimit = Math.max(0, Number(bankModal.creditLimit) || 0);
        payload.interestRate = Number(bankModal.interestRate) || 0;
        payload.expiryDate = bankModal.expiryDate || '';
      } else if (bankModal.accountType === 'investment') {
        payload.fundName = bankModal.fundName.trim();
        payload.unitBased = Boolean(bankModal.unitBased);
        payload.currentUnitPrice = Number(bankModal.currentUnitPrice) || 0;
        payload.heldUnits = Number(bankModal.heldUnits) || 0;
        payload.expectedYieldRate = Number(bankModal.expectedYieldRate) || 0;
      } else if (bankModal.accountType === 'loan') {
        payload.loanPrincipal = Math.max(0, Number(bankModal.loanPrincipal) || 0);
        payload.interestRate = Number(bankModal.interestRate) || 0;
        payload.installmentAmount = Math.max(0, Number(bankModal.installmentAmount) || 0);
        payload.totalInstallments = Math.max(0, Number(bankModal.totalInstallments) || 0);
        payload.loanStartDate = bankModal.loanStartDate || '';
        payload.maturityDate = bankModal.maturityDate || '';
      }

      if (!bankModal.isEdit) {
        payload.createdAt = nowIso;
        payload.isBank = true;
        payload.currentBalance = openingNum;
      } else if (typeof existingRecord?.currentBalance !== 'number') {
        payload.currentBalance = openingNum;
      }

      await setDoc(bankRef, payload, { merge: true });
      showToast(
        bankModal.isEdit
          ? (isAr ? 'تم تحديث بيانات الحساب البنكي بنجاح ✓' : 'Bank account updated successfully ✓')
          : (isAr ? 'تم إضافة الحساب البنكي الجديد بنجاح ✓' : 'New bank account added successfully ✓')
      );
      setBankModal((prev) => ({ ...prev, isOpen: false }));
    } catch (err) {
      console.error('Error saving bank account:', err);
      setErrorMsg(err.message || 'Error saving bank account');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Bank Account
  const handleDeleteBank = async (bankId) => {
    if (!canDelete) return;
    if (!window.confirm(isAr ? `هل تريد بالتأكيد حذف الحساب البنكي (${bankId})؟` : `Delete bank account (${bankId})?`)) {
      return;
    }
    try {
      const softDeleteFn = httpsCallable(functions, 'systemSoftDeleteDocument');
      await softDeleteFn({
        collectionName: 'corporate_banks',
        docId: bankId,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      showToast(isAr ? 'تم أرشفة وحذف الحساب البنكي' : 'Bank account soft-deleted');
    } catch (err) {
      console.error('Error deleting bank:', err);
      setErrorMsg(err.message || 'Error deleting bank account');
    }
  };

  const bankGroupsAvailable = useMemo(() => {
    return Array.from(new Set(banksList.map((b) => inferBankGroup(b)))).sort();
  }, [banksList]);

  // Filtered Banks
  const filteredBanks = useMemo(() => {
    return banksList.filter((b) => {
      const q = searchTerm.toLowerCase().trim();
      const matchesSearch =
        !q ||
        b.id.toLowerCase().includes(q) ||
        (b.accountLabel || '').toLowerCase().includes(q) ||
        (b.bankNameAr || '').toLowerCase().includes(q) ||
        (b.bankNameEn || '').toLowerCase().includes(q) ||
        (b.accountNumber || '').includes(q) ||
        (b.iban || '').toLowerCase().includes(q);

      const matchesCurrency = selectedCurrencyFilter === 'all' || b.currency === selectedCurrencyFilter;
      const matchesNature = selectedNatureFilter === 'all' || (b.accountType || 'current') === selectedNatureFilter;
      const matchesGroup = selectedGroupFilter === 'all' || inferBankGroup(b) === selectedGroupFilter;
      return matchesSearch && matchesCurrency && matchesNature && matchesGroup;
    });
  }, [banksList, searchTerm, selectedCurrencyFilter, selectedNatureFilter, selectedGroupFilter]);

  return (
    <div className={`space-y-6 ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Toast Feedback */}
      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-900 text-xs font-bold flex items-center gap-2 shadow-xs animate-fadeIn">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl text-rose-900 text-xs font-bold flex items-center gap-2 shadow-xs animate-fadeIn">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'إجمالي الحسابات البنكية' : 'Total Bank Accounts'}</span>
          <div className="text-2xl font-black text-slate-900 font-mono mt-1">{banksList.length}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'الحسابات النشطة' : 'Active Accounts'}</span>
          <div className="text-2xl font-black text-emerald-600 font-mono mt-1">
            {banksList.filter((b) => b.isActive !== false).length}
          </div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'العملات المسجلة' : 'Currencies'}</span>
          <div className="text-2xl font-black text-indigo-600 font-mono mt-1">
            {new Set(banksList.map((b) => b.currency)).size}
          </div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'المؤسسات المصرفية' : 'Bank Institutions'}</span>
          <div className="text-2xl font-black text-amber-600 font-mono mt-1">
            {bankGroupsAvailable.length}
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'بحث باسم البنك، رقم الحساب، أو الآيبان...' : 'Search bank, account #, or IBAN...'}
              className="w-full ps-9 pe-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div className="min-w-[130px]">
            <AdaptiveSelect
              options={[
                { value: 'all', label: isAr ? 'كل البنوك' : 'All Banks' },
                ...bankGroupsAvailable.map((grp) => ({ value: grp, label: grp })),
              ]}
              value={selectedGroupFilter}
              onChange={(val) => setSelectedGroupFilter(val || 'all')}
              placeholder={isAr ? 'كل البنوك' : 'All Banks'}
              isAr={isAr}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
            />
          </div>

          <select
            value={selectedNatureFilter}
            onChange={(e) => setSelectedNatureFilter(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
          >
            <option value="all">{isAr ? 'كل أنواع الحسابات' : 'All Natures'}</option>
            {BANK_ACCOUNT_NATURES.map((nat) => (
              <option key={nat.id} value={nat.id}>{isAr ? nat.labelAr : nat.labelEn}</option>
            ))}
          </select>

          <select
            value={selectedCurrencyFilter}
            onChange={(e) => setSelectedCurrencyFilter(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
          >
            <option value="all">{isAr ? 'كافة العملات' : 'All Currencies'}</option>
            {CURRENCIES.map((curr) => (
              <option key={curr} value={curr}>{curr}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-bold text-slate-500">
            {filteredBanks.length} {isAr ? 'حساب بنكي' : 'accounts'}
          </span>

          {canCreate && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'إضافة حساب بنكي جديد +' : 'Add Bank Account +'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Bank Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredBanks.length === 0 ? (
          <div className="col-span-full bg-white p-12 text-center rounded-3xl border border-slate-200 text-slate-400 space-y-2">
            <Landmark className="h-10 w-10 mx-auto text-slate-300" />
            <p className="text-xs font-bold">
              {isAr ? 'لا توجد حسابات بنكية مطابقة لمعايير البحث' : 'No bank accounts match the current filters'}
            </p>
          </div>
        ) : (
          filteredBanks.map((bank) => {
            const natureMeta = BANK_NATURE_MAP[bank.accountType || 'current'] || BANK_NATURE_MAP.current;
            const bankGroup = inferBankGroup(bank);
            const brand = resolveBankGroupBrand(bankGroup, bankConfig);
            const metrics = getAccountFacilityMetrics(bank);
            const bookBalance = getAccountBookBalance(bank);
            return (
              <div
                key={bank.id}
                style={{ borderTopColor: brand.primaryColor }}
                className="bg-white rounded-3xl border border-slate-200 border-t-4 shadow-2xs hover:shadow-md transition p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  {/* Card Header: Icon, Bank Name, Nature, Currency */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="md" />
                      <div className="min-w-0">
                        <h4 className="font-extrabold text-sm text-slate-900 leading-tight truncate">
                          {isAr ? bank.bankNameAr : (bank.accountLabel || bank.bankNameEn || bank.bankNameAr)}
                        </h4>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span
                            style={{
                              backgroundColor: brand.secondaryColor,
                              borderColor: brand.primaryColor,
                              color: brand.textColor,
                            }}
                            className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded border"
                          >
                            {bankGroup}
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${natureMeta.badgeClass}`}>
                            {isAr ? natureMeta.labelAr : natureMeta.labelEn}
                          </span>
                          {bank.isCps && (
                            <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              CPS
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-slate-400 font-bold">{bank.id}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-[10px] bg-blue-100 text-blue-800 font-black px-2 py-0.5 rounded-full font-mono">
                        {bank.currency || 'EGP'}
                      </span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                          bank.isActive !== false
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {bank.isActive !== false ? (isAr ? 'نشط' : 'Active') : (isAr ? 'موقوف' : 'Inactive')}
                      </span>
                    </div>
                  </div>

                  {/* Balance & Nature Metrics Bar */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
                      <span className="text-[10px] font-bold text-slate-400 block">
                        {isAr ? 'الرصيد الدفتري' : 'Book Balance'}
                      </span>
                      <span className={`font-mono font-black text-sm ${bookBalance < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                        {bookBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    {bank.accountType === 'overdraft' ? (
                      <div className="p-2.5 rounded-2xl bg-amber-50/70 border border-amber-200/70">
                        <span className="text-[10px] font-bold text-amber-800 block">
                          {isAr ? 'السقف الائتماني' : 'OD Credit Limit'}
                        </span>
                        <span className="font-mono font-black text-sm text-amber-900">
                          {metrics.creditLimit.toLocaleString()}
                        </span>
                      </div>
                    ) : bank.accountType === 'loan' && metrics.installmentAmount > 0 ? (
                      <div className="p-2.5 rounded-2xl bg-rose-50/70 border border-rose-200/70">
                        <span className="text-[10px] font-bold text-rose-800 block">
                          {isAr ? 'قيمة القسط' : 'Installment'}
                        </span>
                        <span className="font-mono font-black text-sm text-rose-900">
                          {metrics.installmentAmount.toLocaleString()}
                        </span>
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
                        <span className="text-[10px] font-bold text-slate-400 block">
                          {isAr ? 'الفرع' : 'Branch'}
                        </span>
                        <span className="text-[11px] font-bold text-slate-700 truncate block">
                          {bank.branchName || '—'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Account Numbers Box */}
                  <div className="p-3 bg-slate-50 border border-slate-100 rounded-2xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 text-[11px] font-bold">{isAr ? 'رقم الحساب:' : 'Account No:'}</span>
                      <div className="flex items-center gap-1">
                        <span className="font-mono font-black text-slate-900">{bank.accountNumber}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyText(bank.accountNumber, `acc_${bank.id}`)}
                          className="p-1 text-slate-400 hover:text-slate-700 rounded transition cursor-pointer"
                          title={isAr ? 'نسخ رقم الحساب' : 'Copy Account Number'}
                        >
                          {copiedId === `acc_${bank.id}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        </button>
                      </div>
                    </div>

                    {bank.iban && (
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-200/60">
                        <span className="text-slate-500 text-[10px] font-bold">{isAr ? 'الآيبان (IBAN):' : 'IBAN:'}</span>
                        <div className="flex items-center gap-1 max-w-[70%]">
                          <span className="font-mono text-[10px] font-bold text-slate-700 truncate" title={bank.iban}>
                            {bank.iban}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyText(bank.iban, `iban_${bank.id}`)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded transition cursor-pointer shrink-0"
                            title={isAr ? 'نسخ الآيبان' : 'Copy IBAN'}
                          >
                            {copiedId === `iban_${bank.id}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          </button>
                        </div>
                      </div>
                    )}

                    {bank.swiftCode && (
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                        <span className="text-slate-500 text-[10px] font-bold">{isAr ? 'السويفت (SWIFT):' : 'SWIFT:'}</span>
                        <span className="font-mono text-[11px] font-bold text-slate-700">{bank.swiftCode}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                {(canEdit || canDelete) && (
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                    {canDelete ? (
                      <button
                        type="button"
                        onClick={() => handleDeleteBank(bank.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                        title={isAr ? 'حذف الحساب' : 'Delete Account'}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : <span />}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(bank)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                        <span>{isAr ? 'تعديل البيانات' : 'Edit Details'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* CREATE / EDIT BANK MODAL */}
      {bankModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden my-auto max-h-[92vh] flex flex-col text-start">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-600 text-white shadow-xs">
                  <Landmark className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">
                    {bankModal.isEdit ? (isAr ? 'تعديل بيانات الحساب البنكي' : 'Edit Bank Account') : (isAr ? 'إضافة حساب بنكي جديد' : 'Add Corporate Bank Account')}
                  </h3>
                  <span className="font-mono text-xs text-slate-400 font-bold">{bankModal.id}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBankModal((prev) => ({ ...prev, isOpen: false }))}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBank} className="flex-1 flex flex-col overflow-hidden text-xs">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'المؤسسة المصرفية (مجموعة البنك):' : 'Bank Institution (Group):'} *
                  </label>
                  <select
                    value={isCustomBankGroup ? '__NEW__' : bankModal.bankGroup}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__NEW__') {
                        setIsCustomBankGroup(true);
                        setBankModal((prev) => ({ ...prev, bankGroup: '' }));
                      } else {
                        setIsCustomBankGroup(false);
                        setBankModal((prev) => ({ ...prev, bankGroup: val }));
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    {(() => {
                      const seen = new Set();
                      const opts = [];
                      BANK_INSTITUTION_OPTIONS.forEach((inst) => {
                        seen.add(inst.code);
                        opts.push({ code: inst.code, label: `${inst.code} — ${isAr ? inst.labelAr : inst.labelEn}` });
                      });
                      bankGroupsAvailable.forEach((code) => {
                        if (!seen.has(code)) {
                          seen.add(code);
                          opts.push({ code, label: code });
                        }
                      });
                      return opts.map((o) => (
                        <option key={o.code} value={o.code}>{o.label}</option>
                      ));
                    })()}
                    <option value="__NEW__">
                      {isAr ? '+ إضافة مؤسسة مصرفية جديدة...' : '+ Add New Bank Group...'}
                    </option>
                  </select>
                  {isCustomBankGroup && (
                    <input
                      type="text"
                      required
                      maxLength={20}
                      value={bankModal.bankGroup}
                      onChange={(e) => setBankModal((prev) => ({ ...prev, bankGroup: e.target.value.toUpperCase() }))}
                      placeholder={isAr ? 'اكتب كود مختصر للبنك (مثل: FAB أو BM)' : 'Short group code (e.g., FAB, ADCB)'}
                      className="mt-1.5 w-full px-3 py-2 bg-blue-50/70 border border-blue-300 rounded-xl text-xs font-mono font-bold text-slate-900 uppercase focus:bg-white focus:ring-2 focus:ring-blue-500"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'طبيعة الحساب:' : 'Account Nature:'} *
                  </label>
                  <select
                    value={bankModal.accountType}
                    onChange={(e) => {
                      const nextNature = e.target.value;
                      setBankModal((prev) => ({
                        ...prev,
                        accountType: nextNature,
                        isCps: nextNature === 'current' ? prev.isCps : false,
                        chequeBookEnabled: nextNature === 'current' && !prev.isCps,
                      }));
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    {BANK_ACCOUNT_NATURES.map((nat) => (
                      <option key={nat.id} value={nat.id}>
                        {isAr ? nat.labelAr : nat.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'حساب الأستاذ العام المرتبط (اختياري):' : 'Linked GL Account (Optional Override):'}
                </label>
                <SearchableSelect
                  options={[
                    {
                      value: '',
                      label: isAr
                        ? 'افتراضي حسب الطبيعة (1020102 للبنوك / 20204 للقروض والتسهيلات)'
                        : 'Auto by Nature (1020102 Banks / 20204 Loans & OD)',
                      sublabel: 'AUTO',
                    },
                    ...accountsList.map((a) => ({
                      value: String(a.code || a.id),
                      label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
                      sublabel: a.type || '',
                    })),
                  ]}
                  value={bankModal.glAccountCode || ''}
                  onChange={(val) => setBankModal((prev) => ({ ...prev, glAccountCode: val || '' }))}
                  placeholder={isAr ? 'اختر حساب الأستاذ العام...' : 'Select GL account...'}
                  isAr={isAr}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الحساب (عربي):' : 'Account Name (Arabic):'} *
                  </label>
                  <input
                    type="text"
                    required
                    value={bankModal.bankNameAr}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, bankNameAr: e.target.value }))}
                    placeholder={isAr ? 'مثال: QNB الأهلي - الحساب الجاري' : 'e.g., QNB Alahli Current'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'الاسم المختصر للحساب (Account Label):' : 'Short Account Label (e.g., QNB current):'}
                  </label>
                  <input
                    type="text"
                    value={bankModal.accountLabel}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, accountLabel: e.target.value }))}
                    placeholder="QNB current"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'حساب الأستاذ العام المرتبط (اختياري):' : 'Linked GL Account (Optional Override):'}
                </label>
                <SearchableSelect
                  options={[
                    {
                      value: '',
                      label: isAr
                        ? 'افتراضي حسب الطبيعة (1020102 للبنوك / 20204 للقروض والتسهيلات)'
                        : 'Auto by Nature (1020102 Banks / 20204 Loans & OD)',
                      sublabel: 'AUTO',
                    },
                    ...accountsList.map((a) => ({
                      value: String(a.code || a.id),
                      label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
                      sublabel: a.type || '',
                    })),
                  ]}
                  value={bankModal.glAccountCode || ''}
                  onChange={(val) => setBankModal((prev) => ({ ...prev, glAccountCode: val || '' }))}
                  placeholder={isAr ? 'اختر حساب الأستاذ العام...' : 'Select GL account...'}
                  isAr={isAr}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الحساب (إنجليزي):' : 'Account Name (English):'}
                  </label>
                  <input
                    type="text"
                    value={bankModal.bankNameEn}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, bankNameEn: e.target.value }))}
                    placeholder="e.g., QNB Alahli Current"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'الرصيد الافتتاحي وتاريخه:' : 'Opening Balance & Date:'}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      value={bankModal.openingBalance}
                      onChange={(e) => setBankModal((prev) => ({ ...prev, openingBalance: e.target.value }))}
                      className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="date"
                      value={bankModal.openingBalanceDate}
                      onChange={(e) => setBankModal((prev) => ({ ...prev, openingBalanceDate: e.target.value }))}
                      className="w-full px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-mono text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Nature-Specific Terms Box */}
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-2.5">
                <div className="text-[11px] font-extrabold text-slate-700">
                  {isAr ? 'خصائص وشروط طبيعة الحساب' : 'Account Nature Settings & Terms'}
                </div>

                {bankModal.accountType === 'current' && (
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bankModal.chequeBookEnabled}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, chequeBookEnabled: e.target.checked }))}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-xs font-bold text-slate-700">
                        {isAr ? 'يدعم دفاتر شيكات' : 'Supports Cheque Books'}
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bankModal.isCps}
                        onChange={(e) => setBankModal((prev) => ({
                          ...prev,
                          isCps: e.target.checked,
                          chequeBookEnabled: e.target.checked ? false : prev.chequeBookEnabled
                        }))}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-xs font-bold text-indigo-800">
                        {isAr ? 'حساب مدفوعات حكومية / ضرائب (CPS)' : 'Government Tax Payment Account (CPS)'}
                      </span>
                    </label>
                  </div>
                )}

                {bankModal.accountType === 'saving' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'معدل العائد السنوي (%):' : 'Annual Interest Rate (%):'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={bankModal.annualInterestRate}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, annualInterestRate: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'دورية الصرف:' : 'Payout Frequency:'}
                      </label>
                      <select
                        value={bankModal.interestFrequency}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, interestFrequency: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                      >
                        <option value="monthly">{isAr ? 'شهري' : 'Monthly'}</option>
                        <option value="quarterly">{isAr ? 'ربع سنوي' : 'Quarterly'}</option>
                        <option value="annual">{isAr ? 'سنوي' : 'Annual'}</option>
                      </select>
                    </div>
                  </div>
                )}

                {bankModal.accountType === 'overdraft' && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'الحد الائتماني:' : 'Credit Limit:'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={bankModal.creditLimit}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, creditLimit: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'سعر الفائدة (%):' : 'Interest (%):'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={bankModal.interestRate}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, interestRate: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'تاريخ انتهاء التسهيل:' : 'Facility Expiry:'}
                      </label>
                      <input
                        type="date"
                        value={bankModal.expiryDate}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, expiryDate: e.target.value }))}
                        className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-[11px] font-mono"
                      />
                    </div>
                  </div>
                )}

                {bankModal.accountType === 'investment' && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'اسم الصندوق / الوديعة:' : 'Fund / Deposit Name:'}
                      </label>
                      <input
                        type="text"
                        value={bankModal.fundName}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, fundName: e.target.value }))}
                        placeholder="Osoul / Themar / Takamol"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'عدد الوحدات:' : 'Held Units:'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={bankModal.heldUnits}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, heldUnits: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        {isAr ? 'سعر الوثيقة:' : 'Unit Price:'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={bankModal.currentUnitPrice}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, currentUnitPrice: e.target.value }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                      />
                    </div>
                  </div>
                )}

                {bankModal.accountType === 'loan' && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'أصل القرض:' : 'Loan Principal:'}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={bankModal.loanPrincipal}
                          onChange={(e) => setBankModal((prev) => ({ ...prev, loanPrincipal: e.target.value }))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'قيمة القسط:' : 'Installment:'}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={bankModal.installmentAmount}
                          onChange={(e) => setBankModal((prev) => ({ ...prev, installmentAmount: e.target.value }))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'عدد الأقساط:' : 'Installments:'}
                        </label>
                        <input
                          type="number"
                          value={bankModal.totalInstallments}
                          onChange={(e) => setBankModal((prev) => ({ ...prev, totalInstallments: e.target.value }))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'الفائدة (%):' : 'Interest (%):'}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={bankModal.interestRate}
                          onChange={(e) => setBankModal((prev) => ({ ...prev, interestRate: e.target.value }))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bankModal.chequeBookEnabled}
                        onChange={(e) => setBankModal((prev) => ({ ...prev, chequeBookEnabled: e.target.checked }))}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-[11px] font-bold text-slate-700">
                        {isAr ? 'حساب التمويل يصدر شيكات (مثل CIB LOAN)' : 'Facility issues cheques (e.g., CIB LOAN)'}
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'حساب الأستاذ العام المرتبط (اختياري):' : 'Linked GL Account (Optional Override):'}
                </label>
                <SearchableSelect
                  options={[
                    {
                      value: '',
                      label: isAr
                        ? 'افتراضي حسب الطبيعة (1020102 للبنوك / 20204 للقروض والتسهيلات)'
                        : 'Auto by Nature (1020102 Banks / 20204 Loans & OD)',
                      sublabel: 'AUTO',
                    },
                    ...accountsList.map((a) => ({
                      value: String(a.code || a.id),
                      label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
                      sublabel: a.type || '',
                    })),
                  ]}
                  value={bankModal.glAccountCode || ''}
                  onChange={(val) => setBankModal((prev) => ({ ...prev, glAccountCode: val || '' }))}
                  placeholder={isAr ? 'اختر حساب الأستاذ العام...' : 'Select GL account...'}
                  isAr={isAr}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم الحساب الجاري:' : 'Account Number:'} *
                  </label>
                  <input
                    type="text"
                    required
                    value={bankModal.accountNumber}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, accountNumber: e.target.value }))}
                    placeholder="1234567890123"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'عملة الحساب:' : 'Account Currency:'}
                  </label>
                  <select
                    value={bankModal.currency}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, currency: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    {CURRENCIES.map((curr) => (
                      <option key={curr} value={curr}>{curr}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'رقم الآيبان الدولي (IBAN):' : 'International Bank Account Number (IBAN):'}
                </label>
                <input
                  type="text"
                  value={bankModal.iban}
                  onChange={(e) => setBankModal((prev) => ({ ...prev, iban: e.target.value }))}
                  placeholder="EG380002000100000012345678901"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500 uppercase"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'حساب الأستاذ العام المرتبط (اختياري):' : 'Linked GL Account (Optional Override):'}
                </label>
                <SearchableSelect
                  options={[
                    {
                      value: '',
                      label: isAr
                        ? 'افتراضي حسب الطبيعة (1020102 للبنوك / 20204 للقروض والتسهيلات)'
                        : 'Auto by Nature (1020102 Banks / 20204 Loans & OD)',
                      sublabel: 'AUTO',
                    },
                    ...accountsList.map((a) => ({
                      value: String(a.code || a.id),
                      label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
                      sublabel: a.type || '',
                    })),
                  ]}
                  value={bankModal.glAccountCode || ''}
                  onChange={(val) => setBankModal((prev) => ({ ...prev, glAccountCode: val || '' }))}
                  placeholder={isAr ? 'اختر حساب الأستاذ العام...' : 'Select GL account...'}
                  isAr={isAr}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'كود السويفت (SWIFT Code):' : 'SWIFT / BIC Code:'}
                  </label>
                  <input
                    type="text"
                    value={bankModal.swiftCode}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, swiftCode: e.target.value }))}
                    placeholder="NBEGEGCX"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500 uppercase"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الفرع:' : 'Branch Name:'}
                  </label>
                  <input
                    type="text"
                    value={bankModal.branchName}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, branchName: e.target.value }))}
                    placeholder={isAr ? 'فرع المنطقة الصناعية 6 أكتوبر' : '6th of October Industrial Branch'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bankModal.isActive}
                    onChange={(e) => setBankModal((prev) => ({ ...prev, isActive: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-xs font-bold text-slate-700">
                    {isAr ? 'الحساب نشط ومعتمد للعمليات' : 'Account is active'}
                  </span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 p-4 bg-slate-50 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setBankModal((prev) => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex items-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                <span>{isSubmitting ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ الحساب البنكي' : 'Save Account')}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
      )}
    </div>
  );
}

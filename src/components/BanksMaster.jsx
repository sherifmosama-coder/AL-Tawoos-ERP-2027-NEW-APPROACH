import React, { useState, useEffect, useMemo } from 'react';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  Landmark,
  Settings,
  ExternalLink,
  Search,
  BookOpen,
  FileSpreadsheet,
  FileText,
  CalendarDays,
  ArrowRight
} from 'lucide-react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import {
  BANK_ACCOUNT_NATURES,
  BANK_NATURE_MAP,
  inferBankGroup,
  resolveBankGroupBrand,
  getAccountDisplayName,
  getAccountBookBalance,
  getAccountFacilityMetrics,
  computeAccountLiveAndProjectedMetrics,
} from '../utils/bankEngine';
import BanksConfigTab from './banks/BanksConfigTab';
import BankGroupAvatar from './banks/BankGroupAvatar';
import BankTransactionsJournal from './banks/BankTransactionsJournal';
import BankStatementsWorkspace from './banks/BankStatementsWorkspace';
import BankAccountStatementsModal from './banks/BankAccountStatementsModal';
import AdaptiveSelect from './banks/AdaptiveSelect';

export default function BanksMaster({
  currentUser = {},
  permissions = {},
  onNavigateToBankMaster = () => {},
  isAr = true,
}) {
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const bankPerms = permissions?.actions?.banks || {};
  const canConfigureBanks = isGeneralAdmin || Boolean(bankPerms.canConfigureBanks);
  const canEditBankTx = isGeneralAdmin || bankPerms.canEditBankTx !== false;
  const canOpenMasterData = isGeneralAdmin || permissions?.modules?.bank_accounts !== false;

  const [activeSubTab, setActiveSubTab] = useState(() => {
    if (typeof window !== 'undefined') {
      if (window.__appFocusBankTxId) return 'journal';
      const sub = getScopedHashParams(['banks']).get('subTab');
      if (['overview', 'journal', 'statements', 'configuration'].includes(sub)) return sub;
    }
    return 'overview';
  }); // 'overview' | 'journal' | 'statements' | 'configuration'
  const [journalAccountSeed, setJournalAccountSeed] = useState('all');
  const [journalFilterSeed, setJournalFilterSeed] = useState(null);
  const [statementsModalAccountId, setStatementsModalAccountId] = useState('');
  const [banksList, setBanksList] = useState([]);
  const [bankConfig, setBankConfig] = useState({});
  const [bankTransactions, setBankTransactions] = useState([]);
  const [bankStatements, setBankStatements] = useState([]);
  const [accountsList, setAccountsList] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [suppliersList, setSuppliersList] = useState([]);
  const [cashSafesList, setCashSafesList] = useState([]);
  const [costCentersList, setCostCentersList] = useState([]);
  const [accountingLinks, setAccountingLinks] = useState({});
  const [searchTerm, setSearchTerm] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  const [natureFilter, setNatureFilter] = useState('all');

  useEffect(() => {
    const syncFromHash = () => {
      const sub = getScopedHashParams(['banks']).get('subTab');
      if (['overview', 'journal', 'statements', 'configuration'].includes(sub)) {
        setActiveSubTab(sub);
      }
    };
    const onFocusBankTx = () => {
      setActiveSubTab('journal');
    };
    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('app_focus_bank_tx', onFocusBankTx);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('app_focus_bank_tx', onFocusBankTx);
    };
  }, []);

  useEffect(() => {
    syncTabHashParams(['banks'], 'finance', (params) => {
      params.set('subTab', activeSubTab);
    });
  }, [activeSubTab]);

  const handleSelectSubTab = (nextSub) => {
    setActiveSubTab(nextSub);
    syncTabHashParams(['banks'], 'finance', (params) => {
      params.set('subTab', nextSub);
    });
  };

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

    const unsubBankTxs = onSnapshot(collection(db, 'bank_transactions'), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((d) => !d.isDeleted);
      list.sort((a, b) => {
        const cmpDate = String(b.postingDate || '').localeCompare(String(a.postingDate || ''));
        if (cmpDate !== 0) return cmpDate;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
      setBankTransactions(list);
    });

    const unsubStatements = onSnapshot(collection(db, 'bank_statements'), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((d) => !d.isDeleted);
      list.sort((a, b) => String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')));
      setBankStatements(list);
    });

    const unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => !a.isDeleted);
      list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
      setAccountsList(list);
    });

    const unsubClients = onSnapshot(collection(db, 'clients'), (snap) => {
      setClientsList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubSuppliers = onSnapshot(collection(db, 'suppliers'), (snap) => {
      setSuppliersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubSafes = onSnapshot(collection(db, 'cash_safes'), (snap) => {
      setCashSafesList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubLinks = onSnapshot(doc(db, 'system_config', 'accounting_links'), (snap) => {
      if (snap.exists()) setAccountingLinks(snap.data() || {});
    });

    const unsubCC = onSnapshot(doc(db, 'system_config', 'cost_centers'), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        setCostCentersList(Array.isArray(data.items) ? data.items : Array.isArray(data.list) ? data.list : []);
      }
    });

    return () => {
      unsubBanks();
      unsubConfig();
      unsubBankTxs();
      unsubStatements();
      unsubCoa();
      unsubClients();
      unsubSuppliers();
      unsubSafes();
      unsubLinks();
      unsubCC();
    };
  }, []);

  const pendingBankTxCount = useMemo(
    () => bankTransactions.filter((t) => !t.isDeleted && (t.status === 'not_yet' || t.status === 'expected')).length,
    [bankTransactions]
  );

  const chequeBooksByAccount = useMemo(() => {
    const map = {};
    (bankConfig.chequeBookRanges || []).forEach((book) => {
      if (book.isActive === false) return;
      map[book.accountId] = (map[book.accountId] || 0) + 1;
    });
    return map;
  }, [bankConfig.chequeBookRanges]);

  const statementsCountByAccount = useMemo(() => {
    const map = {};
    (bankStatements || []).forEach((s) => {
      if (s && !s.isDeleted && s.bankAccountId) {
        map[s.bankAccountId] = (map[s.bankAccountId] || 0) + 1;
      }
    });
    return map;
  }, [bankStatements]);

  const bankGroups = useMemo(() => {
    return Array.from(new Set(banksList.map((b) => inferBankGroup(b)))).sort();
  }, [banksList]);

  const filteredBanks = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return banksList.filter((b) => {
      const matchSearch =
        !q ||
        (b.id || '').toLowerCase().includes(q) ||
        (b.accountLabel || '').toLowerCase().includes(q) ||
        (b.bankNameAr || '').toLowerCase().includes(q) ||
        (b.bankNameEn || '').toLowerCase().includes(q) ||
        (b.accountNumber || '').includes(q);
      const matchGroup = groupFilter === 'all' || inferBankGroup(b) === groupFilter;
      const matchNature = natureFilter === 'all' || (b.accountType || 'current') === natureFilter;
      return matchSearch && matchGroup && matchNature;
    });
  }, [banksList, searchTerm, groupFilter, natureFilter]);

  const kpis = useMemo(() => {
    let operatingCash = 0;
    let investmentsTotal = 0;
    let overdraftDrawn = 0;
    let overdraftLimit = 0;
    let loansOutstanding = 0;

    banksList
      .filter((b) => b.isActive !== false)
      .forEach((b) => {
        const nature = b.accountType || 'current';
        const metrics = getAccountFacilityMetrics(b);
        if (nature === 'current' || nature === 'saving') {
          operatingCash += metrics.balance;
        } else if (nature === 'investment') {
          investmentsTotal += metrics.unitValuation ?? metrics.balance;
        } else if (nature === 'overdraft') {
          overdraftDrawn += metrics.drawnAmount || 0;
          overdraftLimit += metrics.creditLimit || 0;
        } else if (nature === 'loan') {
          loansOutstanding += metrics.outstandingDebt || 0;
        }
      });

    return {
      operatingCash,
      investmentsTotal,
      overdraftDrawn,
      overdraftHeadroom: Math.max(0, overdraftLimit - overdraftDrawn),
      loansOutstanding,
    };
  }, [banksList]);

  const formatMoney = (n) =>
    Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className={`space-y-5 ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Navigation Bar: Primary Accounts Directory + Transactions Journal + Trailing Secondary Configuration Tab */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectSubTab('overview')}
            aria-current={activeSubTab === 'overview' ? 'page' : undefined}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer border min-h-[40px] ${
              activeSubTab === 'overview'
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Landmark className="h-4 w-4 shrink-0" />
            <span>{isAr ? 'دليل الحسابات والأرصدة' : 'Accounts Directory Overview'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeSubTab === 'overview' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}>
              {banksList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab('journal')}
            aria-current={activeSubTab === 'journal' ? 'page' : undefined}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer border min-h-[40px] ${
              activeSubTab === 'journal'
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" />
            <span>{isAr ? 'سجل الحركات البنكية' : 'Transactions Journal'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeSubTab === 'journal' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}>
              {bankTransactions.length}
            </span>
            {pendingBankTxCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-amber-100 text-amber-800 border border-amber-200">
                {pendingBankTxCount} {isAr ? 'معلق' : 'pend'}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab('statements')}
            aria-current={activeSubTab === 'statements' ? 'page' : undefined}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer border min-h-[40px] ${
              activeSubTab === 'statements'
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <CalendarDays className="h-4 w-4 shrink-0" />
            <span>{isAr ? 'كشوف الحساب البنكية' : 'Bank Statements'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeSubTab === 'statements' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}>
              {bankStatements.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 ms-auto">
          {canOpenMasterData && (
            <button
              type="button"
              onClick={onNavigateToBankMaster}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 hover:border-blue-200 text-xs font-bold transition cursor-pointer min-h-[38px]"
              title={isAr ? 'فتح سجل الحسابات في البيانات الأساسية لإضافة أو تعديل الحسابات' : 'Open Master Data → Bank Accounts Master'}
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span>{isAr ? 'إدارة الحسابات (البيانات الأساسية)' : 'Master Data Accounts'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleSelectSubTab('configuration')}
            aria-current={activeSubTab === 'configuration' ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer border min-h-[38px] ${
              activeSubTab === 'configuration'
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Settings className={`h-3.5 w-3.5 shrink-0 ${activeSubTab === 'configuration' ? 'text-emerald-400' : 'text-slate-500'}`} />
            <span>{isAr ? 'التهيئة والإعدادات' : 'Configuration'}</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: ACCOUNTS DIRECTORY OVERVIEW */}
      {activeSubTab === 'overview' && (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'الرصيد التشغيلي (جاري وتوفير)' : 'Operating Balance (Current/Saving)'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-emerald-700 mt-1">
                {formatMoney(kpis.operatingCash)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'صناديق الاستثمار والودائع' : 'Investment Funds Value'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-violet-700 mt-1">
                {formatMoney(kpis.investmentsTotal)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'المسحوب على المكشوف (Overdraft)' : 'Overdraft Drawn'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-amber-700 mt-1">
                {formatMoney(kpis.overdraftDrawn)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
              {kpis.overdraftHeadroom > 0 && (
                <span className="text-[10px] font-mono text-slate-500 block mt-0.5">
                  {isAr ? 'متاح:' : 'Avail:'} {formatMoney(kpis.overdraftHeadroom)}
                </span>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'التزامات القروض والتمويل' : 'Loan Facilities Balance'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-rose-700 mt-1">
                {formatMoney(kpis.loansOutstanding)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث باسم الحساب، البنك، أو رقم الحساب...' : 'Search account name, bank, or account #...'}
                className="w-full ps-9 pe-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>

            <div className="min-w-[130px]">
              <AdaptiveSelect
                options={[
                  { value: 'all', label: isAr ? 'كل البنوك' : 'All Banks' },
                  ...bankGroups.map((g) => ({ value: g, label: g })),
                ]}
                value={groupFilter}
                onChange={(val) => setGroupFilter(val || 'all')}
                placeholder={isAr ? 'كل البنوك' : 'All Banks'}
                isAr={isAr}
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
              />
            </div>

            <select
              value={natureFilter}
              onChange={(e) => setNatureFilter(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
            >
              <option value="all">{isAr ? 'كل الأنواع' : 'All Natures'}</option>
              {BANK_ACCOUNT_NATURES.map((nat) => (
                <option key={nat.id} value={nat.id}>{isAr ? nat.labelAr : nat.labelEn}</option>
              ))}
            </select>
          </div>

          {/* Bank Group Visual Quick Filter Pills */}
          {bankGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGroupFilter('all')}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                  groupFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {isAr ? 'كل البنوك' : 'All Banks'} ({banksList.length})
              </button>
              {bankGroups.map((g) => {
                const brand = resolveBankGroupBrand(g, bankConfig);
                const active = groupFilter === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(active ? 'all' : g)}
                    style={
                      active
                        ? { backgroundColor: brand.secondaryColor, borderColor: brand.primaryColor, color: brand.textColor }
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 ps-1.5 pe-2.5 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                      active ? 'shadow-2xs ring-1 ring-inset' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <BankGroupAvatar bankGroup={g} brandOverride={brand} size="xs" />
                    <span className="font-mono">{g}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Account Cards */}
          {filteredBanks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center space-y-3">
              <Landmark className="h-10 w-10 mx-auto text-slate-300" />
              <p className="text-xs font-bold text-slate-500">
                {banksList.length === 0
                  ? (isAr
                      ? 'لم يتم تأسيس الحسابات البنكية بعد. افتح تبويب "التهيئة والإعدادات" لاستيراد الـ ٢٥ حساباً من شيت BANKS 25-26 أو أضف حساباً من البيانات الأساسية.'
                      : 'No bank accounts configured yet. Open the Configuration tab to import the 25 accounts from BANKS 25-26 or add via Master Data.')
                  : (isAr ? 'لا توجد حسابات تطابق الفلاتر الحالية.' : 'No accounts match the active filters.')}
              </p>
              {banksList.length === 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectSubTab('configuration')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{isAr ? 'الانتقال إلى التهيئة والإعدادات' : 'Open Configuration'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredBanks.map((bank) => {
                const bankGroup = inferBankGroup(bank);
                const brand = resolveBankGroupBrand(bankGroup, bankConfig);
                const natureMeta = BANK_NATURE_MAP[bank.accountType || 'current'] || BANK_NATURE_MAP.current;
                const metrics = getAccountFacilityMetrics(bank);
                const liveMetrics = computeAccountLiveAndProjectedMetrics(bank, bankTransactions);
                const bookBalance = getAccountBookBalance(bank);
                const activeBooksCount = chequeBooksByAccount[bank.id] || 0;
                const stmtCount = statementsCountByAccount[bank.id] || 0;

                return (
                  <div
                    key={bank.id}
                    style={{ borderTopColor: brand.primaryColor }}
                    className="bg-white border border-slate-200 border-t-4 rounded-3xl p-4 shadow-2xs hover:shadow-md transition flex flex-col justify-between space-y-3.5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="md" />
                          <div className="min-w-0">
                            <h4 className="font-extrabold text-sm text-slate-900 truncate">
                              {getAccountDisplayName(bank, isAr)}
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
                              {activeBooksCount > 0 && (
                                <span
                                  title={isAr ? `دفاتر الشيكات النشطة: ${activeBooksCount}` : `Active Cheque Books: ${activeBooksCount}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200"
                                >
                                  <BookOpen className="h-3 w-3" />
                                  <span>{activeBooksCount}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span className="text-[10px] bg-blue-100 text-blue-800 font-black px-2 py-0.5 rounded-full font-mono shrink-0">
                          {bank.currency || 'EGP'}
                        </span>
                      </div>

                      <div className="p-3 bg-slate-50 border border-slate-100 rounded-2xl flex items-center justify-between">
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 block">
                            {isAr ? 'الرصيد الحالي (المنفذ)' : 'Cleared Book Balance'}
                          </span>
                          <span className={`font-mono font-black text-base ${bookBalance < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                            {formatMoney(bookBalance)}
                          </span>
                          {liveMetrics.pendingCount > 0 && (
                            <span className="text-[10px] font-mono font-bold text-amber-700 block mt-0.5">
                              {isAr ? 'المتوقع:' : 'Proj:'} {formatMoney(liveMetrics.projectedBalance)} ({liveMetrics.pendingCount})
                            </span>
                          )}
                        </div>
                        <div className="text-end">
                          <span className="text-[10px] font-bold text-slate-400 block">
                            {isAr ? 'الرصيد الافتتاحي' : 'Opening'}
                          </span>
                          <span className="font-mono font-bold text-xs text-slate-600">
                            {formatMoney(bank.openingBalance || 0)}
                          </span>
                        </div>
                      </div>

                      {bank.accountType === 'overdraft' && metrics.creditLimit > 0 && (
                        <div className="text-[11px] bg-amber-50 border border-amber-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-amber-950">
                          <span>{isAr ? 'المتاح من السقف:' : 'Available Limit:'}</span>
                          <span className="font-mono">{formatMoney(metrics.availableHeadroom)} / {formatMoney(metrics.creditLimit)}</span>
                        </div>
                      )}

                      {bank.accountType === 'loan' && metrics.installmentAmount > 0 && (
                        <div className="text-[11px] bg-rose-50 border border-rose-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-rose-900">
                          <span>{isAr ? 'القسط الدوري:' : 'Installment:'}</span>
                          <span className="font-mono">{formatMoney(metrics.installmentAmount)}</span>
                        </div>
                      )}

                      {bank.accountType === 'investment' && bank.unitBased && metrics.heldUnits > 0 && (
                        <div className="text-[11px] bg-violet-50 border border-violet-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-violet-900">
                          <span>{isAr ? 'الوحدات المملوكة:' : 'Held Units:'}</span>
                          <span className="font-mono">{metrics.heldUnits}</span>
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <span className="font-mono text-slate-500">{bank.accountNumber}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setStatementsModalAccountId(bank.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 text-slate-800 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 font-bold transition cursor-pointer"
                        >
                          <FileText className="h-3 w-3" />
                          <span>{isAr ? 'كشوف الحساب' : 'Statements'}</span>
                          {stmtCount > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white font-mono text-[9px]">
                              {stmtCount}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setJournalAccountSeed(bank.id);
                            handleSelectSubTab('journal');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-bold transition cursor-pointer"
                        >
                          <span>{isAr ? 'سجل الحركات' : 'Journal'}</span>
                          <ArrowRight className={`h-2.5 w-2.5 ${isAr ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: BANK TRANSACTIONS JOURNAL */}
      {activeSubTab === 'journal' && (
        <BankTransactionsJournal
          banksList={banksList}
          bankConfig={bankConfig}
          bankTransactions={bankTransactions}
          accountsList={accountsList}
          clientsList={clientsList}
          suppliersList={suppliersList}
          cashSafesList={cashSafesList}
          costCentersList={costCentersList}
          accountingLinks={accountingLinks}
          currentUser={currentUser}
          permissions={permissions}
          initialAccountFilter={journalAccountSeed}
          onClearInitialAccount={() => setJournalAccountSeed('all')}
          initialFilterSeed={journalFilterSeed}
          onClearInitialFilterSeed={() => setJournalFilterSeed(null)}
          isAr={isAr}
        />
      )}

      {/* VIEW 3: BANK STATEMENTS & COVERAGE CALENDAR */}
      {activeSubTab === 'statements' && (
        <BankStatementsWorkspace
          banksList={banksList}
          bankConfig={bankConfig}
          bankTransactions={bankTransactions}
          bankStatements={bankStatements}
          accountsList={accountsList}
          clientsList={clientsList}
          suppliersList={suppliersList}
          cashSafesList={cashSafesList}
          costCentersList={costCentersList}
          accountingLinks={accountingLinks}
          permissions={permissions}
          canEditBankTx={canEditBankTx}
          currentUser={currentUser}
          onInspectJournalAsOf={({ accountId, endDate }) => {
            setJournalFilterSeed({
              accountId,
              dateField: 'valueDate',
              startDate: '',
              endDate,
              statusFilter: 'done',
            });
            handleSelectSubTab('journal');
          }}
          isAr={isAr}
        />
      )}

      {/* VIEW 4: SECONDARY CONFIGURATION TAB */}
      {activeSubTab === 'configuration' && (
        <BanksConfigTab
          banksList={banksList}
          bankConfig={bankConfig}
          currentUser={currentUser}
          canEditConfig={canConfigureBanks}
          canOpenMasterData={canOpenMasterData}
          onNavigateToBankMaster={onNavigateToBankMaster}
          isAr={isAr}
        />
      )}

      {/* PER-ACCOUNT STATEMENTS & CALENDAR MODAL (FROM OVERVIEW CARDS) */}
      <BankAccountStatementsModal
        isOpen={Boolean(statementsModalAccountId)}
        onClose={() => setStatementsModalAccountId('')}
        bankAccount={banksList.find((b) => b.id === statementsModalAccountId) || null}
        banksList={banksList}
        bankConfig={bankConfig}
        bankTransactions={bankTransactions}
        bankStatements={bankStatements}
        accountsList={accountsList}
        clientsList={clientsList}
        suppliersList={suppliersList}
        cashSafesList={cashSafesList}
        costCentersList={costCentersList}
        accountingLinks={accountingLinks}
        permissions={permissions}
        canEditBankTx={canEditBankTx}
        currentUser={currentUser}
        onInspectJournalAsOf={({ accountId, endDate }) => {
          setStatementsModalAccountId('');
          setJournalFilterSeed({
            accountId,
            dateField: 'valueDate',
            startDate: '',
            endDate,
            statusFilter: 'done',
          });
          handleSelectSubTab('journal');
        }}
        isAr={isAr}
      />
    </div>
  );
}

import React, { useState, useEffect, useMemo } from 'react';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import { canAccessAction } from '../config/appArchitecture';
import {
  Landmark,
  Settings,
  ExternalLink,
  Search,
  BookOpen,
  FileSpreadsheet,
  FileText,
  CalendarDays,
  ArrowRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  TrendingUp,
  Save,
  X,
  Printer,
} from 'lucide-react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import {
  BANK_ACCOUNT_NATURES,
  BANK_NATURE_MAP,
  inferBankGroup,
  resolveBankGroupBrand,
  resolveBankInstitutionLabel,
  getAccountDisplayName,
  getAccountBookBalance,
  getAccountFacilityMetrics,
  computeAccountLiveAndProjectedMetrics,
  sortBankAccountsGlobal,
} from '../utils/bankEngine';
import BanksConfigTab from './banks/BanksConfigTab';
import BankGroupAvatar from './banks/BankGroupAvatar';
import BankTransactionsJournal from './banks/BankTransactionsJournal';
import BankStatementsWorkspace from './banks/BankStatementsWorkspace';
import FolderTabs from './FolderTabs';
import FilterToggleButton from './FilterToggleButton';
import BankAccountStatementsModal from './banks/BankAccountStatementsModal';
import BankFacilitiesWorkspace from './banks/BankFacilitiesWorkspace';
import BankChequesWorkspace from './banks/BankChequesWorkspace';
import PeacockLoader from './PeacockLoader';
import AdaptiveSelect from './banks/AdaptiveSelect';
import CopyableCode from './CopyableCode';
import { useNotification } from '../context/NotificationContext';

const SHORT_NATURE_LABELS = {
  current: { ar: 'جاري', en: 'Current' },
  saving: { ar: 'توفير', en: 'Saving' },
  overdraft: { ar: 'مكشوف', en: 'Overdraft' },
  investment: { ar: 'استثمار', en: 'Investment' },
  loan: { ar: 'قرض', en: 'Loan' },
};

export default function BanksMaster({
  currentUser = {},
  permissions = {},
  onNavigateToBankMaster = () => {},
  isAr = true,
}) {
  const { showAlert } = useNotification();
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const canViewOverview = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canView', currentUser);
  const canReorderBankAccounts = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canReorderBankAccounts', currentUser);
  const canViewFacilities = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canViewFacilities', currentUser);
  const canManageFacilityPrograms = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canManageFacilityPrograms', currentUser);
  const canViewJournal = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canViewJournal', currentUser);
  const canCreateBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canCreateBankTx', currentUser);
  const canEditBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canEditBankTx', currentUser);
  const canViewStatements = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canViewStatements', currentUser);
  const canSignOffBankStatements = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canSignOffBankStatements', currentUser);
  const canViewCheques = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canViewCheques', currentUser);
  const canIssueCheque = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canIssueCheque', currentUser);
  const canPrintCheque = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canPrintCheque', currentUser);
  const canUploadChequeCopy = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canUploadChequeCopy', currentUser);
  const canCalibrateChequeTemplates = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canCalibrateChequeTemplates', currentUser);
  const canManageChequeBooks = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canManageChequeBooks', currentUser);
  const canConfigureBanks = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canConfigureBanks', currentUser);
  const canAccessConfigSubtab = canConfigureBanks || canManageFacilityPrograms || canManageChequeBooks;
  const canOpenMasterData = isGeneralAdmin || permissions?.modules?.bank_accounts !== false;

  const firstAllowedSubTab = useMemo(() => {
    if (canViewJournal) return 'journal';
    if (canViewOverview) return 'overview';
    if (canViewFacilities) return 'facilities';
    if (canViewStatements) return 'statements';
    if (canViewCheques) return 'cheques';
    if (canAccessConfigSubtab) return 'configuration';
    return 'journal';
  }, [canViewJournal, canViewOverview, canViewFacilities, canViewStatements, canViewCheques, canAccessConfigSubtab]);

  const [activeSubTab, setActiveSubTab] = useState(() => {
    if (typeof window !== 'undefined') {
      if (window.__appFocusBankTxId) return 'journal';
      if (window.__appFocusBanks?.subTab && ['journal', 'overview', 'facilities', 'statements', 'cheques', 'configuration'].includes(window.__appFocusBanks.subTab)) {
        return window.__appFocusBanks.subTab;
      }
      const sub = getScopedHashParams(['banks']).get('subTab');
      if (['journal', 'overview', 'facilities', 'statements', 'cheques', 'configuration'].includes(sub)) return sub;
    }
    return 'journal';
  }); // 'journal' | 'overview' | 'facilities' | 'statements' | 'cheques' | 'configuration'

  const VALID_STATEMENTS_VIEWS = new Set(['DONE', 'UPCOMING', 'ALL', 'FORECAST']);
  const VALID_CHEQUES_VIEWS = new Set(['register', 'books', 'studio']);
  const VALID_CONFIG_VIEWS = new Set(['accounts', 'rules', 'cheque_books', 'facilities', 'counterparties']);

  const [statementsView, setStatementsView] = useState(() => {
    if (typeof window === 'undefined') return 'DONE';
    const v = window.__appFocusBanks?.subSubTab || getScopedHashParams(['banks']).get('subSubTab') || getScopedHashParams(['banks']).get('view') || '';
    return VALID_STATEMENTS_VIEWS.has(v) ? v : 'DONE';
  });
  const [chequesView, setChequesView] = useState(() => {
    if (typeof window === 'undefined') return 'register';
    const v = window.__appFocusBanks?.subSubTab || getScopedHashParams(['banks']).get('subSubTab') || getScopedHashParams(['banks']).get('view') || '';
    return VALID_CHEQUES_VIEWS.has(v) ? v : 'register';
  });
  const [configView, setConfigView] = useState(() => {
    const fallback = canConfigureBanks ? 'accounts' : canManageFacilityPrograms ? 'facilities' : canManageChequeBooks ? 'cheque_books' : 'accounts';
    if (typeof window === 'undefined') return fallback;
    const v = window.__appFocusBanks?.subSubTab || getScopedHashParams(['banks']).get('subSubTab') || getScopedHashParams(['banks']).get('view') || '';
    return VALID_CONFIG_VIEWS.has(v) ? v : fallback;
  });
  const [facilitiesFocusAccountId, setFacilitiesFocusAccountId] = useState('');
  const [journalAccountSeed, setJournalAccountSeed] = useState('all');
  const [journalFilterSeed, setJournalFilterSeed] = useState(null);
  const [statementsModalAccountId, setStatementsModalAccountId] = useState('');
  const [banksList, setBanksList] = useState([]);
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [draftOrderIds, setDraftOrderIds] = useState([]);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [draggedOrderId, setDraggedOrderId] = useState('');
  const [reorderStatusAnnouncement, setReorderStatusAnnouncement] = useState('');
  const [bankConfig, setBankConfig] = useState({});
  const [bankTransactions, setBankTransactions] = useState([]);
  const [bankStatements, setBankStatements] = useState([]);
  const [accountsList, setAccountsList] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [suppliersList, setSuppliersList] = useState([]);
  const [cashSafesList, setCashSafesList] = useState([]);
  const [costCentersList, setCostCentersList] = useState([]);
  const [accountingLinks, setAccountingLinks] = useState({});
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  const [natureFilter, setNatureFilter] = useState('all');

  useEffect(() => {
    const syncFromHash = () => {
      const hp = getScopedHashParams(['banks']);
      const sub = hp.get('subTab');
      const subSub = hp.get('subSubTab') || hp.get('view') || '';
      if (['overview', 'facilities', 'journal', 'statements', 'cheques', 'configuration'].includes(sub)) {
        setActiveSubTab(sub);
      }
      if (sub === 'statements' && VALID_STATEMENTS_VIEWS.has(subSub)) setStatementsView(subSub);
      if (sub === 'cheques' && VALID_CHEQUES_VIEWS.has(subSub)) setChequesView(subSub);
      if (sub === 'configuration' && VALID_CONFIG_VIEWS.has(subSub)) setConfigView(subSub);
    };
    const onFocusBankTx = (e) => {
      if (e?.detail?.mobileUpload || e?.detail?.subTab === 'cheques') {
        setActiveSubTab('cheques');
        setChequesView('register');
        return;
      }
      setActiveSubTab('journal');
    };
    const onMobileUploadCheque = () => {
      setActiveSubTab('cheques');
      setChequesView('register');
    };
    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('app_focus_bank_tx', onFocusBankTx);
    window.addEventListener('app_mobile_upload_cheque', onMobileUploadCheque);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('app_focus_bank_tx', onFocusBankTx);
      window.removeEventListener('app_mobile_upload_cheque', onMobileUploadCheque);
    };
  }, []);

  useEffect(() => {
    const allowedMap = {
      overview: canViewOverview,
      facilities: canViewFacilities,
      journal: canViewJournal,
      statements: canViewStatements,
      cheques: canViewCheques,
      configuration: canAccessConfigSubtab,
    };
    if (!allowedMap[activeSubTab] && firstAllowedSubTab && firstAllowedSubTab !== activeSubTab) {
      setActiveSubTab(firstAllowedSubTab);
    }
  }, [
    activeSubTab,
    canViewOverview,
    canViewFacilities,
    canViewJournal,
    canViewStatements,
    canViewCheques,
    canAccessConfigSubtab,
    firstAllowedSubTab,
  ]);

  useEffect(() => {
    const activeSubSub =
      activeSubTab === 'statements'
        ? statementsView
        : activeSubTab === 'cheques'
        ? chequesView
        : activeSubTab === 'configuration'
        ? configView
        : '';
    syncTabHashParams(['banks'], 'finance', (params) => {
      params.set('subTab', activeSubTab);
      if (activeSubSub) {
        params.set('subSubTab', activeSubSub);
      } else {
        params.delete('subSubTab');
      }
      params.delete('view');
    });
  }, [activeSubTab, statementsView, chequesView, configView]);

  const handleSelectSubTab = (nextSub) => {
    setActiveSubTab(nextSub);
    syncTabHashParams(['banks'], 'finance', (params) => {
      params.set('subTab', nextSub);
      const nextSubSub =
        nextSub === 'statements'
          ? statementsView
          : nextSub === 'cheques'
          ? chequesView
          : nextSub === 'configuration'
          ? configView
          : '';
      if (nextSubSub) params.set('subSubTab', nextSubSub);
      else params.delete('subSubTab');
    });
  };

  useEffect(() => {
    const logListenerError = (name) => (err) => {
      console.error(`[Firestore listener error] ${name}:`, err);
    };

    const unsubBanks = onSnapshot(
      collection(db, 'corporate_banks'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((d) => !d.isDeleted);
        setBanksList(sortBankAccountsGlobal(list));
      },
      logListenerError('corporate_banks')
    );

    const unsubConfig = onSnapshot(
      doc(db, 'system_config', 'bank_configuration'),
      (snap) => {
        if (snap.exists()) {
          setBankConfig(snap.data() || {});
        }
      },
      logListenerError('bank_configuration')
    );

    const unsubBankTxs = onSnapshot(
      collection(db, 'bank_transactions'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((d) => !d.isDeleted);
        list.sort((a, b) => {
          const cmpDate = String(b.postingDate || '').localeCompare(String(a.postingDate || ''));
          if (cmpDate !== 0) return cmpDate;
          return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        });
        setBankTransactions(list);
      },
      logListenerError('bank_transactions')
    );

    const unsubStatements = onSnapshot(
      collection(db, 'bank_statements'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((d) => !d.isDeleted);
        list.sort((a, b) => String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')));
        setBankStatements(list);
      },
      logListenerError('bank_statements')
    );

    const unsubCoa = onSnapshot(
      collection(db, 'chart_of_accounts'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => !a.isDeleted);
        list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
        setAccountsList(list);
      },
      logListenerError('chart_of_accounts')
    );

    const unsubClients = onSnapshot(
      collection(db, 'clients'),
      (snap) => {
        setClientsList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      logListenerError('clients')
    );

    const unsubSuppliers = onSnapshot(
      collection(db, 'suppliers'),
      (snap) => {
        setSuppliersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      logListenerError('suppliers')
    );

    const unsubSafes = onSnapshot(
      collection(db, 'cash_safes'),
      (snap) => {
        setCashSafesList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      logListenerError('cash_safes')
    );

    const unsubLinks = onSnapshot(
      doc(db, 'system_config', 'accounting_links'),
      (snap) => {
        if (snap.exists()) setAccountingLinks(snap.data() || {});
      },
      logListenerError('accounting_links')
    );

    const unsubCC = onSnapshot(
      doc(db, 'system_config', 'cost_centers'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          setCostCentersList(Array.isArray(data.items) ? data.items : Array.isArray(data.list) ? data.list : []);
        }
      },
      logListenerError('cost_centers')
    );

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

  const orderedBanksInReorderMode = useMemo(() => {
    if (!isReorderMode) return filteredBanks;
    const byId = new Map(banksList.map((b) => [b.id, b]));
    const mapped = draftOrderIds.map((id) => byId.get(id)).filter(Boolean);
    const seen = new Set(mapped.map((b) => b.id));
    banksList.forEach((b) => {
      if (!seen.has(b.id)) mapped.push(b);
    });
    return mapped;
  }, [isReorderMode, filteredBanks, banksList, draftOrderIds]);

  const enterReorderMode = () => {
    setDraftOrderIds(sortBankAccountsGlobal(banksList).map((b) => b.id));
    setIsReorderMode(true);
    setReorderStatusAnnouncement(
      isAr
        ? `تم تفعيل وضع إعادة ترتيب الحسابات (${banksList.length} حساب)`
        : `Account priority reorder mode enabled (${banksList.length} accounts)`
    );
  };

  const moveReorderItem = (id, deltaOrTargetIdx, isAbsolute = false) => {
    setDraftOrderIds((prev) => {
      const idx = prev.indexOf(id);
      if (idx === -1) return prev;
      const targetIdx = isAbsolute
        ? Math.max(0, Math.min(prev.length - 1, Number(deltaOrTargetIdx) - 1))
        : Math.max(0, Math.min(prev.length - 1, idx + deltaOrTargetIdx));
      if (targetIdx === idx) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      const bank = banksList.find((b) => b.id === id);
      const label = bank ? getAccountDisplayName(bank, isAr) : id;
      setReorderStatusAnnouncement(
        isAr
          ? `تم نقل ${label} إلى الترتيب ${targetIdx + 1} من ${copy.length}`
          : `Moved ${label} to rank ${targetIdx + 1} of ${copy.length}`
      );
      return copy;
    });
  };

  const handleSaveGlobalOrder = async () => {
    if (draftOrderIds.length === 0) return;
    setIsSavingOrder(true);
    try {
      const fn = httpsCallable(functions, 'financeSaveGlobalBankOrdering');
      await fn({ orderedIds: draftOrderIds, currentUser });
      setIsReorderMode(false);
    } catch (err) {
      showAlert({ message: err?.message || 'Failed to save bank priority ordering', variant: 'error' });
    } finally {
      setIsSavingOrder(false);
    }
  };

  return (
    <div className={`space-y-3 ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Dedicated Subtle Utility Strip (Above Primary Subtabs) */}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {canOpenMasterData && (
          <button
            type="button"
            onClick={onNavigateToBankMaster}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/70 hover:bg-blue-50/70 text-slate-500 hover:text-blue-700 border border-slate-200/80 hover:border-blue-200 text-[11px] font-semibold transition cursor-pointer"
            title={isAr ? 'فتح سجل الحسابات في البيانات الأساسية لإضافة أو تعديل الحسابات' : 'Open Master Data → Bank Accounts Master'}
          >
            <ExternalLink className="h-3 w-3 shrink-0" />
            <span>{isAr ? 'إدارة الحسابات' : 'Master Accounts'}</span>
          </button>
        )}

        {canAccessConfigSubtab && (
          <button
            type="button"
            onClick={() => handleSelectSubTab('configuration')}
            aria-current={activeSubTab === 'configuration' ? 'page' : undefined}
            title={isAr ? 'التهيئة وإعدادات البنوك وبرامج التسهيلات ودفاتر الشيكات' : 'Bank settings, facility programs, and cheque books'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer border ${
              activeSubTab === 'configuration'
                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                : 'bg-white/70 text-slate-500 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Settings className={`h-3 w-3 shrink-0 ${activeSubTab === 'configuration' ? 'text-emerald-400' : 'text-slate-400'}`} />
            <span>{isAr ? 'التهيئة' : 'Configuration'}</span>
          </button>
        )}
      </div>

      {/* Browser/Folder-Style Primary Subtabs + Merged Workspace Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'الحسابات البنكية والشيكات' : 'Banks & Cheques'}
          activeId={activeSubTab}
          onChange={handleSelectSubTab}
          tabs={[
            {
              id: 'journal',
              hidden: !canViewJournal,
              icon: FileSpreadsheet,
              label: isAr ? 'سجل الحركات' : 'Journal',
              title: isAr ? 'سجل الحركات البنكية التفصيلي والقيود' : 'Bank Transactions Journal & Ledger',
              count: bankTransactions.length,
              badge: pendingBankTxCount > 0 ? (
                <span
                  title={isAr ? `${pendingBankTxCount} حركة معلقة أو متوقعة` : `${pendingBankTxCount} pending or expected transactions`}
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-amber-100 text-amber-800 border border-amber-200"
                >
                  {pendingBankTxCount} {isAr ? 'معلق' : 'pend'}
                </span>
              ) : null,
            },
            {
              id: 'overview',
              hidden: !canViewOverview,
              icon: Landmark,
              label: isAr ? 'دليل الحسابات' : 'Overview',
              title: isAr ? 'دليل الحسابات والأرصدة البنكية' : 'Accounts Directory Overview & Balances',
              count: banksList.length,
            },
            {
              id: 'facilities',
              hidden: !canViewFacilities,
              icon: TrendingUp,
              label: isAr ? 'القروض والتسهيلات' : 'Facilities',
              title: isAr ? 'القروض والتسهيلات الائتمانية وصناديق الاستثمار' : 'Loans, Overdrafts & Investment Funds',
            },
            {
              id: 'statements',
              hidden: !canViewStatements,
              icon: CalendarDays,
              label: isAr ? 'كشوف الحساب' : 'Statements',
              title: isAr ? 'كشوف الحساب البنكية ومطابقة الرصيد' : 'Bank Statements & Coverage Calendar',
              count: bankStatements.length,
            },
            {
              id: 'cheques',
              hidden: !canViewCheques,
              icon: Printer,
              label: isAr ? 'الشيكات' : 'Cheques',
              title: isAr ? 'الشيكات الصادرة ودفاترها وطباعتها' : 'Outgoing Cheques, Books & Printing',
              count: bankTransactions.filter((tx) => !tx.isDeleted && tx.tranxType === 'cheque_out').length,
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 space-y-5 relative z-10">

      {/* VIEW 1: ACCOUNTS DIRECTORY OVERVIEW */}
      {activeSubTab === 'overview' && (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div
              title={isAr ? 'إجمالي الرصيد التشغيلي للحسابات الجارية والتوفير' : 'Total operating balance across current and saving accounts'}
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs"
            >
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'الرصيد التشغيلي' : 'Operating Cash'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-emerald-700 mt-1">
                {formatMoney(kpis.operatingCash)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>

            <div
              title={isAr ? 'إجمالي قيمة صناديق الاستثمار والودائع' : 'Total valuation of investment funds and deposits'}
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs"
            >
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'صناديق الاستثمار' : 'Investments'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-violet-700 mt-1">
                {formatMoney(kpis.investmentsTotal)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>

            <div
              title={isAr ? 'إجمالي المسحوب على المكشوف (Overdraft) عبر التسهيلات النشطة' : 'Total overdraft balance drawn across active facilities'}
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs"
            >
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'السحب المكشوف' : 'Overdraft Drawn'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-amber-700 mt-1">
                {formatMoney(kpis.overdraftDrawn)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
              {kpis.overdraftHeadroom > 0 && (
                <span
                  title={isAr ? 'الحد المتاح المتبقي من السقف الائتماني' : 'Available remaining credit limit headroom'}
                  className="text-[10px] font-mono text-slate-500 block mt-0.5"
                >
                  {isAr ? 'متاح:' : 'Avail:'} {formatMoney(kpis.overdraftHeadroom)}
                </span>
              )}
            </div>

            <div
              title={isAr ? 'إجمالي التزامات القروض والتمويل القائمة' : 'Total outstanding balance of loans and financing facilities'}
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs"
            >
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'التزامات القروض' : 'Loans Balance'}
              </span>
              <div className="text-lg sm:text-xl font-black font-mono text-rose-700 mt-1">
                {formatMoney(kpis.loansOutstanding)} <span className="text-[10px] text-slate-400">EGP</span>
              </div>
            </div>
          </div>

          {/* Actions & Collapsible Filter Ribbon */}
          {(() => {
            const overviewFilterCount = [
              searchTerm.trim() !== '',
              groupFilter !== 'all',
              natureFilter !== 'all',
            ].filter(Boolean).length;

            return (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      title={isAr ? 'دليل الحسابات البنكية المطابقة للبحث والفلاتر' : 'Bank Accounts Directory matching active filters'}
                      className="text-xs font-extrabold text-slate-700"
                    >
                      {isAr ? `الحسابات البنكية (${filteredBanks.length})` : `Bank Accounts (${filteredBanks.length})`}
                    </span>
                    {overviewFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchTerm('');
                          setGroupFilter('all');
                          setNatureFilter('all');
                        }}
                        title={isAr ? 'مسح البحث وإعادة ضبط الفلاتر' : 'Clear search and reset filters'}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                      >
                        {isAr ? 'ضبط' : 'Reset'}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 ms-auto">
                    <FilterToggleButton
                      isOpen={isFiltersOpen}
                      onClick={() => setIsFiltersOpen((prev) => !prev)}
                      activeCount={overviewFilterCount}
                      isAr={isAr}
                    />

                    {canReorderBankAccounts && banksList.length > 1 && (
                      <div className="flex items-center gap-2">
                        {!isReorderMode ? (
                          <button
                            type="button"
                            onClick={enterReorderMode}
                            aria-pressed={false}
                            title={isAr ? 'ترتيب أولوية الحسابات عالمياً في جميع قوائم النظام' : 'Reorder global bank account priority across the ERP'}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                          >
                            <ArrowUpDown className="h-3.5 w-3.5 text-emerald-400" />
                            <span>{isAr ? 'ترتيب الحسابات' : 'Reorder'}</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isSavingOrder}
                              onClick={() => setIsReorderMode(false)}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>{isAr ? 'إلغاء' : 'Cancel'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSavingOrder}
                              onClick={handleSaveGlobalOrder}
                              title={isAr ? 'حفظ الترتيب العالمي لأولوية الحسابات' : 'Save global priority ordering'}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                            >
                              {isSavingOrder ? (
                                <PeacockLoader size="xxs" inline variant="white" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {isSavingOrder
                                  ? isAr ? 'جاري الحفظ...' : 'Saving...'
                                  : isAr ? 'حفظ الترتيب' : 'Save Order'}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {isFiltersOpen && (
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2.5 animate-in fade-in duration-150">
                    <div className="relative flex-1 min-w-[220px] max-w-md">
                      <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        title={isAr ? 'بحث باسم الحساب أو اسم البنك أو رقم الحساب' : 'Search by account name, bank name, or account number'}
                        placeholder={isAr ? 'بحث بالحساب أو البنك أو الرقم...' : 'Search account, bank, or #...'}
                        className="w-full ps-9 pe-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>

                    <div className="min-w-[130px]">
                      <AdaptiveSelect
                        options={[
                          { value: 'all', label: isAr ? 'كل البنوك' : 'All Banks' },
                          ...bankGroups.map((g) => ({ value: g, label: resolveBankInstitutionLabel(g, bankConfig, isAr) })),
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
                      disabled={isReorderMode}
                      title={isAr ? 'تصفية حسب نوع الحساب البنكي' : 'Filter by bank account nature'}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                    >
                      <option value="all">{isAr ? 'كل الأنواع' : 'All Natures'}</option>
                      {BANK_ACCOUNT_NATURES.map((nat) => {
                        const shortNat = SHORT_NATURE_LABELS[nat.id];
                        return (
                          <option key={nat.id} value={nat.id}>
                            {shortNat ? (isAr ? shortNat.ar : shortNat.en) : (isAr ? nat.labelAr : nat.labelEn)}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}
              </div>
            );
          })()}

          <p role="status" className="sr-only">
            {reorderStatusAnnouncement}
          </p>

          {isReorderMode && (
            <div
              title={
                isAr
                  ? 'اسحب البطاقات أو استخدم الأسهم أو الرقم. الحساب #1 يصبح الحساب الرئيسي للتشغيل اليومي ويظهر أولاً في جميع قوائم النظام.'
                  : 'Drag cards or use arrows/rank controls. Rank #1 is assigned as MAIN ACCOUNT for daily operations and listed first across the ERP.'
              }
              className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-950 flex flex-wrap items-center justify-between gap-2"
            >
              <span>{isAr ? 'وضع ترتيب الأولوية' : 'Priority Reorder Mode'}</span>
              <span className="text-[11px] font-medium text-indigo-800">
                {isAr ? '#1 = الحساب الرئيسي' : '#1 = Main Account'}
              </span>
            </div>
          )}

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
                    <span>{isAr ? brand.nameAr : brand.nameEn}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Account Cards */}
          {filteredBanks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center space-y-3">
              <Landmark className="h-10 w-10 mx-auto text-slate-300" />
              <p
                title={
                  banksList.length === 0
                    ? (isAr
                        ? 'افتح تبويب التهيئة لاستيراد الـ ٢٥ حساباً من شيت BANKS 25-26 أو أضف حساباً من البيانات الأساسية.'
                        : 'Open the Configuration tab to import the 25 accounts from BANKS 25-26 or add via Master Data.')
                    : (isAr ? 'جرب تعديل كلمات البحث أو الفلاتر النشطة.' : 'Try adjusting search terms or active filters.')
                }
                className="text-xs font-bold text-slate-500"
              >
                {banksList.length === 0
                  ? (isAr ? 'لا توجد حسابات بنكية' : 'No Bank Accounts')
                  : (isAr ? 'لا توجد نتائج مطابقة' : 'No Matching Accounts')}
              </p>
              {banksList.length === 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectSubTab('configuration')}
                  title={isAr ? 'الانتقال إلى التهيئة والإعدادات لاستيراد أو إعداد الحسابات البنكية' : 'Open Configuration to import or configure bank accounts'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{isAr ? 'فتح التهيئة' : 'Open Config'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {orderedBanksInReorderMode.map((bank, cardIndex) => {
                const bankGroup = inferBankGroup(bank);
                const brand = resolveBankGroupBrand(bankGroup, bankConfig);
                const natureKey = bank.accountType || 'current';
                const natureMeta = BANK_NATURE_MAP[natureKey] || BANK_NATURE_MAP.current;
                const shortNat = SHORT_NATURE_LABELS[natureKey];
                const metrics = getAccountFacilityMetrics(bank);
                const liveMetrics = computeAccountLiveAndProjectedMetrics(bank, bankTransactions);
                const bookBalance = getAccountBookBalance(bank);
                const activeBooksCount = chequeBooksByAccount[bank.id] || 0;
                const stmtCount = statementsCountByAccount[bank.id] || 0;

                return (
                  <div
                    key={bank.id}
                    draggable={isReorderMode}
                    onDragStart={isReorderMode ? () => setDraggedOrderId(bank.id) : undefined}
                    onDragOver={isReorderMode ? (e) => e.preventDefault() : undefined}
                    onDrop={
                      isReorderMode
                        ? (e) => {
                            e.preventDefault();
                            if (draggedOrderId && draggedOrderId !== bank.id) {
                              moveReorderItem(draggedOrderId, cardIndex + 1, true);
                            }
                            setDraggedOrderId('');
                          }
                        : undefined
                    }
                    className={`bg-white border rounded-3xl p-4 shadow-2xs transition flex flex-col justify-between space-y-3.5 ${
                      isReorderMode
                        ? cardIndex === 0
                          ? 'border-brand-400 ring-2 ring-brand-200 cursor-grab'
                          : 'border-brand-200 hover:shadow-md cursor-grab'
                        : 'border-slate-200 hover:shadow-md'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="md" />
                          <div className="min-w-0">
                            <h4 className="font-extrabold text-sm text-slate-900 truncate">
                              {getAccountDisplayName(bank, isAr)}
                            </h4>
                            <div className="mt-0.5">
                              <CopyableCode
                                code={bank.accountNumber || bank.id}
                                title={isAr ? 'رقم الحساب البنكي' : 'Bank account number'}
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span
                                title={bankGroup}
                                style={{
                                  backgroundColor: brand.secondaryColor,
                                  borderColor: brand.primaryColor,
                                  color: brand.textColor,
                                }}
                                className="text-[10px] font-black px-1.5 py-0.5 rounded border max-w-[165px] truncate"
                              >
                                {isAr ? brand.nameAr : brand.nameEn}
                              </span>
                              <span
                                title={isAr ? natureMeta.descAr : natureMeta.descEn}
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${natureMeta.badgeClass}`}
                              >
                                {shortNat ? (isAr ? shortNat.ar : shortNat.en) : (isAr ? natureMeta.labelAr : natureMeta.labelEn)}
                              </span>
                              {bank.isCps && (
                                <span
                                  title={isAr ? 'حساب مدفوعات حكومية / ضريبية (CPS)' : 'Government / tax CPS payment account'}
                                  className="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200"
                                >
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
                          <span
                            title={isAr ? 'الرصيد الحالي (المنفذ) في الدفاتر' : 'Cleared Book Balance'}
                            className="text-[10px] font-bold text-slate-400 block"
                          >
                            {isAr ? 'الرصيد الحالي' : 'Book Balance'}
                          </span>
                          <span className={`font-mono font-black text-base ${bookBalance < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                            {formatMoney(bookBalance)}
                          </span>
                          {liveMetrics.pendingCount > 0 && (
                            <span
                              title={isAr ? 'الرصيد المتوقع شاملاً الحركات المعلقة' : 'Projected balance including pending transactions'}
                              className="text-[10px] font-mono font-bold text-amber-700 block mt-0.5"
                            >
                              {isAr ? 'متوقع:' : 'Proj:'} {formatMoney(liveMetrics.projectedBalance)} ({liveMetrics.pendingCount})
                            </span>
                          )}
                        </div>
                        <div className="text-end">
                          <span
                            title={isAr ? 'الرصيد الافتتاحي للحساب' : 'Opening balance'}
                            className="text-[10px] font-bold text-slate-400 block"
                          >
                            {isAr ? 'الافتتاحي' : 'Opening'}
                          </span>
                          <span className="font-mono font-bold text-xs text-slate-600">
                            {formatMoney(bank.openingBalance || 0)}
                          </span>
                        </div>
                      </div>

                      {bank.accountType === 'overdraft' && metrics.creditLimit > 0 && (
                        <div
                          title={isAr ? 'المتاح من السقف الائتماني المعتمد' : 'Available credit limit headroom'}
                          className="text-[11px] bg-amber-50 border border-amber-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-amber-950"
                        >
                          <span>{isAr ? 'المتاح:' : 'Available:'}</span>
                          <span className="font-mono">{formatMoney(metrics.availableHeadroom)} / {formatMoney(metrics.creditLimit)}</span>
                        </div>
                      )}

                      {bank.accountType === 'loan' && metrics.installmentAmount > 0 && (
                        <div
                          title={isAr ? 'القسط الدوري المستحق للقرض' : 'Periodic loan installment amount'}
                          className="text-[11px] bg-rose-50 border border-rose-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-rose-900"
                        >
                          <span>{isAr ? 'القسط:' : 'Installment:'}</span>
                          <span className="font-mono">{formatMoney(metrics.installmentAmount)}</span>
                        </div>
                      )}

                      {bank.accountType === 'investment' && bank.unitBased && metrics.heldUnits > 0 && (
                        <div
                          title={isAr ? 'عدد الوحدات المملوكة في صندوق الاستثمار' : 'Held investment fund units'}
                          className="text-[11px] bg-violet-50 border border-violet-200/70 rounded-xl px-3 py-2 flex items-center justify-between font-bold text-violet-900"
                        >
                          <span>{isAr ? 'الوحدات:' : 'Units:'}</span>
                          <span className="font-mono">{metrics.heldUnits}</span>
                        </div>
                      )}
                    </div>

                    {isReorderMode && (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-900 text-white text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-sm">#{cardIndex + 1}</span>
                          {cardIndex === 0 && (
                            <span
                              title={isAr ? 'الحساب الرئيسي للتشغيل اليومي (MAIN ACCOUNT)' : 'MAIN ACCOUNT for daily operations'}
                              className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black"
                            >
                              {isAr ? 'الرئيسي' : 'MAIN'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            placeholder="0"
                            min={1}
                            max={orderedBanksInReorderMode.length}
                            value={cardIndex + 1}
                            onChange={(e) => {
                              const nextRank = Number(e.target.value);
                              if (Number.isFinite(nextRank) && nextRank >= 1) {
                                moveReorderItem(bank.id, nextRank, true);
                              }
                            }}
                            aria-label={isAr ? 'ترتيب الحساب' : 'Account Rank'}
                            className="w-12 px-1.5 py-0.5 rounded-lg bg-white/15 border border-white/25 text-center font-mono text-xs text-white"
                          />
                          <button
                            type="button"
                            disabled={cardIndex === 0}
                            onClick={() => moveReorderItem(bank.id, -1, false)}
                            aria-label={isAr ? 'تحريك لأعلى' : 'Move Up'}
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={cardIndex === orderedBanksInReorderMode.length - 1}
                            onClick={() => moveReorderItem(bank.id, 1, false)}
                            aria-label={isAr ? 'تحريك لأسفل' : 'Move Down'}
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      {bank.id && bank.id !== bank.accountNumber ? (
                        <CopyableCode
                          code={bank.id}
                          title={isAr ? 'كود الحساب' : 'Account code'}
                        />
                      ) : (
                        <span />
                      )}
                      {!isReorderMode && (
                        <div className="flex items-center gap-1.5">
                          {canViewFacilities && ['loan', 'overdraft', 'investment'].includes(bank.accountType) && (
                            <button
                              type="button"
                              onClick={() => {
                                setFacilitiesFocusAccountId(bank.id);
                                handleSelectSubTab('facilities');
                              }}
                              title={isAr ? 'إدارة التسهيل الائتماني أو القرض أو الصندوق' : 'Manage facility, loan, or investment fund'}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 font-bold transition cursor-pointer"
                            >
                              <TrendingUp className="h-3 w-3" />
                              <span>{isAr ? 'إدارة' : 'Manage'}</span>
                            </button>
                          )}
                          {canViewStatements && (
                            <button
                              type="button"
                              onClick={() => setStatementsModalAccountId(bank.id)}
                              title={isAr ? 'عرض كشوف الحساب وتغطية الفترات' : 'View bank statements and period coverage'}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 text-slate-800 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 font-bold transition cursor-pointer"
                            >
                              <FileText className="h-3 w-3" />
                              <span>{isAr ? 'كشوف الحساب' : 'Statements'}</span>
                              {stmtCount > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white font-mono text-[10px]">
                                  {stmtCount}
                                </span>
                              )}
                            </button>
                          )}
                          {canViewJournal && (
                            <button
                              type="button"
                              onClick={() => {
                                setJournalAccountSeed(bank.id);
                                handleSelectSubTab('journal');
                              }}
                              title={isAr ? 'فتح سجل حركات هذا الحساب' : 'Open transactions journal for this account'}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-brand-600 hover:bg-brand-700 text-white font-bold transition cursor-pointer"
                            >
                              <span>{isAr ? 'الحركات' : 'Journal'}</span>
                              <ArrowRight className={`h-2.5 w-2.5 ${isAr ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 1B: LOANS, OVERDRAFTS & INVESTMENT FUNDS */}
      {activeSubTab === 'facilities' && (
        <BankFacilitiesWorkspace
          banksList={banksList}
          bankConfig={bankConfig}
          bankTransactions={bankTransactions}
          currentUser={currentUser}
          permissions={permissions}
          initialFocusAccountId={facilitiesFocusAccountId}
          onClearInitialFocusAccount={() => setFacilitiesFocusAccountId('')}
          onOpenJournalForAccount={(accountId) => {
            setJournalAccountSeed(accountId);
            handleSelectSubTab('journal');
          }}
          onOpenTxInJournal={(txId) => {
            if (typeof window !== 'undefined' && txId) window.__appFocusBankTxId = txId;
            setJournalAccountSeed('all');
            handleSelectSubTab('journal');
          }}
          isAr={isAr}
        />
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
          canSignOffBankStatements={canSignOffBankStatements}
          currentUser={currentUser}
          reviewMode={statementsView}
          onReviewModeChange={setStatementsView}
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
          onOpenTxInJournal={(txId) => {
            if (typeof window !== 'undefined' && txId) window.__appFocusBankTxId = txId;
            setJournalAccountSeed('all');
            handleSelectSubTab('journal');
          }}
          isAr={isAr}
        />
      )}

      {/* VIEW 3B: OUTGOING CHEQUES & PRINTING */}
      {activeSubTab === 'cheques' && canViewCheques && (
        <BankChequesWorkspace
          banksList={banksList}
          bankConfig={bankConfig}
          bankTransactions={bankTransactions}
          suppliersList={suppliersList}
          currentUser={currentUser}
          canCreateBankTx={canIssueCheque}
          canEditBankTx={canIssueCheque}
          canPrintCheque={canPrintCheque}
          canUploadChequeCopy={canUploadChequeCopy}
          canCalibrateChequeTemplates={canCalibrateChequeTemplates}
          canManageChequeBooks={canManageChequeBooks || canConfigureBanks}
          viewMode={chequesView}
          onViewModeChange={setChequesView}
          onOpenConfigChequeBooks={() => {
            setConfigView('cheque_books');
            handleSelectSubTab('configuration');
          }}
          onOpenTxInJournal={(txId) => {
            if (typeof window !== 'undefined' && txId) window.__appFocusBankTxId = txId;
            setJournalAccountSeed('all');
            handleSelectSubTab('journal');
          }}
          isAr={isAr}
        />
      )}

      {/* VIEW 4: SECONDARY CONFIGURATION TAB */}
      {activeSubTab === 'configuration' && canAccessConfigSubtab && (
        <BanksConfigTab
          banksList={banksList}
          bankConfig={bankConfig}
          currentUser={currentUser}
          canEditConfig={canConfigureBanks}
          canManageFacilityPrograms={canManageFacilityPrograms}
          canManageChequeBooks={canManageChequeBooks}
          canOpenMasterData={canOpenMasterData}
          subSection={configView}
          onSubSectionChange={setConfigView}
          onNavigateToBankMaster={onNavigateToBankMaster}
          isAr={isAr}
        />
      )}
        </div>
      </div>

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
        canSignOffBankStatements={canSignOffBankStatements}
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
        onOpenTxInJournal={(txId) => {
          setStatementsModalAccountId('');
          if (typeof window !== 'undefined' && txId) window.__appFocusBankTxId = txId;
          setJournalAccountSeed('all');
          handleSelectSubTab('journal');
        }}
        isAr={isAr}
      />
    </div>
  );
}

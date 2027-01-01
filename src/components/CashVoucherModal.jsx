import React, { useState, useEffect, useMemo } from 'react';
import SplitUploadQrButton from './SplitUploadQrButton';
import { useTranslation } from 'react-i18next';
import {
  X,
  PlusCircle,
  Coins,
  Receipt,
  FileText,
  Upload,
  AlertTriangle,
  CheckCircle2,
  Paperclip,
  Trash2,
  Building2,
  Users,
  ShieldCheck,
  Wand2,
  ArrowRightLeft,
  ArrowUpRight,
  ArrowDownLeft,
  CheckSquare,
  Square,
  Calendar,
  Layers,
  Printer,
  Clock,
  ChevronDown
} from 'lucide-react';
import PayrollChipsPickerModal from './hr/PayrollChipsPickerModal';
import { SUSPENSE_GL_CODE, AUTO_ROUTED_CASH_TYPES, resolveEffectiveAccountingDate, hasPeriodOverride } from '../utils/glRoutingHelpers';
import { collection, doc, query, where, getDocs, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, functions } from '../firebase.js';
import { httpsCallable } from 'firebase/functions';
import {
  EGP_DENOMINATIONS,
  CASH_TRANSACTION_TYPES,
  MAIN_GL_ACCOUNTS,
  SAFE_THEMES,
  calculateBanknoteTotal,
  validateBanknoteMatch,
  checkSufficientBanknotes,
  postCashVoucher,
  saveChartAccount,
  resolveAccountMasterRole,
  normalizeAccountAttributes
} from '../utils/cashLedgerEngine.js';
import SearchableSelect from './SearchableSelect.jsx';
import { tafqeetArabic } from '../utils/tafqeet.js';
import { fileToDataUrl } from '../firebase.js';
import {
  DOC_TYPES,
  formatSerialWithPrefix,
  extractInvoiceSubtotalBreakdown
} from '../utils/salesInvoicingEngine.js';
import {
  resolveMainClientDisplayName,
  resolveHumanBranchLabel,
  buildClientSubAccountOptions,
  buildClientBranchOptions,
  filterClientInvoicesByBranch,
} from '../utils/clientDirectoryHelpers.js';
import {
  resolveActiveContractForClient,
  computeInvoiceDueDate,
  computeAutoDeductionVouchers,
  sanitizeFirestorePayload,
  sanitizeVoucherDocId,
  normalizeDateStr,
  round2
} from '../utils/clientContractsEngine.js';
import {
  isVirtualSafe,
  computeVirtualSafeFee,
  evaluateLimitWarnings,
} from '../utils/virtualSafeHelpers.js';
import { getCairoTodayDateKey } from '../utils/cairoTime.js';

export default function CashVoucherModal({
  safe,
  allSafes = [],
  suppliersList = [],
  workersList = [],
  clientsList = [],
  accountingLinks: propAccountingLinks = null,
  accountsMaster: propAccountsMaster = [],
  currentUser,
  isOpen,
  initialType = 'disbursement',
  initialClientId = '',
  limitUsage = {},
  onClose,
  onSuccess
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const safeIsVirtual = isVirtualSafe(safe);

  // Virtual safe optional fee / RRN / counterparty handle
  const [feeInput, setFeeInput] = useState('');
  const [feeManuallyEdited, setFeeManuallyEdited] = useState(false);
  const [transferRef, setTransferRef] = useState('');
  const [counterpartyHandle, setCounterpartyHandle] = useState('');

  // 1. Strict Directional Lock
  const lockedDirection = initialType === 'collection' ? 'in' : 'out';
  const isOutflow = lockedDirection === 'out';
  const isInflow = lockedDirection === 'in';

  // Available types strictly filtered by direction (excluding custodies, advances & inter-safe transfers which are handled in dedicated workflows)
  const availableTypes = useMemo(() => {
    return CASH_TRANSACTION_TYPES.filter(
      (t) =>
        t.direction === lockedDirection &&
        !['custody_issue', 'custody_settle', 'salary_advance', 'advance_settle', 'change_exchange', 'balance_adjustment', 'safe_transfer', 'bank_transfer'].includes(t.id)
    );
  }, [lockedDirection]);

  const [voucherType, setVoucherType] = useState(() => {
    if (initialType === 'collection') return 'collection';
    return 'disbursement';
  });

  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('EGP');
  const [exchangeRate, setExchangeRate] = useState(1);
  const [showCurrencyDetails, setShowCurrencyDetails] = useState(false);

  // Outgoing unaligned/insufficient banknote two-step Draft prompt & Save+Print intent
  const submitIntentRef = React.useRef('save'); // 'save' | 'save_and_print'
  const [draftPrompt, setDraftPrompt] = useState({
    step: 0, // 0 = closed, 1 = confirm save as draft, 2 = choose final vs future draft
    selectedDraftMode: 'final_je_posted', // 'final_je_posted' | 'future_unposted'
    pendingIntent: 'save',
  });

  // Banknotes breakdown state
  const [denominations, setDenominations] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });

  // Subscribe to accounting links if not passed via props
  const [internalAccountingLinks, setInternalAccountingLinks] = useState(null);
  useEffect(() => {
    if (propAccountingLinks) return;
    const unsub = onSnapshot(doc(db, 'system_config', 'accounting_links'), (snap) => {
      if (snap.exists()) setInternalAccountingLinks(snap.data());
    });
    return () => unsub();
  }, [propAccountingLinks]);

  const accountingLinks = propAccountingLinks || internalAccountingLinks || null;

  // Real-time synchronization of chart_of_accounts collection if not provided as prop
  const [customAccounts, setCustomAccounts] = useState(propAccountsMaster || []);
  useEffect(() => {
    if (propAccountsMaster && propAccountsMaster.length > 0) {
      setCustomAccounts(propAccountsMaster);
      return;
    }
    const unsub = onSnapshot(collection(db, 'chart_of_accounts'), (snap) => {
      const list = snap.docs.map((d) => normalizeAccountAttributes({ id: d.id, ...d.data() }));
      setCustomAccounts(list);
    });
    return () => unsub();
  }, [propAccountsMaster]);

  const accountsMaster = (propAccountsMaster && propAccountsMaster.length > 0) ? propAccountsMaster : customAccounts;

  const defaultSupplierAccount = useMemo(() => {
    return accountingLinks?.suppliersAccount?.primaryCode || accountingLinks?.suppliersAccount?.code || '2020101';
  }, [accountingLinks]);

  const defaultSupplierAdvanceAccount = useMemo(() => {
    return accountingLinks?.supplierAdvancesAccount?.primaryCode || accountingLinks?.supplierAdvancesAccount?.code || '1020407';
  }, [accountingLinks]);

  const defaultClientAccount = useMemo(() => {
    return accountingLinks?.clientsAccount?.primaryCode || accountingLinks?.clientsAccount?.code || '1020301';
  }, [accountingLinks]);

  const defaultClientAdvanceAccount = useMemo(() => {
    return accountingLinks?.customerAdvancesAccount?.primaryCode || accountingLinks?.customerAdvancesAccount?.code || '2020205';
  }, [accountingLinks]);

  // Two-Tier Accounting state (generic disbursement starts collapsed on 1020499 Pending GL)
  const [mainAccount, setMainAccount] = useState(() => (initialType === 'collection' ? '2020205' : SUSPENSE_GL_CODE));
  const [subAccountId, setSubAccountId] = useState('');
  const [subAccountName, setSubAccountName] = useState('');
  const [targetSafeId, setTargetSafeId] = useState('');
  const [showGlRouting, setShowGlRouting] = useState(false);
  const [accountingMonth, setAccountingMonth] = useState(() => new Date().toISOString().slice(0, 7));

  // Prepared Payment / Collection Vouchers from #dues_tracking
  const [preparedVouchers, setPreparedVouchers] = useState([]);
  const [selectedPreparedBatchId, setSelectedPreparedBatchId] = useState('');

  // Salaries specific state
  const [payrollPeriod, setPayrollPeriod] = useState(() => {
    const d = new Date();
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  });

  // Clients specific state
  const [clientReference, setClientReference] = useState('');
  const [payrollChipsOpen, setPayrollChipsOpen] = useState(false);
  const [clientCollectionMode, setClientCollectionMode] = useState('advance'); // 'invoices' | 'advance' (defaults In-Advance until linked or Prepared Voucher selected)
  const [selectedClientBranchId, setSelectedClientBranchId] = useState('all');
  const [clientInvoices, setClientInvoices] = useState([]);
  const [selectedClientInvoices, setSelectedClientInvoices] = useState({});
  const [loadingClientInvoices, setLoadingClientInvoices] = useState(false);
  const [clientOpenDeductions, setClientOpenDeductions] = useState([]);
  const [selectedClientDeductions, setSelectedClientDeductions] = useState({});

  // Tax classification state
  const [taxDocumentType, setTaxDocumentType] = useState('no_document');
  const [taxInvoiceNumber, setTaxInvoiceNumber] = useState('');
  const [vendorTaxId, setVendorTaxId] = useState('');
  const [vatRate, setVatRate] = useState(14);
  const [withholdingRate, setWithholdingRate] = useState(1);

  // Notes & Attachments state
  const [description, setDescription] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [isUploading, setIsUploading] = useState(false);

  // Approval option
  const [requiresApproval, setRequiresApproval] = useState(false);

  // Form handling state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Sync when initialType changes or default accounts resolve
  useEffect(() => {
    setSelectedPreparedBatchId('');
    setShowGlRouting(false);
    if (initialType === 'collection') {
      setVoucherType('collection');
      setClientCollectionMode('advance');
      setMainAccount(defaultClientAdvanceAccount);
    } else if (initialType === 'supplier_payment') {
      setVoucherType('disbursement');
      setMainAccount(defaultSupplierAdvanceAccount);
    } else {
      setVoucherType('disbursement');
      setMainAccount(SUSPENSE_GL_CODE);
    }
  }, [initialType, defaultClientAdvanceAccount, defaultSupplierAdvanceAccount]);

  // Subscribe to open Prepared Vouchers from #dues_tracking while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const q = query(collection(db, 'dues_batches'), where('executionStatus', '==', 'prepared_for_treasury'));
    const unsub = onSnapshot(q, (snap) => {
      setPreparedVouchers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [isOpen]);

  // Pre-select client when launched from Client Receivables Sub-Tab
  useEffect(() => {
    if (!isOpen || initialType !== 'collection' || !initialClientId) return;
    const cl = clientsList.find((c) => c.id === initialClientId);
    setSubAccountId(initialClientId);
    if (cl) {
      setSubAccountName(resolveMainClientDisplayName(cl, isAr) || cl.id);
    } else {
      setSubAccountName(initialClientId);
    }
  }, [isOpen, initialType, initialClientId, clientsList, isAr]);

  // Handle target safe default for safe transfers and default GL to internal_transfer
  useEffect(() => {
    if (voucherType === 'safe_transfer') {
      setMainAccount('internal_transfer');
      const otherSafe = allSafes.find((s) => s.id !== safe?.id);
      if (otherSafe) setTargetSafeId(otherSafe.id);
    }
  }, [voucherType, allSafes, safe]);

  // Derive account role dynamically
  const accountRole = useMemo(() => {
    if (voucherType === 'safe_transfer') return 'safe';
    return resolveAccountMasterRole(mainAccount, accountsMaster, accountingLinks);
  }, [voucherType, mainAccount, accountsMaster, accountingLinks]);

  // Dynamic Chart of Accounts & Quick Add Account State
  const [quickAccountModal, setQuickAccountModal] = useState({
    isOpen: false,
    isSub: false,
    parentAccountId: '',
    parentAccountName: '',
    code: '',
    nameAr: '',
    nameEn: '',
    subType: 'cost_center'
  });

  // Parent account codes detection (to separate summary headers from posting accounts)
  const parentCodeSet = useMemo(() => {
    const set = new Set();
    accountsMaster.forEach((acc) => {
      if (acc.parentCode) set.add(String(acc.parentCode).trim());
      if (acc.parentAccountId) set.add(String(acc.parentAccountId).trim());
    });
    return set;
  }, [accountsMaster]);

  // Main GL Account Options (Dynamically built from Chart of Accounts)
  const mainAccountOptions = useMemo(() => {
    if (!accountsMaster || accountsMaster.length === 0) {
      return MAIN_GL_ACCOUNTS.map((acc) => ({
        value: acc.id,
        label: isAr ? acc.nameAr : (acc.nameEn || acc.nameAr),
        sublabel: acc.id,
        group: isAr ? 'الحسابات القياسية' : 'Standard Accounts'
      }));
    }

    const isGenericOutflow =
      isOutflow &&
      !['custody_issue', 'custody_settle', 'salary_advance', 'advance_settle'].includes(voucherType);
    const blockedCustodyCodes = new Set(['1020401']);
    const cfgCustCode = String(
      accountingLinks?.custodiesAccount?.primaryCode ||
        accountingLinks?.custodiesAccount?.code ||
        ''
    ).trim();
    const cfgAdvCode = String(
      accountingLinks?.advancesAccount?.primaryCode ||
        accountingLinks?.advancesAccount?.code ||
        ''
    ).trim();
    if (cfgCustCode) blockedCustodyCodes.add(cfgCustCode);
    if (cfgAdvCode) blockedCustodyCodes.add(cfgAdvCode);

    const selectable = accountsMaster.filter((acc) => {
      if (acc.isActive === false) return false;
      const code = String(acc.code || acc.id).trim();
      if (isGenericOutflow && blockedCustodyCodes.has(code)) return false;
      const isParent = parentCodeSet.has(code);
      const role = resolveAccountMasterRole(code, accountsMaster, accountingLinks);
      return !isParent || Boolean(role);
    });

    const sorted = [...selectable].sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));

    return sorted.map((acc) => {
      const code = String(acc.code || acc.id).trim();
      const role = resolveAccountMasterRole(code, accountsMaster, accountingLinks);
      let group = isAr ? 'دليل الحسابات' : 'Chart of Accounts';

      if (role === 'supplier') {
        group = isAr ? 'حسابات الموردين (مشتريات)' : 'Suppliers & Purchases';
      } else if (role === 'client') {
        group = isAr ? 'حسابات العملاء (مبيعات)' : 'Clients & Sales';
      } else if (role === 'worker') {
        group = isAr ? 'حسابات الأجور والعاملين' : 'Payroll & Staff';
      } else if (acc.statement === 'income_statement' || ['3', '4', '5'].includes(code.charAt(0))) {
        group = isAr ? 'المصروفات والتكاليف' : 'Expenses & Operations';
      } else if (['1'].includes(code.charAt(0))) {
        group = isAr ? 'الأصول النقدية والمتداولة' : 'Assets & Current Accounts';
      } else if (['2'].includes(code.charAt(0))) {
        group = isAr ? 'الالتزامات والخصوم' : 'Liabilities & Payables';
      }

      return {
        value: code,
        label: `[${code}] ${isAr ? acc.nameAr : (acc.nameEn || acc.nameAr)}`,
        sublabel: code,
        group
      };
    });
  }, [accountsMaster, parentCodeSet, accountingLinks, isAr, isOutflow, voucherType]);

  // Sub-Ledger / Beneficiary Options dynamically resolved by accountRole
  const subAccountOptions = useMemo(() => {
    if (accountRole === 'supplier') {
      const fromSuppliers = suppliersList.map((s) => ({
        value: s.id,
        label: s.name || s.taxpayerLegalName || s.id,
        sublabel: s.id,
        badgeText: isAr ? 'مورد معتمد' : 'Vendor',
        isLinked: true
      }));
      const fromCOA = accountsMaster
        .filter((a) => a.subType === 'supplier' && !suppliersList.some((s) => s.id === a.id || s.id === a.code) && String(a.code || a.id) !== String(mainAccount))
        .map((a) => ({
          value: a.code || a.id,
          label: isAr ? a.nameAr : (a.nameEn || a.nameAr),
          sublabel: a.code || a.id,
          badgeText: isAr ? 'دليل الحسابات' : 'COA'
        }));
      return [...fromSuppliers, ...fromCOA];
    }

    if (accountRole === 'worker') {
      const fromWorkers = workersList.map((w) => ({
        value: w.id,
        label: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
        sublabel: w.role || (isAr ? 'موظف' : 'Staff'),
        badgeText: isAr ? 'موظف' : 'Staff'
      }));
      const fromCOA = accountsMaster
        .filter((a) => a.subType === 'worker' && !workersList.some((w) => w.id === a.id || w.id === a.code) && String(a.code || a.id) !== String(mainAccount))
        .map((a) => ({
          value: a.code || a.id,
          label: isAr ? a.nameAr : (a.nameEn || a.nameAr),
          sublabel: a.code || a.id,
          badgeText: isAr ? 'دليل الحسابات' : 'COA'
        }));
      return [...fromWorkers, ...fromCOA];
    }

    if (accountRole === 'client') {
      return buildClientSubAccountOptions({
        clientsList,
        accountsMaster,
        mainAccount,
        isAr,
      });
    }

    if (voucherType === 'safe_transfer' || accountRole === 'safe') {
      return allSafes
        .filter((s) => s.id !== safe?.id)
        .map((s) => ({
          value: s.id,
          label: isAr ? s.nameAr : (s.nameEn || s.nameAr),
          sublabel: s.id,
          badgeText: isAr ? 'خزينة' : 'Vault'
        }));
    }

    return accountsMaster
      .filter((a) => (a.parentAccountId === mainAccount || a.parentCode === mainAccount) && String(a.code || a.id) !== String(mainAccount))
      .map((a) => ({
        value: a.code || a.id,
        label: isAr ? a.nameAr : (a.nameEn || a.nameAr),
        sublabel: a.code || a.id,
        badgeText: isAr ? 'مركز تكلفة' : 'Cost Center'
      }));
  }, [accountRole, mainAccount, voucherType, suppliersList, workersList, clientsList, accountsMaster, allSafes, safe, isAr]);

  const handleOpenCreateMainAccount = (searchQuery = '') => {
    const nextSeq = accountsMaster.filter((a) => a.type === 'main').length + 5200;
    setQuickAccountModal({
      isOpen: true,
      isSub: false,
      parentAccountId: '',
      parentAccountName: '',
      code: String(nextSeq),
      nameAr: searchQuery || '',
      nameEn: '',
      subType: 'cost_center'
    });
  };

  const handleOpenCreateSubAccount = (searchQuery = '') => {
    let resolvedSubType = 'cost_center';
    if (accountRole === 'supplier') resolvedSubType = 'supplier';
    else if (accountRole === 'client') resolvedSubType = 'client';
    else if (accountRole === 'worker') resolvedSubType = 'worker';

    const parent = mainAccountOptions.find((o) => o.value === mainAccount);
    const parentCode = parent?.sublabel || mainAccount;
    const parentName = parent?.label || mainAccount;
    const subCount = accountsMaster.filter((a) => a.parentAccountId === mainAccount || a.parentCode === parentCode).length + 1;
    const code = `${parentCode}-${String(subCount).padStart(2, '0')}`;

    setQuickAccountModal({
      isOpen: true,
      isSub: true,
      parentAccountId: mainAccount,
      parentAccountName: parentName,
      code,
      nameAr: searchQuery || '',
      nameEn: '',
      subType: resolvedSubType
    });
  };

  const handleSaveQuickAccount = async (e) => {
    e.preventDefault();
    if (!quickAccountModal.nameAr.trim() || !quickAccountModal.code.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال كود واسم الحساب' : 'Please provide account code and name');
      return;
    }

    try {
      await saveChartAccount({
        id: quickAccountModal.code.trim(),
        code: quickAccountModal.code.trim(),
        nameAr: quickAccountModal.nameAr.trim(),
        nameEn: quickAccountModal.nameEn.trim() || quickAccountModal.nameAr.trim(),
        type: quickAccountModal.isSub ? 'sub' : 'main',
        subType: quickAccountModal.subType || 'cost_center',
        parentAccountId: quickAccountModal.isSub ? quickAccountModal.parentAccountId : '',
        parentCode: quickAccountModal.isSub ? quickAccountModal.parentAccountId : '',
        isActive: true
      });

      if (quickAccountModal.isSub) {
        setSubAccountId(quickAccountModal.code.trim());
        setSubAccountName(quickAccountModal.nameAr.trim());
      } else {
        setMainAccount(quickAccountModal.code.trim());
        setSubAccountId('');
        setSubAccountName('');
      }

      setQuickAccountModal({
        isOpen: false,
        isSub: false,
        parentAccountId: '',
        parentAccountName: '',
        code: '',
        nameAr: '',
        nameEn: '',
        subType: 'cost_center'
      });
    } catch (err) {
      setErrorMsg(err.message || 'Error saving account');
    }
  };

  const matchingPreparedVouchers = useMemo(() => {
    if (!subAccountId) return [];
    if (accountRole === 'supplier' && isOutflow) {
      return preparedVouchers.filter(
        (b) => b.voucherKind !== 'client_collection' && b.supplierId === subAccountId
      );
    }
    if (accountRole === 'client' && isInflow) {
      return preparedVouchers.filter(
        (b) => b.voucherKind === 'client_collection' && b.clientId === subAccountId
      );
    }
    return [];
  }, [preparedVouchers, accountRole, isOutflow, isInflow, subAccountId]);

  const activePreparedBatch = useMemo(
    () => matchingPreparedVouchers.find((b) => b.id === selectedPreparedBatchId) || null,
    [matchingPreparedVouchers, selectedPreparedBatchId]
  );

  const handleSelectPreparedBatch = (batchId) => {
    if (!batchId) {
      setSelectedPreparedBatchId('');
      if (accountRole === 'supplier' && isOutflow) {
        setMainAccount(defaultSupplierAdvanceAccount);
      } else if (accountRole === 'client' && isInflow) {
        setClientCollectionMode('advance');
        setMainAccount(defaultClientAdvanceAccount);
        setSelectedClientInvoices({});
      }
      return;
    }
    const batch = matchingPreparedVouchers.find((b) => b.id === batchId);
    if (!batch) return;
    setSelectedPreparedBatchId(batch.id);
    setAmount(String(round2(Number(batch.netReleaseAmount) || 0)));
    setCurrency('EGP');
    setExchangeRate(1);
    setTaxDocumentType(batch.isTaxOfficial ? 'taxable' : 'non_taxable');
    if (batch.notes && !description) {
      setDescription(batch.notes);
    }
    if (accountRole === 'supplier') {
      setMainAccount(defaultSupplierAccount);
    } else if (accountRole === 'client') {
      setMainAccount(defaultClientAccount);
      setClientCollectionMode('invoices');
      const allocMap = {};
      (batch.allocations || []).forEach((a) => {
        if (a?.docId) allocMap[a.docId] = Number(a.amount) || 0;
      });
      setSelectedClientInvoices(allocMap);
    }
  };

  // Load Unpaid Sales Invoices / DNs + Contractual Due Dates & Open Deductions when a client is selected
  useEffect(() => {
    setSelectedClientBranchId('all');
    if (voucherType !== 'collection' || accountRole !== 'client' || !subAccountId) {
      setClientInvoices([]);
      setSelectedClientInvoices({});
      setClientOpenDeductions([]);
      setSelectedClientDeductions({});
      return;
    }

    let isMounted = true;
    setLoadingClientInvoices(true);

    const fetchClientDocs = async () => {
      try {
        const [invSnap, contractSnap] = await Promise.all([
          getDocs(query(collection(db, 'sales_invoices'), where('clientId', '==', subAccountId))),
          getDocs(query(collection(db, 'client_contracts'), where('clientId', '==', subAccountId)))
        ]);

        const contractDocs = contractSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const contracts = contractDocs.filter((d) => !d.recordType || d.recordType === 'contract');
        const persistedDeductions = contractDocs.filter((d) => d.recordType === 'deduction');

        const activeDocs = invSnap.docs
          .map((d) => ({ id: d.id, docId: d.id, ...d.data() }))
          .filter(
            (d) =>
              !['voided', 'superseded'].includes(String(d.status || 'issued').toLowerCase()) &&
              d.isLatestVersion !== false
          );

        const todayStr = normalizeDateStr(new Date());
        const currentYear = new Date().getFullYear();

        const taxOrderIds = new Set(
          activeDocs
            .filter((d) => d.docType !== DOC_TYPES.DELIVERY_NOTE && d.orderId)
            .map((d) => String(d.orderId))
        );

        const openList = activeDocs
          .filter((d) => {
            if (d.docType === DOC_TYPES.DELIVERY_NOTE && d.orderId && taxOrderIds.has(String(d.orderId))) {
              return false;
            }
            return true;
          })
          .map((d) => {
            const breakdown = extractInvoiceSubtotalBreakdown(d);
            const grandTotal = Math.round((Number(breakdown.grandTotal) || 0) * 100) / 100;
            const paidAmount = Math.round((Number(d.paidAmount) || 0) * 100) / 100;
            const remainingAmount =
              d.remainingAmount !== undefined
                ? Math.max(0, Math.round(Number(d.remainingAmount) * 100) / 100)
                : Math.max(0, Math.round((grandTotal - paidAmount) * 100) / 100);
            const branchId = String(d.branchId || d.modelSnapshot?.buyer?.branchId || 'br_main').trim();
            const rawBranchName = d.branchName || d.modelSnapshot?.buyer?.branchName || '';
            const invDate = normalizeDateStr(d.invoiceDate || d.createdAt);
            const brandLine =
              String(d.docType || '').toLowerCase() === 'pl' || d.isPrivateLabel ? 'private_label' : 'tawoos';
            const activeContract = resolveActiveContractForClient({
              clientId: subAccountId,
              brandLine,
              date: invDate,
              contracts
            });
            const dueInfo = activeContract ? computeInvoiceDueDate(invDate, activeContract) : { dueDate: null };
            const isOverdue = Boolean(dueInfo.dueDate && dueInfo.dueDate < todayStr);

            return {
              id: d.id,
              docId: d.id,
              serialNo: d.serialNo,
              formattedSerial: formatSerialWithPrefix(d.serialNo, d.docType),
              docType: d.docType,
              orderId: d.orderId || '',
              orderNo: d.orderNo || '',
              branchId,
              rawBranchName,
              date: d.invoiceDate || String(d.createdAt || '').slice(0, 10),
              dueDate: dueInfo.dueDate,
              isOverdue,
              grandTotal,
              paidAmount,
              remainingAmount,
              paymentStatus: d.paymentStatus || (paidAmount > 0.01 ? 'partially_paid' : 'unpaid'),
              glPosted: d.glPosted === true,
            };
          })
          .filter((d) => d.remainingAmount > 0.01)
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

        const currVouchers = computeAutoDeductionVouchers({
          contracts,
          salesInvoices: activeDocs,
          persistedDeductions,
          year: currentYear,
          todayStr
        });
        const prevVouchers = computeAutoDeductionVouchers({
          contracts,
          salesInvoices: activeDocs,
          persistedDeductions,
          year: currentYear - 1,
          todayStr
        });
        const openVouchersMap = new Map();
        [...prevVouchers, ...currVouchers].forEach((v) => {
          if (v.status === 'settled' || Math.abs(Number(v.remainingAmount) || 0) <= 0.01) return;
          openVouchersMap.set(v.voucherCode, v);
        });

        if (isMounted) {
          setClientInvoices(openList);
          setClientOpenDeductions(Array.from(openVouchersMap.values()));
          setSelectedClientDeductions({});
        }
      } catch (err) {
        console.warn('Error fetching client invoices:', err);
      } finally {
        if (isMounted) setLoadingClientInvoices(false);
      }
    };

    fetchClientDocs();

    return () => {
      isMounted = false;
    };
  }, [voucherType, accountRole, subAccountId]);

  const selectedClientDoc = useMemo(() => {
    if (accountRole !== 'client' || !subAccountId) return null;
    return clientsList.find((c) => c.id === subAccountId) || null;
  }, [accountRole, subAccountId, clientsList]);

  const clientInvoicesWithBranches = useMemo(() => {
    const clientBranches = Array.isArray(selectedClientDoc?.branches) ? selectedClientDoc.branches : [];
    return clientInvoices.map((inv) => {
      const matchedBranch =
        clientBranches.find((b) => String(b?.id || 'br_main').trim() === inv.branchId) || null;
      const resolvedBranchName =
        resolveHumanBranchLabel(matchedBranch || inv.rawBranchName, isAr) ||
        (inv.branchId === 'br_main' ? (isAr ? 'الفرع الرئيسي' : 'Main Branch') : inv.branchId);
      return {
        ...inv,
        branchName: resolvedBranchName,
      };
    });
  }, [clientInvoices, selectedClientDoc, isAr]);

  const clientBranchOptions = useMemo(() => {
    return buildClientBranchOptions(selectedClientDoc, clientInvoicesWithBranches, isAr);
  }, [selectedClientDoc, clientInvoicesWithBranches, isAr]);

  const filteredClientInvoices = useMemo(() => {
    return filterClientInvoicesByBranch(clientInvoicesWithBranches, selectedClientBranchId);
  }, [clientInvoicesWithBranches, selectedClientBranchId]);

  const handleClientBranchChange = (nextBranchId) => {
    setSelectedClientBranchId(nextBranchId);
    const nextVisibleIds = new Set(
      filterClientInvoicesByBranch(clientInvoicesWithBranches, nextBranchId).map((d) => d.id)
    );
    setSelectedClientInvoices((prev) => {
      const updated = {};
      let changed = false;
      Object.entries(prev).forEach(([k, v]) => {
        if (nextVisibleIds.has(k)) updated[k] = v;
        else changed = true;
      });
      return changed ? updated : prev;
    });
  };

  useEffect(() => {
    if (String(mainAccount).trim() === defaultClientAdvanceAccount) {
      setClientCollectionMode('advance');
    } else if (String(mainAccount).trim() === defaultClientAccount && clientCollectionMode === 'advance') {
      setClientCollectionMode('invoices');
    }
  }, [mainAccount, defaultClientAdvanceAccount, defaultClientAccount]);

  const handleClientCollectionModeSwitch = (mode) => {
    setClientCollectionMode(mode);
    if (mode === 'advance') {
      setMainAccount(defaultClientAdvanceAccount);
      setSelectedClientInvoices({});
    } else {
      setMainAccount(defaultClientAccount);
    }
  };

  const handleToggleClientInvoice = (inv) => {
    setSelectedClientInvoices((prev) => {
      const updated = { ...prev };
      if (updated[inv.id] !== undefined) {
        delete updated[inv.id];
      } else {
        updated[inv.id] = inv.remainingAmount;
      }
      const prevSum = Object.values(prev).reduce((acc, v) => acc + (Number(v) || 0), 0);
      const nextSum = Math.round(Object.values(updated).reduce((acc, v) => acc + (Number(v) || 0), 0) * 100) / 100;
      const curAmt = Number(amount) || 0;
      if (nextSum > 0 && (curAmt === 0 || Math.abs(curAmt - prevSum) < 0.05)) {
        setAmount(String(nextSum));
      }
      return updated;
    });
  };

  const handleClientInvoiceAmountChange = (docId, rawVal, maxRemaining) => {
    const parsed = Math.max(0, Math.min(maxRemaining, Number(rawVal) || 0));
    setSelectedClientInvoices((prev) => ({
      ...prev,
      [docId]: Math.round(parsed * 100) / 100,
    }));
  };

  const clientAllocatedTotal = useMemo(() => {
    return (
      Math.round(
        Object.values(selectedClientInvoices).reduce((acc, v) => acc + (Number(v) || 0), 0) * 100
      ) / 100
    );
  }, [selectedClientInvoices]);

  const clientDeductionsTotal = useMemo(() => {
    return round2(
      Object.values(selectedClientDeductions).reduce((acc, v) => acc + (Number(v) || 0), 0)
    );
  }, [selectedClientDeductions]);

  const netCollectionCashExpected = useMemo(() => {
    return Math.max(0, round2(clientAllocatedTotal - clientDeductionsTotal));
  }, [clientAllocatedTotal, clientDeductionsTotal]);

  const handleToggleClientDeduction = (v) => {
    setSelectedClientDeductions((prev) => {
      const updated = { ...prev };
      if (updated[v.voucherCode] !== undefined) {
        delete updated[v.voucherCode];
      } else {
        updated[v.voucherCode] = round2(Number(v.remainingAmount) || 0);
      }
      return updated;
    });
  };

  const receiptEgpEquivalent = useMemo(() => {
    return Math.round((Number(amount) || 0) * (Number(exchangeRate) || 1) * 100) / 100;
  }, [amount, exchangeRate]);

  const clientOverpaymentRemainder = useMemo(() => {
    if (clientAllocatedTotal <= 0 || receiptEgpEquivalent <= clientAllocatedTotal + 0.01) return 0;
    return Math.round((receiptEgpEquivalent - clientAllocatedTotal) * 100) / 100;
  }, [clientAllocatedTotal, receiptEgpEquivalent]);

  // Safe theme inheritance
  const safeTheme = SAFE_THEMES[safe?.color] || SAFE_THEMES.blue;
  const safeDisplayName = isAr ? safe?.nameAr : (safe?.nameEn || safe?.nameAr);

  // Compute live banknote total
  const countedBanknotesTotal = useMemo(() => {
    return calculateBanknoteTotal(denominations);
  }, [denominations]);

  const numAmount = Number(amount) || 0;
  const isBanknoteBalanced = safeIsVirtual || currency !== 'EGP' || Math.abs(countedBanknotesTotal - numAmount) < 0.005;
  const banknoteDifference = numAmount - countedBanknotesTotal;

  // Virtual safe fee auto-calculation (company-borne, editable)
  const virtualFeeRule = useMemo(() => {
    if (!safeIsVirtual) return null;
    return isOutflow ? safe?.feeRules?.outgoing || null : safe?.feeRules?.incoming || null;
  }, [safeIsVirtual, isOutflow, safe?.feeRules]);

  const suggestedVirtualFee = useMemo(
    () => (safeIsVirtual ? computeVirtualSafeFee(virtualFeeRule, numAmount) : 0),
    [safeIsVirtual, virtualFeeRule, numAmount]
  );

  useEffect(() => {
    if (!safeIsVirtual || feeManuallyEdited) return;
    setFeeInput(suggestedVirtualFee > 0 ? String(suggestedVirtualFee) : '');
  }, [safeIsVirtual, feeManuallyEdited, suggestedVirtualFee]);

  const virtualFeeAmount = safeIsVirtual ? round2(Math.max(0, Number(feeInput) || 0)) : 0;

  const virtualLimitWarnings = useMemo(() => {
    if (!safeIsVirtual || !isOutflow || numAmount <= 0) return [];
    return evaluateLimitWarnings({
      amount: numAmount,
      limits: safe?.transactionLimits,
      usage: limitUsage,
      isAr,
    });
  }, [safeIsVirtual, isOutflow, numAmount, safe?.transactionLimits, limitUsage, isAr]);

  // Sufficiency check for safe banknotes (both outflows and change-returns on inflows)
  const currentSafeWallet = safe?.balances?.[currency] || { currentBalance: 0, denominations: {} };
  const currentSafeBal = Number(currentSafeWallet.currentBalance) || 0;
  const currentSafeDenoms = currentSafeWallet.denominations || {};

  const sufficiency = useMemo(() => {
    if (safeIsVirtual || currency !== 'EGP') return { isSufficient: true, shortages: [] };
    return checkSufficientBanknotes(currentSafeDenoms, denominations, isOutflow);
  }, [safeIsVirtual, isOutflow, currency, currentSafeDenoms, denominations]);

  // Auto-fill optimal bills helper
  const handleAutoFillOptimalBanknotes = () => {
    if (numAmount <= 0) return;
    let remaining = numAmount;
    const optimal = {};
    EGP_DENOMINATIONS.forEach((d) => (optimal[d] = 0));

    // If outflow, respect available notes in safe
    for (const denom of EGP_DENOMINATIONS) {
      if (remaining < denom) continue;
      const neededNotes = Math.floor(remaining / denom);
      const availableNotes = isOutflow ? (Number(currentSafeDenoms[denom]) || 0) : Infinity;
      const countToTake = Math.min(neededNotes, availableNotes);

      if (countToTake > 0) {
        optimal[denom] = countToTake;
        remaining = Math.round((remaining - countToTake * denom) * 100) / 100;
      }
    }

    setDenominations(optimal);
    setErrorMsg('');
  };

  const handleDenomChange = (denom, val) => {
    if (val === '' || val === undefined) {
      setDenominations((prev) => ({ ...prev, [denom]: 0 }));
      setErrorMsg('');
      return;
    }
    if (val === '-' || val === '-0') {
      setDenominations((prev) => ({ ...prev, [denom]: '-' }));
      return;
    }
    const clean = String(val).replace(/[^0-9-]/g, '');
    const count = parseInt(clean, 10);
    setDenominations((prev) => ({ ...prev, [denom]: isNaN(count) ? 0 : count }));
    setErrorMsg('');
  };

  const handleToggleSign = (denom) => {
    setDenominations((prev) => {
      const current = Number(prev[denom]) || 0;
      if (current === 0) return { ...prev, [denom]: -1 };
      return { ...prev, [denom]: -current };
    });
    setErrorMsg('');
  };

  // Tax calculations
  const calculatedVat = useMemo(() => {
    if (taxDocumentType !== 'taxable' || !numAmount) return 0;
    return Math.round(((numAmount * vatRate) / (100 + vatRate)) * 100) / 100;
  }, [taxDocumentType, numAmount, vatRate]);

  const calculatedWht = useMemo(() => {
    if (taxDocumentType !== 'taxable' || !numAmount) return 0;
    const netBase = numAmount - calculatedVat;
    return Math.round(((netBase * withholdingRate) / 100) * 100) / 100;
  }, [taxDocumentType, numAmount, calculatedVat, withholdingRate]);

  // Attachment upload handler
  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setIsUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const fileData = await fileToDataUrl(file);
        if (fileData) uploaded.push(fileData);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setErrorMsg(err.message || (isAr ? 'فشل تحميل الملف' : 'File upload failed'));
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleRemoveAttachment = (idx) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  // Execute submission (optionally as draftMode: 'final_je_posted' | 'future_unposted')
  const executeVoucherSubmit = async ({ draftMode = null, intent = 'save' } = {}) => {
    const cleanDraftMode =
      draftMode === 'final_je_posted' || draftMode === 'future_unposted' ? draftMode : null;

    if (cleanDraftMode !== 'future_unposted' && isOutflow && currentSafeBal < numAmount) {
      setErrorMsg(
        isAr
          ? `رصيد الخزينة الحالي (${currentSafeBal.toLocaleString()} ج.م) لا يكفي لصرف مبلغ (${numAmount.toLocaleString()} ج.م)`
          : `Current safe balance (${currentSafeBal.toLocaleString()} EGP) is insufficient to disburse (${numAmount.toLocaleString()} EGP)`
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const selectedAccountObj = accountsMaster.find((a) => String(a.code || a.id).trim() === String(mainAccount).trim()) || null;
      const selectedTypeObj = CASH_TRANSACTION_TYPES.find((t) => t.id === voucherType) || {};

      const cleanDenominations = cleanDraftMode
        ? {}
        : Object.fromEntries(
            Object.entries(denominations).map(([k, v]) => [k, Number(v) || 0])
          );

      const selectedBranchObj =
        selectedClientBranchId !== 'all'
          ? clientBranchOptions.find((b) => b.id === selectedClientBranchId) || null
          : null;

      const isClientAdvanceMode =
        voucherType === 'collection' &&
        accountRole === 'client' &&
        (clientCollectionMode === 'advance' || String(mainAccount).trim() === defaultClientAdvanceAccount);

      const clientAllocationPayload =
        voucherType === 'collection' && accountRole === 'client' && subAccountId
          ? isClientAdvanceMode
            ? {
                mode: 'advance',
                clientId: subAccountId,
                branchId: selectedBranchObj?.id || null,
                branchName: selectedBranchObj?.label || null,
                allocations: [],
              }
            : clientAllocatedTotal > 0
              ? {
                  mode: 'invoices',
                  clientId: subAccountId,
                  branchId: selectedBranchObj?.id || null,
                  branchName: selectedBranchObj?.label || null,
                  deductionsAppliedTotal: clientDeductionsTotal,
                  allocations: (() => {
                    // Cap cash invoice allocations to actual cash received (FIFO) so GL cash balance stays exact
                    let budget = receiptEgpEquivalent;
                    return Object.entries(selectedClientInvoices)
                      .map(([docId, val]) => {
                        const reqAmt = round2(Number(val) || 0);
                        const cashPortion = round2(Math.min(reqAmt, Math.max(0, budget)));
                        budget = round2(budget - cashPortion);
                        return { docId, amount: cashPortion };
                      })
                      .filter((a) => a.amount > 0);
                  })(),
                }
              : null
          : null;

      const finalDescription = accountRole === 'client' && clientReference
        ? `${description ? description + ' | ' : ''}Ref: ${clientReference}`
        : description;
      const resolvedSubAccountName = accountRole === 'worker' ? `${subAccountName} [${payrollPeriod}]` : subAccountName;

      const isGenericNonAutoVoucher =
        !AUTO_ROUTED_CASH_TYPES.has(voucherType) &&
        !['supplier', 'client', 'worker', 'safe'].includes(accountRole);
      const effectiveMainAccountForPost =
        isGenericNonAutoVoucher && !showGlRouting && !subAccountId
          ? SUSPENSE_GL_CODE
          : mainAccount || SUSPENSE_GL_CODE;
      const effectiveMainAccountAr =
        effectiveMainAccountForPost === SUSPENSE_GL_CODE
          ? 'حساب معلق — بانتظار التوجيه المحاسبي'
          : (selectedAccountObj?.nameAr || mainAccount);

      const postRes = await postCashVoucher({
        safeId: safe.id,
        type: voucherType,
        amount: numAmount,
        currency,
        exchangeRate: Number(exchangeRate) || 1,
        denominations: safeIsVirtual ? {} : cleanDenominations,
        draftMode: safeIsVirtual ? '' : cleanDraftMode,
        isVirtual: safeIsVirtual,
        feeAmount: virtualFeeAmount,
        transferRef,
        counterpartyHandle,
        mainAccount: effectiveMainAccountForPost,
        mainAccountName: effectiveMainAccountForPost === SUSPENSE_GL_CODE ? 'Suspense — Pending GL Classification' : (selectedAccountObj?.nameEn || selectedAccountObj?.nameAr || mainAccount),
        mainAccountNameAr: effectiveMainAccountAr,
        accountingMonth,
        date: getCairoTodayDateKey(),
        accountsMaster,
        subAccountId,
        subAccountName: resolvedSubAccountName,
        preparedDuesBatchId: selectedPreparedBatchId || null,
        supplierAllocation: null,
        clientAllocation: clientAllocationPayload,
        taxDocumentType,
        taxDetails: taxDocumentType === 'taxable' ? {
          invoiceNumber: taxInvoiceNumber,
          vendorTaxId,
          vatRate: Number(vatRate) || 14,
          vatAmount: calculatedVat,
          withholdingRate: Number(withholdingRate) || 1,
          withholdingAmount: calculatedWht
        } : null,
        description: finalDescription,
        attachments,
        currentUser,
        targetSafeId: voucherType === 'safe_transfer' ? targetSafeId : null,
        requiresApproval
      });

      // Persist selected client contract deduction settlements onto client_contracts
      const selectedDeductionEntries = Object.entries(selectedClientDeductions);
      if (voucherType === 'collection' && accountRole === 'client' && selectedDeductionEntries.length > 0) {
        const todayStr = normalizeDateStr(new Date());
        const nowIso = new Date().toISOString();
        const invoiceRefs = clientInvoices
          .filter((inv) => selectedClientInvoices[inv.id] !== undefined)
          .map((inv) => inv.formattedSerial || inv.serialNo)
          .join(', ');

        const contractOps = [];
        selectedDeductionEntries.forEach(([vCode, actualVal]) => {
          const voucherObj = clientOpenDeductions.find((d) => d.voucherCode === vCode);
          if (!voucherObj) return;
          const docId = voucherObj.id || sanitizeVoucherDocId(vCode);
          const appliedAmt = round2(Number(voucherObj.remainingAmount) || 0);
          const actualDed = round2(Number(actualVal) || 0);
          const newSettlement = {
            id: `SET-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            date: todayStr,
            collectionRef: clientReference || safeDisplayName || safe.id,
            invoiceRefs,
            appliedAmount: actualDed,
            actualDeducted: actualDed,
            variance: round2(actualDed - appliedAmt),
            notes: description || ''
          };
          const nextSettlements = [...(Array.isArray(voucherObj.settlements) ? voucherObj.settlements : []), newSettlement];
          const payload = sanitizeFirestorePayload({
            ...voucherObj,
            id: docId,
            recordType: 'deduction',
            settlements: nextSettlements,
            updatedAt: nowIso,
            updatedBy: currentUser?.id || currentUser?.uid || 'usr_unknown'
          });
          delete payload.isPersisted;
          contractOps.push({ type: 'set', id: docId, merge: true, data: payload });
        });
        if (contractOps.length > 0) {
          const applyContractFn = httpsCallable(functions, 'salesApplyClientContractBatch');
          await applyContractFn({
            actionLabel: 'deduction_settlement_from_cash_voucher',
            ops: contractOps,
            currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
          });
        }
      }

      const createdVoucher = {
        id: postRes?.voucherId || '',
        safeId: safe.id,
        type: voucherType,
        typeAr: selectedTypeObj?.labelAr || voucherType,
        typeEn: selectedTypeObj?.labelEn || voucherType,
        direction: isOutflow ? 'out' : 'in',
        amount: numAmount,
        currency,
        denominations: cleanDenominations,
        mainAccount,
        mainAccountAr: selectedAccountObj?.nameAr || mainAccount,
        mainAccountEn: selectedAccountObj?.nameEn || selectedAccountObj?.nameAr || mainAccount,
        subAccountId,
        subAccountName: resolvedSubAccountName,
        description: finalDescription,
        taxDocumentType,
        taxDetails: taxDocumentType === 'taxable' ? {
          invoiceNumber: taxInvoiceNumber,
          vendorTaxId,
          vatRate: Number(vatRate) || 14,
          vatAmount: calculatedVat,
          withholdingRate: Number(withholdingRate) || 1,
          withholdingAmount: calculatedWht
        } : null,
        attachments,
        status: postRes?.status || (cleanDraftMode === 'future_unposted' ? 'draft' : cleanDraftMode === 'final_je_posted' ? 'draft_pending_banknotes' : 'posted'),
        draftKind: postRes?.draftKind || cleanDraftMode || null,
        banknotesPending: Boolean(cleanDraftMode),
        issuedByName: currentUser?.name || currentUser?.displayName || '',
        createdAt: new Date().toISOString(),
      };

      setDraftPrompt({ step: 0, selectedDraftMode: 'final_je_posted', pendingIntent: 'save' });
      if (onSuccess) onSuccess(createdVoucher, { openPrint: intent === 'save_and_print' });
      onClose();
    } catch (err) {
      setErrorMsg(err.message || (isAr ? 'حدث خطأ أثناء حفظ السند' : 'Error saving voucher'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Form Submission
  const handleSubmit = async (e) => {
    e.preventDefault();
    const activeIntent = submitIntentRef.current || 'save';
    submitIntentRef.current = 'save';

    if (numAmount <= 0) {
      setErrorMsg(isAr ? 'يرجى إدخال مبلغ مالي صحيح أكبر من الصفر' : 'Please enter a valid amount greater than zero');
      return;
    }

    if (String(description || '').trim().length < 3) {
      setErrorMsg(
        isAr
          ? 'يرجى إدخال بيان وشرح تفصيلي واضح للعملية (3 أحرف على الأقل) لتسهيل التوجيه المحاسبي.'
          : 'Please enter a clear Description & Transaction Statement (at least 3 characters).'
      );
      return;
    }

    // Verify child account selection before draft/normal flow (skip when generic routing is collapsed to Suspense 1020499)
    const isParentAccount = parentCodeSet.has(String(mainAccount).trim());
    const willParkInSuspense =
      !showGlRouting &&
      !AUTO_ROUTED_CASH_TYPES.has(voucherType) &&
      !['supplier', 'client', 'worker', 'safe'].includes(accountRole);
    if (!willParkInSuspense && isParentAccount && !subAccountId && !['supplier', 'client', 'worker', 'safe'].includes(accountRole)) {
      setErrorMsg(
        isAr
          ? 'يرجى اختيار الحساب التحليلي الفرعي (Child Account) المندرج تحت هذا الحساب الرئيسي لضمان دقة التوجيه المحاسبي'
          : 'Please select a specific child account under this parent category to ensure posting precision'
      );
      return;
    }

    // Outgoing EGP cash with unaligned or insufficient banknotes -> trigger 2-step Draft prompt (physical safes only)
    const hasUnalignedOrInsufficientNotes =
      !safeIsVirtual && isOutflow && currency === 'EGP' && (!isBanknoteBalanced || !sufficiency.isSufficient);

    if (hasUnalignedOrInsufficientNotes) {
      setErrorMsg('');
      setDraftPrompt({
        step: 1,
        selectedDraftMode: currentSafeBal >= numAmount ? 'final_je_posted' : 'future_unposted',
        pendingIntent: activeIntent,
      });
      return;
    }

    if (!safeIsVirtual && currency === 'EGP' && !isBanknoteBalanced) {
      setErrorMsg(
        isAr
          ? `تفقيط الفئات الورقية غير متطابق مع إجمالي السند بفارق ${Math.abs(banknoteDifference).toLocaleString()} ج.م`
          : `Banknote count does not match total amount by ${Math.abs(banknoteDifference).toLocaleString()} EGP`
      );
      return;
    }

    const totalRequiredBal = isOutflow ? round2(numAmount + virtualFeeAmount) : 0;
    if (isOutflow && currentSafeBal < totalRequiredBal) {
      setErrorMsg(
        isAr
          ? `رصيد الخزينة الحالي (${currentSafeBal.toLocaleString()} ج.م) لا يكفي لصرف مبلغ (${totalRequiredBal.toLocaleString()} ج.م)`
          : `Current safe balance (${currentSafeBal.toLocaleString()} EGP) is insufficient to disburse (${totalRequiredBal.toLocaleString()} EGP)`
      );
      return;
    }

    if (!sufficiency.isSufficient) {
      const detailStr = sufficiency.shortages
        .map((s) => `فئة ${s.denom} ج (${isOutflow ? 'المطلوب صرفها' : 'المطلوب ردها كفكة'}: ${s.requested}، المتوفر بالخزينة: ${s.available})`)
        .join('، ');
      setErrorMsg(
        isAr
          ? `الفئات الورقية المتوفرة بالخزينة لا تكفي: ${detailStr}`
          : `The banknotes available in safe are insufficient: ${detailStr}`
      );
      return;
    }

    // Client collection checks
    const isClientAdvanceMode =
      voucherType === 'collection' &&
      accountRole === 'client' &&
      (clientCollectionMode === 'advance' || String(mainAccount).trim() === defaultClientAdvanceAccount);

    if (voucherType === 'collection' && accountRole === 'client') {
      if (isClientAdvanceMode && !subAccountId) {
        setErrorMsg(
          isAr
            ? 'يرجى اختيار العميل قبل تسجيل دفعة مقدمة على حسابه.'
            : 'Please select a client before recording a customer advance payment.'
        );
        return;
      }
      if (!isClientAdvanceMode && netCollectionCashExpected > receiptEgpEquivalent + 0.01) {
        setErrorMsg(
          isAr
            ? `صافي النقدية المطلوب (${netCollectionCashExpected.toLocaleString()} ج.م) أكبر من قيمة السند (${receiptEgpEquivalent.toLocaleString()} ج.م).`
            : `Net expected cash (${netCollectionCashExpected.toLocaleString()} EGP) exceeds receipt amount (${receiptEgpEquivalent.toLocaleString()} EGP).`
        );
        return;
      }
    }

    await executeVoucherSubmit({ draftMode: null, intent: activeIntent });
  };

  if (!isOpen || !safe) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden my-auto max-h-[92vh] flex flex-col ${isAr ? 'text-right' : 'text-left'}`}>
        
        {/* Modal Header: Inheriting Safe Color Code with Distinct Direction Indicator */}
        <div className={`${safeTheme.heroGradient} px-6 py-4 text-white flex items-center justify-between shrink-0 shadow-md border-b border-white/10`}>
          <div className="flex items-center gap-3">
            <div className={`h-11 w-11 rounded-2xl flex items-center justify-center text-white font-extrabold text-sm shadow-md ${safeTheme.safeBadge}`}>
              {safe.id.slice(-2)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-extrabold tracking-tight">
                  {isOutflow ? (isAr ? 'إصدار سند صرف نقدية' : 'Cash Disbursement Voucher') : (isAr ? 'إصدار سند تحصيل نقدية' : 'Cash Receipt Voucher')}
                </h3>
                {/* Direction Badge */}
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-black flex items-center gap-1 shadow-xs ${
                  isOutflow ? 'bg-rose-500/30 text-rose-200 border border-rose-400/40' : 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/40'
                }`}>
                  {isOutflow ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownLeft className="h-3 w-3" />}
                  <span>{isOutflow ? (isAr ? 'صرف (خصم)' : 'Outflow') : (isAr ? 'تحصيل (إضافة)' : 'Inflow')}</span>
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                {safeDisplayName} ({safe.id}) — {isAr ? 'الرصيد المتاح:' : 'Available Balance:'}{' '}
                <strong className="font-mono text-white">{currentSafeBal.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isOutflow && (
              <button
                type="button"
                onClick={() => setPayrollChipsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-emerald-50 text-xs font-bold transition cursor-pointer"
                title={isAr ? 'صرف شرائح الرواتب المعتمدة (GL 2020301)' : 'Disburse Approved Payroll Chips (GL 2020301)'}
              >
                <Users className="h-3.5 w-3.5" />
                <span>{isAr ? 'شرائح الرواتب' : 'Payroll Chips'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden text-xs">
          <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1">
            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

          {/* 1. Transaction Type Selector (Strictly Direction-Filtered) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">
              {isAr ? 'نوع الحركة النقدية:' : 'Transaction Type:'}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {availableTypes.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  onClick={() => setVoucherType(type.id)}
                  className={`py-2 px-3 rounded-xl border text-center transition cursor-pointer font-extrabold text-xs flex flex-col items-center gap-1 ${
                    voucherType === type.id
                      ? (isOutflow
                          ? 'bg-rose-50 border-rose-500 text-rose-900 ring-2 ring-rose-400/40 shadow-xs'
                          : 'bg-emerald-50 border-emerald-500 text-emerald-900 ring-2 ring-emerald-400/40 shadow-xs')
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    {type.direction === 'out' ? <ArrowUpRight className="h-3.5 w-3.5 text-rose-600" /> : <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" />}
                    <span>{isAr ? type.labelAr : type.labelEn}</span>
                  </div>
                  <span className="text-[10px] font-normal opacity-70">
                    {type.direction === 'out' ? (isAr ? 'خصم من الخزينة' : 'Deducted from Safe') : (isAr ? 'إضافة إلى الخزينة' : 'Added to Safe')}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Amount & Currency with Visual Direction Alignment */}
          <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl border transition-all ${
            isOutflow ? 'bg-rose-50/30 border-rose-200' : 'bg-emerald-50/30 border-emerald-200'
          }`}>
            <div className="sm:col-span-2">
              <label className={`block text-xs font-extrabold mb-1 ${isOutflow ? 'text-rose-900' : 'text-emerald-900'}`}>
                {isOutflow
                  ? (isAr ? 'مبلغ الصرف (خصم من رصيد الخزينة):' : 'Disbursement Amount (Deducted from Vault):')
                  : (isAr ? 'مبلغ التحصيل (إضافة إلى رصيد الخزينة):' : 'Collection Amount (Added to Vault):')}
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  required
                  readOnly={Boolean(activePreparedBatch)}
                  value={amount}
                  onChange={(e) => {
                    if (activePreparedBatch) return;
                    setAmount(e.target.value);
                    setErrorMsg('');
                  }}
                  placeholder="0.00"
                  className={`w-full px-3 py-2 text-xl font-black font-mono border rounded-xl focus:outline-none focus:ring-2 transition ${
                    activePreparedBatch ? 'bg-slate-100 cursor-not-allowed opacity-90' : 'bg-white'
                  } ${
                    isOutflow
                      ? 'text-rose-700 border-rose-300 focus:ring-rose-500'
                      : 'text-emerald-700 border-emerald-300 focus:ring-emerald-500'
                  } ${isAr ? 'pl-16' : 'pr-16'}`}
                />
                <span className={`absolute ${isAr ? 'left-3' : 'right-3'} top-3 text-xs font-black font-mono ${
                  isOutflow ? 'text-rose-600' : 'text-emerald-600'
                }`}>
                  {isOutflow ? `- ${currency}` : `+ ${currency}`}
                </span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  {isAr ? 'العملة:' : 'Currency:'}
                </label>
                <button
                  type="button"
                  onClick={() => setShowCurrencyDetails(!showCurrencyDetails)}
                  className="text-[10px] text-blue-600 hover:underline cursor-pointer"
                >
                  {showCurrencyDetails ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? 'عملات أجنبية' : 'Foreign Currencies')}
                </button>
              </div>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-300 rounded-xl font-bold bg-white text-xs focus:ring-2 focus:ring-slate-800 focus:outline-none cursor-pointer"
              >
                <option value="EGP">EGP - {isAr ? 'جنيه مصري' : 'Egyptian Pound'}</option>
                <option value="USD">USD - {isAr ? 'دولار أمريكي' : 'US Dollar'}</option>
                <option value="EUR">EUR - {isAr ? 'يورو أوروبي' : 'Euro'}</option>
                <option value="SAR">SAR - {isAr ? 'ريال سعودي' : 'Saudi Riyal'}</option>
              </select>
            </div>

            {/* Foreign Currency Exchange Rate (Collapsible) */}
            {currency !== 'EGP' && (
              <div className="sm:col-span-3 pt-2 border-t border-slate-200 grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'سعر الصرف مقابل الجنيه (EGP):' : 'Exchange Rate vs EGP:'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    step="0.01"
                    min="0.01"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div className="flex items-center pt-5 text-xs font-bold text-slate-600">
                  {isAr ? 'القيمة التقديرية بالجنيه:' : 'Estimated EGP Equivalent:'}{' '}
                  <strong className="text-emerald-700 font-mono mx-1">
                    {(numAmount * (Number(exchangeRate) || 1)).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                  </strong>
                </div>
              </div>
            )}
          </div>

          {/* Arabic Legal Tafqeet Banner */}
          {numAmount > 0 && (
            <div className={`p-3 rounded-xl border ${
              isOutflow ? 'bg-rose-50/60 border-rose-200 text-rose-950' : 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
            }`}>
              <span className={`text-[10px] font-bold block mb-0.5 ${isOutflow ? 'text-rose-700' : 'text-emerald-700'}`}>
                {isAr ? 'التفقيط المالي (المبلغ بالحروف):' : 'Legal Amount in Words (Tafqeet):'}
              </span>
              <p className="font-extrabold font-serif text-xs">{tafqeetArabic(numAmount, currency)}</p>
            </div>
          )}

          {/* 3. Virtual Safe Fee, RRN, Counterparty Handle & Soft Limit Warnings OR Banknote Breakdown Grid */}
          {safeIsVirtual ? (
            <div className="border border-indigo-200 rounded-xl p-4 bg-indigo-50/40 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'عمولة العملية (ج.م - تتحملها الشركة):' : 'Transaction Fee (EGP - company borne):'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={feeInput}
                    onChange={(e) => {
                      setFeeManuallyEdited(true);
                      setFeeInput(e.target.value);
                    }}
                    placeholder="0.00"
                    className="w-full px-2.5 py-2 bg-amber-50/70 border border-amber-300 rounded-xl font-mono font-bold text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم المرجع / RRN (اختياري):' : 'Transfer Ref / RRN (optional):'}
                  </label>
                  <input
                    type="text"
                    value={transferRef}
                    onChange={(e) => setTransferRef(e.target.value)}
                    placeholder="RRN / Ref #"
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'هاتف / IPA الطرف الآخر (اختياري):' : 'Counterparty Phone / IPA:'}
                  </label>
                  <input
                    type="text"
                    value={counterpartyHandle}
                    onChange={(e) => setCounterpartyHandle(e.target.value)}
                    placeholder="01X... / name@instapay"
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs"
                  />
                </div>
              </div>
              {virtualFeeAmount > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] font-bold flex items-center justify-between">
                  <span>
                    {isOutflow
                      ? (isAr ? 'صافي الخصم من المحفظة (الأصل + سطر عمولة .2):' : 'Total deduction (Principal + .2 fee row):')
                      : (isAr ? 'صافي الإضافة للمحفظة (المبلغ - سطر عمولة .2):' : 'Net wallet impact (Amount - .2 fee row):')}
                  </span>
                  <span className="font-mono">
                    {(isOutflow ? round2(numAmount + virtualFeeAmount) : round2(numAmount - virtualFeeAmount)).toLocaleString()} {currency}
                  </span>
                </div>
              )}
              {virtualLimitWarnings.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] space-y-1 font-bold">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>{isAr ? 'تنبيه حدود المعاملات (يمكنك المتابعة):' : 'Limit warning (soft — you may proceed):'}</span>
                  </div>
                  {virtualLimitWarnings.map((w, idx) => (
                    <div key={idx} className="ps-5 font-medium">{w}</div>
                  ))}
                </div>
              )}
            </div>
          ) : currency === 'EGP' && (
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className={`h-4 w-4 ${isOutflow ? 'text-rose-600' : 'text-emerald-600'}`} />
                  <span className="font-extrabold text-slate-800 text-xs">
                    {isAr ? 'تفقيط وعد الفئات النقدية (Banknote Counts) *' : 'Banknote Count Breakdown *'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAutoFillOptimalBanknotes}
                  disabled={numAmount <= 0}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                    isOutflow ? 'bg-rose-100 hover:bg-rose-200 text-rose-800' : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800'
                  }`}
                  title={isAr ? 'توزيع المبلغ تلقائياً على أعلى فئات ورقية متوفرة' : 'Auto-allocate to largest available banknotes'}
                >
                  <Wand2 className="h-3 w-3" />
                  <span>{isAr ? 'توزيع تلقائي للفئات' : 'Auto-Fill Banknotes'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {EGP_DENOMINATIONS.map((denom) => {
                  const rawCount = denominations[denom];
                  const numCount = Number(rawCount) || 0;
                  const isNegative = typeof rawCount === 'string' && rawCount.startsWith('-') ? true : numCount < 0;
                  const availableInSafe = Number(currentSafeDenoms[denom]) || 0;
                  const neededFromSafe = isOutflow ? Math.max(0, numCount) : Math.max(0, -numCount);
                  const isExceeded = neededFromSafe > availableInSafe;

                  return (
                    <div
                      key={denom}
                      className={`p-2.5 rounded-xl border flex flex-col justify-between transition relative ${
                        isExceeded
                          ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-400'
                          : isNegative
                          ? 'bg-amber-50/70 border-amber-300 ring-1 ring-amber-400/50'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="font-extrabold text-slate-800">{denom} {isAr ? 'ج.م' : 'EGP'}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleSign(denom)}
                            title={isAr ? 'تبديل الإشارة (+ أو - فكة مرتدة)' : 'Toggle sign (+ or - change return)'}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-black transition cursor-pointer ${
                              isNegative ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                            }`}
                          >
                            {isNegative ? '-' : '+'}
                          </button>
                        </div>
                      </div>

                      <div className="relative my-1">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={rawCount === 0 ? '' : rawCount}
                          onChange={(e) => handleDenomChange(denom, e.target.value)}
                          placeholder="0"
                          className={`w-full px-2 py-1 text-center font-mono font-black text-xs border rounded-lg focus:outline-none transition ${
                            isNegative
                              ? 'border-amber-300 bg-amber-50 text-amber-900 focus:ring-1 focus:ring-amber-500'
                              : 'border-slate-200 bg-white text-slate-900 focus:ring-1 focus:ring-slate-900'
                          }`}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[10px] mt-0.5">
                        {isNegative ? (
                          <span className="px-1.5 py-0.2 rounded font-black text-[10px] bg-amber-200 text-amber-900">
                            {isAr ? 'فكة مرتدة' : 'Change'}
                          </span>
                        ) : (
                          <span className={isExceeded ? 'text-rose-600 font-bold' : 'text-slate-400'}>
                            {isAr ? 'متاح:' : 'Avail:'} {availableInSafe}
                          </span>
                        )}
                        <span className={`font-mono font-bold ${isNegative ? 'text-amber-700' : 'text-slate-500'}`}>
                          {(numCount * denom).toLocaleString()} {isAr ? 'ج' : 'E'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Banknote Match Status Bar */}
              <div className={`p-2.5 rounded-xl border flex items-center justify-between text-xs font-bold ${
                isBanknoteBalanced ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}>
                <div className="flex items-center gap-1.5">
                  {isBanknoteBalanced ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> : <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />}
                  <span>
                    {isBanknoteBalanced
                      ? (isAr
                          ? `الفئات مطابقة لإجمالي السند بالكامل (${countedBanknotesTotal.toLocaleString()} ج.م) ✓`
                          : `Banknotes match total voucher amount exactly (${countedBanknotesTotal.toLocaleString()} EGP) ✓`)
                      : (isAr
                          ? `متبقي تفقيط: ${Math.abs(banknoteDifference).toLocaleString()} ج.م (المعدود: ${countedBanknotesTotal.toLocaleString()} ج.م)`
                          : `Discrepancy: ${Math.abs(banknoteDifference).toLocaleString()} EGP remaining (Counted: ${countedBanknotesTotal.toLocaleString()} EGP)`)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 4. Accounting & Period Routing (Auto-assigned for Partner/Transfer; Collapsed by default otherwise) */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            {['supplier', 'client', 'worker', 'safe'].includes(accountRole) || voucherType === 'safe_transfer' ? (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-700">
                  {isAr ? 'التوجيه المحاسبي:' : 'GL Routing:'}
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isAr ? `توجيه تلقائي (${mainAccount})` : `Auto-Assigned (${mainAccount})`}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowGlRouting((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-bold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                <span>
                  {isAr
                    ? 'التوجيه المحاسبي وشهر الاستحقاق (اختياري — يُرحّل تلقائياً إلى 1020499 للمحاسبين)'
                    : 'Accounting & Period Routing (Optional — defaults to 1020499 Pending GL)'}
                </span>
                <ChevronDown className={`w-4 h-4 transition ${showGlRouting ? 'rotate-180' : ''}`} />
              </button>
            )}

            {(showGlRouting || ['supplier', 'client', 'worker', 'safe'].includes(accountRole) || voucherType === 'safe_transfer') && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-2 border-t border-slate-200">
              {/* Main GL Account (SearchableSelect with Add New) */}
              <div className="md:col-span-5">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isAr ? 'الحساب الرئيسي (الأستاذ العام):' : 'Main GL Account:'}
                </label>
                <SearchableSelect
                  options={mainAccountOptions}
                  value={mainAccount}
                  onChange={(val) => {
                    setMainAccount(val);
                    setSubAccountId('');
                    setSubAccountName('');
                    setSelectedPreparedBatchId('');
                    setSelectedClientBranchId('all');
                    setSelectedClientInvoices({});
                  }}
                  isAr={isAr}
                  disabled={voucherType === 'safe_transfer'}
                  placeholder={isAr ? '-- اختر حساب الأستاذ العام --' : '-- Select GL Account --'}
                  onCreateNew={(typedQuery) => handleOpenCreateMainAccount(typedQuery)}
                  createLabel={isAr ? '+ إضافة حساب أستاذ عام جديد' : '+ Add New GL Account'}
                  allowWrap
                />
                {isOutflow && (
                  <p className="mt-1 text-[10px] text-amber-700 font-semibold leading-snug">
                    {isAr
                      ? 'لصرف عُهد أو سُلف الموظفين (1020401)، استخدم تبويب العُهد والسُلف ← إصدار عُهدة جديدة.'
                      : 'For employee custodies & advances (1020401), use Custodies & Advances → + Issue Custody.'}
                  </p>
                )}
              </div>

              {/* Sub-Ledger / Beneficiary (SearchableSelect with Add New, full client name accommodation) */}
              <div className="md:col-span-7">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isAr ? 'الحساب المساعد / المستفيد:' : 'Sub-Ledger / Beneficiary:'}
                </label>
                
                {voucherType === 'safe_transfer' ? (
                  <SearchableSelect
                    options={allSafes
                      .filter((s) => s.id !== safe?.id)
                      .map((s) => ({
                        value: s.id,
                        label: isAr ? s.nameAr : (s.nameEn || s.nameAr),
                        sublabel: s.id,
                        badgeText: isAr ? 'خزينة' : 'Vault'
                      }))}
                    value={targetSafeId}
                    onChange={(val) => setTargetSafeId(val)}
                    isAr={isAr}
                    allowWrap
                    placeholder={isAr ? '-- اختر الخزينة المستلمة --' : '-- Select Receiving Vault --'}
                  />
                ) : (
                  <SearchableSelect
                    options={subAccountOptions}
                    value={subAccountId || subAccountName}
                    onChange={(val) => {
                      const opt = subAccountOptions.find((o) => String(o.value) === String(val));
                      setSubAccountId(val);
                      setSubAccountName(opt?.label || val);
                      setSelectedPreparedBatchId('');
                      setSelectedClientBranchId('all');
                      setSelectedClientInvoices({});
                    }}
                    isAr={isAr}
                    allowWrap
                    placeholder={
                      accountRole === 'supplier'
                        ? (isAr ? '-- اختر المورد المعتمد --' : '-- Select Approved Supplier --')
                        : accountRole === 'worker'
                        ? (isAr ? '-- اختر العامل / الموظف --' : '-- Select Staff Member --')
                        : accountRole === 'client'
                        ? (isAr ? '-- اختر العميل / شركة التوزيع --' : '-- Select Client / Distributor --')
                        : (isAr ? '-- اختر الحساب المساعد / مركز التكلفة --' : '-- Select Sub-Ledger / Cost Center --')
                    }
                    onCreateNew={(typedQuery) => handleOpenCreateSubAccount(typedQuery)}
                    createLabel={
                      accountRole === 'supplier'
                        ? (isAr ? '+ إضافة مورد جديد' : '+ Add New Supplier')
                        : accountRole === 'worker'
                        ? (isAr ? '+ إضافة موظف جديد' : '+ Add New Employee')
                        : accountRole === 'client'
                        ? (isAr ? '+ إضافة عميل جديد' : '+ Add New Client')
                        : (isAr ? '+ إضافة مركز تكلفة / بند مصروف فرعي' : '+ Add Sub-Account')
                    }
                  />
                )}
              </div>
            </div>
            )}

            {/* Extra Field for Salaries: Payroll Month */}
            {accountRole === 'worker' && (
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                <span className="font-bold text-slate-700 text-xs">
                  {isAr ? 'الشهر المالي / دورة الراتب:' : 'Payroll Month / Period:'}
                </span>
                <input
                  type="text"
                  value={payrollPeriod}
                  onChange={(e) => setPayrollPeriod(e.target.value)}
                  placeholder="MM/YYYY"
                  className="px-3 py-1 text-xs border border-slate-300 rounded-lg font-mono font-bold bg-white text-center w-28"
                />
              </div>
            )}

            {/* Extra Field for Clients: Reference + Collection Mode (Invoices vs Advance) */}
            {accountRole === 'client' && (
              <div className="space-y-3">
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                  <span className="font-bold text-slate-700 text-xs">
                    {isAr ? 'مرجع السند / رقم أمر البيع (اختياري):' : 'Sales Order / Payment Ref (Optional):'}
                  </span>
                  <input
                    type="text"
                    value={clientReference}
                    onChange={(e) => setClientReference(e.target.value)}
                    placeholder={isAr ? 'مثال: SO-2026-042' : 'e.g. SO-2026-042'}
                    className="px-3 py-1 text-xs border border-slate-300 rounded-lg font-mono font-bold bg-white w-48"
                  />
                </div>

                {voucherType === 'collection' && subAccountId && (
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/60 space-y-3">
                    {/* Prepared Collection Voucher Picker (if prepared in #dues_tracking) */}
                    {matchingPreparedVouchers.length > 0 && (
                      <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                          <span>
                            {isAr
                              ? `ربط بإذن تحصيل مُجهز من متابعة المستحقات (${matchingPreparedVouchers.length}):`
                              : `Link Prepared Collection Voucher (${matchingPreparedVouchers.length}):`}
                          </span>
                          {selectedPreparedBatchId && (
                            <button
                              type="button"
                              onClick={() => handleSelectPreparedBatch('')}
                              className="text-rose-700 hover:underline font-bold cursor-pointer"
                            >
                              {isAr ? 'فك الارتباط' : 'Unlink'}
                            </button>
                          )}
                        </div>
                        <select
                          value={selectedPreparedBatchId}
                          onChange={(e) => handleSelectPreparedBatch(e.target.value)}
                          className="w-full p-2 border border-indigo-300 rounded-lg text-xs font-bold bg-white"
                        >
                          <option value="">
                            {isAr
                              ? '-- بدون إذن مُجهز (تحصيل عادي / دفعة مقدمة) --'
                              : '-- None (Direct / In-Advance Collection) --'}
                          </option>
                          {matchingPreparedVouchers.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.id} — {Number(b.netReleaseAmount || 0).toLocaleString()} EGP ({(b.allocations || []).length} inv • {b.paymentDate})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* 2-Mode Toggle: Invoice Allocation vs Advance Payment */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1.5">
                        <Receipt className="h-4 w-4 text-emerald-600" />
                        <span>{isAr ? 'توجيه تحصيل العميل:' : 'Client Receipt Treatment:'}</span>
                      </span>
                      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => handleClientCollectionModeSwitch('invoices')}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                            clientCollectionMode !== 'advance'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {isAr ? `ربط بفواتير (${defaultClientAccount})` : `Allocate to Invoices (${defaultClientAccount})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleClientCollectionModeSwitch('advance')}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                            clientCollectionMode === 'advance'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {isAr ? `دفعة مقدمة من العميل (${defaultClientAdvanceAccount})` : `Advance Payment (${defaultClientAdvanceAccount})`}
                        </button>
                      </div>
                    </div>

                    {clientCollectionMode === 'advance' ? (
                      <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-amber-950 text-[11px] font-bold flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div>
                          {isAr
                            ? `سيتم إثبات كامل مبلغ التحصيل كالتزام "دفعات مقدمة من العملاء (${defaultClientAdvanceAccount})" بالمركز المالي ورصيد العميل، ويمكن تسويته لاحقاً على الفواتير المستحقة من كشف حساب العميل.`
                            : `Full receipt amount will be recorded as a Customer Advance Liability (${defaultClientAdvanceAccount}) on Balance Sheet and Client Statement, and can be settled manually against future invoices.`}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {/* Branch Filter (optional narrowing when client has branches) */}
                        {clientBranchOptions.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                            <span className="text-[11px] font-bold text-slate-700">
                              {isAr ? 'تحديد الفرع (لتصفية الفواتير):' : 'Filter by Branch (Optional):'}
                            </span>
                            <select
                              value={selectedClientBranchId}
                              onChange={(e) => handleClientBranchChange(e.target.value)}
                              className="px-2.5 py-1 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 min-w-[190px]"
                            >
                              <option value="all">
                                {isAr
                                  ? `كل الفروع (${clientInvoicesWithBranches.length})`
                                  : `All Branches (${clientInvoicesWithBranches.length})`}
                              </option>
                              {clientBranchOptions.map((br) => (
                                <option key={br.id} value={br.id}>
                                  {br.label} ({br.openCount})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-600">
                            {loadingClientInvoices
                              ? (isAr ? 'جاري تحميل الفواتير وأذون التسليم المفتوحة...' : 'Loading open invoices & DNs...')
                              : `${filteredClientInvoices.length} ${isAr ? 'مستندا متاحاً للتحصيل' : 'open invoice(s) available'}`}
                          </span>
                          {clientAllocatedTotal > 0 && Math.abs(clientAllocatedTotal - receiptEgpEquivalent) > 0.05 && (
                            <button
                              type="button"
                              onClick={() => {
                                const rate = Number(exchangeRate) || 1;
                                setAmount(String(Math.round((clientAllocatedTotal / rate) * 100) / 100));
                              }}
                              className="px-2 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-extrabold cursor-pointer"
                            >
                              {isAr ? 'مطابقة قيمة السند مع المخصص' : 'Match Voucher to Allocated'}
                            </button>
                          )}
                        </div>

                        {filteredClientInvoices.length === 0 && !loadingClientInvoices ? (
                          <p className="text-slate-500 text-[11px] bg-white border border-slate-200 rounded-lg p-2.5">
                            {selectedClientBranchId !== 'all' && clientInvoicesWithBranches.length > 0
                              ? (isAr
                                  ? 'لا توجد فواتير غير مدفوعة لهذا الفرع تحديداً (يمكنك اختيار "كل الفروع" لعرض باقي فروع العميل).'
                                  : 'No unpaid invoices found for this branch (select "All Branches" to see invoices for other branches).')
                              : (isAr
                                  ? 'لا توجد فواتير أو أذون تسليم غير مدفوعة لهذا العميل حالياً (يمكن المتابعة كدفعة مفتوحة على الحساب أو اختيار "دفعة مقدمة").'
                                  : 'No unpaid invoices/DNs found for this client (you may proceed on account or switch to Advance Payment).')}
                          </p>
                        ) : (
                          <div className="max-h-52 overflow-y-auto space-y-1.5 pe-1">
                            {filteredClientInvoices.map((inv) => {
                              const isSelected = selectedClientInvoices[inv.id] !== undefined;
                              const isDN = inv.docType === DOC_TYPES.DELIVERY_NOTE;
                              return (
                                <div
                                  key={inv.id}
                                  className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 transition text-xs ${
                                    isSelected
                                      ? 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleToggleClientInvoice(inv)}
                                    className="flex items-center gap-2 text-start cursor-pointer flex-1 min-w-[200px]"
                                  >
                                    {isSelected ? (
                                      <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                                    ) : (
                                      <Square className="h-4 w-4 text-slate-300 shrink-0" />
                                    )}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono font-black text-slate-900">
                                        #{inv.formattedSerial}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                          isDN
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-indigo-100 text-indigo-800'
                                        }`}
                                      >
                                        {isDN ? (isAr ? 'إذن' : 'DN') : (isAr ? 'ضريبية' : 'Tax')}
                                      </span>
                                      {inv.branchName && (
                                        <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                                          {inv.branchName}
                                        </span>
                                      )}
                                      {inv.orderNo && (
                                        <span className="text-[10px] font-mono text-slate-500">
                                          SO-{inv.orderNo}
                                        </span>
                                      )}
                                      <span className="text-[10px] text-slate-400 font-mono">
                                        {inv.date}
                                      </span>
                                      {inv.dueDate && (
                                        <span
                                          className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold border ${
                                            inv.isOverdue
                                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                                              : 'bg-sky-50 text-sky-700 border-sky-200'
                                          }`}
                                        >
                                          {isAr ? 'استحقاق:' : 'Due:'} {inv.dueDate}
                                        </span>
                                      )}
                                    </div>
                                  </button>

                                  <div className="flex items-center gap-2">
                                    <div className="text-end">
                                      <div className="text-[10px] text-slate-500">
                                        {isAr ? 'المتبقي:' : 'Due:'}{' '}
                                        <strong className="font-mono text-slate-900">
                                          {inv.remainingAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                        </strong>
                                      </div>
                                      {inv.paidAmount > 0 && (
                                        <div className="text-[10px] text-emerald-700 font-mono">
                                          {isAr ? 'مدفوع:' : 'Paid:'} {inv.paidAmount.toLocaleString()} / {inv.grandTotal.toLocaleString()}
                                        </div>
                                      )}
                                    </div>
                                    {isSelected && (
                                      <input
                                        type="number"
                                        placeholder="0"
                                        step="0.01"
                                        min="0.01"
                                        max={inv.remainingAmount}
                                        value={selectedClientInvoices[inv.id]}
                                        onChange={(e) =>
                                          handleClientInvoiceAmountChange(inv.id, e.target.value, inv.remainingAmount)
                                        }
                                        onClick={(e) => e.stopPropagation()}
                                        className="w-28 px-2 py-1 border border-emerald-400 rounded-lg font-mono font-black text-xs text-end bg-white text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Open Contract & Manual Deductions Selector */}
                        {clientOpenDeductions.length > 0 && (
                          <div className="p-3 rounded-xl bg-violet-50/70 border border-violet-200 space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-black text-violet-900">
                                {isAr
                                  ? `خصومات العقود والتسويات المفتوحة (${clientOpenDeductions.length})`
                                  : `Open Contract & Manual Deductions (${clientOpenDeductions.length})`}
                              </span>
                              {clientDeductionsTotal !== 0 && (
                                <span className="font-mono font-black text-violet-700">
                                  -{clientDeductionsTotal.toLocaleString()} EGP
                                </span>
                              )}
                            </div>

                            <div className="max-h-36 overflow-y-auto space-y-1.5">
                              {clientOpenDeductions.map((v) => {
                                const isChecked = selectedClientDeductions[v.voucherCode] !== undefined;
                                const enteredVal = selectedClientDeductions[v.voucherCode] ?? v.remainingAmount;
                                const variance = round2(Number(enteredVal) - Number(v.remainingAmount || 0));
                                return (
                                  <div
                                    key={v.voucherCode}
                                    className={`p-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                                      isChecked ? 'bg-white border-violet-400 shadow-xs' : 'bg-white/70 border-violet-200/70'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handleToggleClientDeduction(v)}
                                      className="flex items-center gap-2 text-start flex-1 min-w-[180px] cursor-pointer"
                                    >
                                      {isChecked ? (
                                        <CheckSquare className="w-4 h-4 text-violet-600 shrink-0" />
                                      ) : (
                                        <Square className="w-4 h-4 text-slate-300 shrink-0" />
                                      )}
                                      <div>
                                        <div className="font-mono font-black text-slate-900">{v.voucherCode}</div>
                                        <div className="text-[10px] text-slate-500">
                                          {isAr ? v.description : (v.descriptionEn || v.description)}
                                        </div>
                                      </div>
                                    </button>
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold text-slate-700">
                                        {Number(v.remainingAmount || 0).toLocaleString()}
                                      </span>
                                      {isChecked && (
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="number"
                                            placeholder="0"
                                            step="0.01"
                                            value={enteredVal}
                                            onChange={(e) =>
                                              setSelectedClientDeductions((prev) => ({
                                                ...prev,
                                                [v.voucherCode]: parseFloat(e.target.value) || 0
                                              }))
                                            }
                                            className="w-24 px-2 py-1 text-end font-mono font-bold border border-violet-300 rounded-lg bg-white text-violet-900"
                                          />
                                          {Math.abs(variance) >= 0.01 && (
                                            <span className="text-[10px] font-bold text-rose-600 font-mono">
                                              ({variance > 0 ? `+${variance}` : variance})
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {clientAllocatedTotal > 0 && (
                          <div
                            className={`p-2.5 rounded-xl border text-[11px] font-bold flex flex-wrap items-center justify-between gap-2 ${
                              netCollectionCashExpected > receiptEgpEquivalent + 0.01
                                ? 'bg-rose-50 border-rose-300 text-rose-800'
                                : clientOverpaymentRemainder > 0.01
                                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                                  : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            }`}
                          >
                            <div className="space-y-0.5">
                              <div>
                                {isAr
                                  ? `فواتير: ${clientAllocatedTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} − خصومات: ${clientDeductionsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} = صافي النقدية: ${netCollectionCashExpected.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م`
                                  : `Invoices: ${clientAllocatedTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} − Deductions: ${clientDeductionsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} = Net Cash: ${netCollectionCashExpected.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP`}
                              </div>
                              <div className="text-[10px] opacity-80">
                                {isAr
                                  ? `قيمة السند الحالية: ${receiptEgpEquivalent.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م`
                                  : `Current Receipt: ${receiptEgpEquivalent.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP`}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {Math.abs(netCollectionCashExpected - receiptEgpEquivalent) > 0.01 && netCollectionCashExpected > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rate = Number(exchangeRate) || 1;
                                    setAmount(String(Math.round((netCollectionCashExpected / rate) * 100) / 100));
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black cursor-pointer"
                                >
                                  {isAr ? 'مزامنة مبلغ السند للصافي' : 'Sync Cash to Net'}
                                </button>
                              )}
                              {netCollectionCashExpected > receiptEgpEquivalent + 0.01 ? (
                                <span className="text-rose-700">
                                  {isAr ? 'الصافي المطلوب أكبر من السند!' : 'Net exceeds receipt!'}
                                </span>
                              ) : clientOverpaymentRemainder > 0.01 ? (
                                <span>
                                  {isAr
                                    ? `فائض ${clientOverpaymentRemainder.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م دفعة مقدمة (${defaultClientAdvanceAccount})`
                                    : `Remainder ${clientOverpaymentRemainder.toLocaleString(undefined, { minimumFractionDigits: 2 })} -> Advance (${defaultClientAdvanceAccount})`}
                                </span>
                              ) : (
                                <span>{isAr ? '✓ مطابق بالكامل' : '✓ Exact Match'}</span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Supplier Prepared Voucher Linking & In-Advance Treatment */}
            {accountRole === 'supplier' && subAccountId && isOutflow && (
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-indigo-600" />
                    <span>
                      {isAr
                        ? 'ربط بإذن سداد مُجهز من متابعة المستحقات:'
                        : 'Link Prepared Supplier Payment Voucher (#dues_tracking):'}
                    </span>
                  </span>
                  {selectedPreparedBatchId && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreparedBatch('')}
                      className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                    >
                      {isAr ? 'فك الارتباط' : 'Unlink'}
                    </button>
                  )}
                </div>

                {matchingPreparedVouchers.length > 0 ? (
                  <select
                    value={selectedPreparedBatchId}
                    onChange={(e) => handleSelectPreparedBatch(e.target.value)}
                    className="w-full p-2 border border-indigo-300 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="">
                      {isAr
                        ? `-- بدون إذن سداد (يُرحّل كدفعة مقدمة للمورد ${defaultSupplierAdvanceAccount}) --`
                        : `-- None (Record as In-Advance on ${defaultSupplierAdvanceAccount}) --`}
                    </option>
                    {matchingPreparedVouchers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.id} — {Number(b.netReleaseAmount || 0).toLocaleString()} EGP ({(b.allocatedItems || []).length}{' '}
                        {isAr ? 'مستند' : 'doc'} • {b.paymentDate})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 font-semibold">
                    {isAr
                      ? `لا توجد أذون سداد مُجهزة لهذا المورد حالياً. سيتم تسجيل السداد كدفعة مقدمة على حساب (${defaultSupplierAdvanceAccount}) ويمكن ربطه بأذون الاستلام (GRN) لاحقاً من متابعة المستحقات.`
                      : `No prepared payment vouchers for this supplier. Disbursement defaults to In-Advance (${defaultSupplierAdvanceAccount}) and can be linked to GRNs later inside #dues_tracking.`}
                  </div>
                )}

                {activePreparedBatch && (
                  <div className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-bold">
                    {isAr
                      ? `✓ مرتبط بالإذن (${activePreparedBatch.id}) — حساب المراقبة (${defaultSupplierAccount}) — المبلغ: ${Number(activePreparedBatch.netReleaseAmount || 0).toLocaleString()} ج.م`
                      : `✓ Linked to ${activePreparedBatch.id} — AP GL (${defaultSupplierAccount}) — Amount: ${Number(activePreparedBatch.netReleaseAmount || 0).toLocaleString()} EGP`}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5. Tax Document Classification */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
            <span className="font-extrabold text-slate-800 text-xs block">
              {isAr ? 'المستند المؤيد:' : 'Supporting Document:'}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { id: 'taxable', labelAr: 'فاتورة', labelEn: 'Invoice' },
                { id: 'non_taxable', labelAr: 'إيصال استلام', labelEn: 'Receipt' },
                { id: 'no_document', labelAr: 'بدون مستند', labelEn: 'No Document' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTaxDocumentType(opt.id)}
                  className={`p-2.5 rounded-xl border text-center font-bold text-xs transition cursor-pointer ${
                    taxDocumentType === opt.id
                      ? 'bg-purple-50 border-purple-400 text-purple-900 ring-1 ring-purple-400'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {isAr ? opt.labelAr : opt.labelEn}
                </button>
              ))}
            </div>

            {/* Official Tax Invoice Details Inputs */}
            {taxDocumentType === 'taxable' && (
              <div className="p-3 bg-purple-50/50 rounded-xl border border-purple-200 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
                <div>
                  <label className="block text-[11px] font-bold text-purple-900 mb-1">
                    {isAr ? 'رقم الفاتورة الضريبية:' : 'Tax Invoice Number:'}
                  </label>
                  <input
                    type="text"
                    value={taxInvoiceNumber}
                    onChange={(e) => setTaxInvoiceNumber(e.target.value)}
                    placeholder="e.g. INV-10928"
                    className="w-full px-2.5 py-1.5 border border-purple-200 rounded-lg text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-purple-900 mb-1">
                    {isAr ? 'السجل/الملف الضريبي:' : 'Tax Registration ID:'}
                  </label>
                  <input
                    type="text"
                    value={vendorTaxId}
                    onChange={(e) => setVendorTaxId(e.target.value)}
                    placeholder="e.g. 524-118-902"
                    className="w-full px-2.5 py-1.5 border border-purple-200 rounded-lg text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-purple-900 mb-1">
                    {isAr ? 'ضريبة ق.م (VAT %):' : 'VAT Rate %:'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    value={vatRate}
                    onChange={(e) => setVatRate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-purple-200 rounded-lg text-xs font-mono bg-white"
                  />
                  <span className="text-[10px] text-purple-700 font-bold block mt-0.5">
                    {calculatedVat.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-purple-900 mb-1">
                    {isAr ? 'خصم أ.ت (WHT %):' : 'WHT Rate %:'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    value={withholdingRate}
                    onChange={(e) => setWithholdingRate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-purple-200 rounded-lg text-xs font-mono bg-white"
                  />
                  <span className="text-[10px] text-purple-700 font-bold block mt-0.5">
                    {calculatedWht.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
              <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span>{isAr ? 'شهر الاستحقاق المحاسبي (P&L):' : 'Accounting Month (P&L):'}</span>
              </label>
              <input
                type="month"
                value={accountingMonth}
                onChange={(e) => setAccountingMonth(e.target.value)}
                className="px-2.5 py-1 text-[11px] font-mono rounded-lg border border-slate-300 bg-white outline-none"
              />
            </div>
          </div>

          {/* 6. Description & File Attachments */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isAr ? 'البيان والشرح التفصيلي للعملية (إلزامي) *:' : 'Description & Transaction Statement (Mandatory) *:'}
              </label>
              <textarea
                rows={2}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={isAr ? 'اكتب تفاصيل وبيان السند المالي...' : 'Write detailed statement and notes...'}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none text-xs"
              />
            </div>

            {/* Attachments Dropzone */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {safeIsVirtual
                  ? (isAr ? 'لقطة شاشة التحويل / إيصال المحفظة (صور / PDF):' : 'Transfer Screenshot / Receipt (Images / PDF):')
                  : (isAr ? 'المرفقات والمستندات المؤيدة (صور / PDF):' : 'Supporting Attachments (Images / PDF):')}
              </label>
              <div className="flex items-center gap-3">
                <SplitUploadQrButton
                  isAr={isAr}
                  multiple
                  accept="image/*,application/pdf"
                  isUploading={isUploading}
                  label={isAr ? 'إرفاق ملفات' : 'Attach Files'}
                  sessionLabel={isAr ? 'مرفقات إذن الخزينة' : 'Cash Voucher Attachments'}
                  currentUser={currentUser}
                  onFilesSelect={(files) => handleFileUpload({ target: { files, value: '' } })}
                  className="min-w-[175px]"
                />
                <span className="text-[11px] text-slate-400">
                  {attachments.length} {isAr ? 'ملف مرفق' : 'files attached'}
                </span>
              </div>

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {attachments.map((file, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-lg text-slate-700 text-xs">
                      <Paperclip className="h-3.5 w-3.5 text-slate-500" />
                      <span className="truncate max-w-[150px]">{file.name || `Attachment-${idx + 1}`}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(idx)}
                        className="text-slate-400 hover:text-rose-600 p-0.5"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 7. Pre-Approval Routing Checkbox */}
          <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span className="text-xs font-bold text-slate-700">
                {isAr ? 'إرسال للاعتماد المالي المسبق قبل الخصم الفعلي' : 'Route for prior financial approval before balance deduction'}
              </span>
            </label>
          </div>

          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border-t border-slate-200 shrink-0">
            <div className="min-w-0">
              {!safeIsVirtual && isOutflow && currency === 'EGP' && (!isBanknoteBalanced || !sufficiency.isSufficient) && numAmount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-200 text-[11px] font-bold text-purple-800">
                  <Clock className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                  <span>
                    {isAr
                      ? 'الفئات الورقية غير مكتملة — يمكنك الحفظ كمسودة ومطابقتها لاحقاً'
                      : 'Banknotes unaligned — can be saved as Draft & aligned later'}
                  </span>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              {isOutflow && (
                <button
                  type="submit"
                  disabled={isSubmitting}
                  onClick={() => {
                    submitIntentRef.current = 'save_and_print';
                  }}
                  className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-slate-900 bg-white border-2 border-slate-800 hover:bg-slate-100 transition cursor-pointer flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  <Printer className="h-4 w-4 text-blue-600" />
                  <span>{isAr ? 'حفظ وطباعة السند' : 'Save & Print Voucher'}</span>
                </button>
              )}
              <button
                type="submit"
                disabled={isSubmitting || (!isOutflow && currency === 'EGP' && !isBanknoteBalanced)}
                onClick={() => {
                  submitIntentRef.current = 'save';
                }}
                className={`px-6 py-2.5 rounded-xl text-xs font-extrabold text-white transition cursor-pointer flex items-center gap-2 shadow-lg disabled:opacity-50 ${
                  isOutflow ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isSubmitting ? (
                  <span>{isAr ? 'جاري التسجيل...' : 'Processing...'}</span>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {isOutflow
                        ? (isAr ? 'تأكيد وترحيل سند الصرف' : 'Confirm & Post Disbursement')
                        : (isAr ? 'تأكيد وترحيل سند التحصيل' : 'Confirm & Post Receipt')}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>

        {/* Two-Step Draft Prompt Modal when Banknotes Unaligned / Insufficient on Outflow */}
        {draftPrompt.step > 0 && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-60 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden"
            >
              <div className="bg-slate-900 px-5 py-3.5 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                  <h4 className="text-sm font-extrabold">
                    {draftPrompt.step === 1
                      ? (isAr ? 'الفئات الورقية غير مطابقة' : 'Banknotes Not Aligned / Insufficient')
                      : (isAr ? 'تحديد طبيعة المسودة' : 'Choose Draft Transaction Type')}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setDraftPrompt((p) => ({ ...p, step: 0 }))}
                  className="text-slate-400 hover:text-white p-1 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {draftPrompt.step === 1 ? (
                <div className="p-5 space-y-4 text-xs">
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 font-semibold leading-relaxed">
                    {!isBanknoteBalanced
                      ? (isAr
                          ? `تفقيط الفئات الورقية غير متطابق مع قيمة السند (${numAmount.toLocaleString()} ج.م) بفارق ${Math.abs(banknoteDifference).toLocaleString()} ج.م.`
                          : `Banknote count does not match voucher amount (${numAmount.toLocaleString()} EGP) by ${Math.abs(banknoteDifference).toLocaleString()} EGP.`)
                      : (isAr
                          ? 'الفئات الورقية المتوفرة بالخزينة لا تكفي لصرف التفقيط المحدد حالياً.'
                          : 'Available banknotes in this vault are insufficient for the selected denomination breakdown.')}
                  </div>
                  <p className="text-slate-700 font-bold leading-relaxed">
                    {isAr
                      ? 'هل ترغب في حفظ سند الصرف بحالة «مسودة» لحين مطابقة الفئات الورقية لاحقاً؟'
                      : 'Would you like to save this disbursement voucher as a "Draft" until banknotes are aligned later?'}
                  </p>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setDraftPrompt((p) => ({ ...p, step: 0 }))}
                      className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 cursor-pointer"
                    >
                      {isAr ? 'رجوع وتعديل الفئات' : 'Back & Adjust Notes'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftPrompt((p) => ({ ...p, step: 2 }))}
                      className="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-extrabold cursor-pointer shadow-sm"
                    >
                      {isAr ? 'نعم، حفظ كمسودة' : 'Yes, Save as Draft'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-5 space-y-3.5 text-xs">
                  <p className="text-slate-600 font-semibold">
                    {isAr
                      ? 'هل هذا الصرف عملية نهائية يتم ترحيلها للقيود الآن، أم مسودة مستقبلية لا تؤثر على الحسابات؟'
                      : 'Is this a final transaction recorded on GL now, or a future draft with zero ledger impact?'}
                  </p>

                  {/* Option 1: Final Transaction (Default) */}
                  <button
                    type="button"
                    disabled={currentSafeBal < numAmount}
                    onClick={() => setDraftPrompt((p) => ({ ...p, selectedDraftMode: 'final_je_posted' }))}
                    className={`w-full text-start p-3.5 rounded-xl border-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      draftPrompt.selectedDraftMode === 'final_je_posted'
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-black text-slate-900 text-xs">
                        {isAr ? 'عملية نهائية — ترحيل محاسبي الآن (افتراضي)' : 'Final Transaction — Recorded in JE Now (Default)'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">
                        {isAr ? 'بانتظار الفئات' : 'JE Posted'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {isAr
                        ? 'يُرحّل للقيد المحاسبي ويُخصم من الرصيد الإجمالي للخزينة والذمم فوراً مع إبقاء عدد الأوراق دون خصم لحين المطابقة.'
                        : 'Posts to GL and deducts numeric Safe balance & dues immediately while keeping vault banknotes untouched until aligned.'}
                    </p>
                    {currentSafeBal < numAmount && (
                      <p className="text-[10px] font-bold text-rose-600 mt-1">
                        {isAr
                          ? `الرصيد النقدي (${currentSafeBal.toLocaleString()} ج.م) غير كافٍ للصرف النهائي`
                          : `Numeric balance (${currentSafeBal.toLocaleString()} EGP) is insufficient for final posting`}
                      </p>
                    )}
                  </button>

                  {/* Option 2: Future Draft */}
                  <button
                    type="button"
                    onClick={() => setDraftPrompt((p) => ({ ...p, selectedDraftMode: 'future_unposted' }))}
                    className={`w-full text-start p-3.5 rounded-xl border-2 transition cursor-pointer ${
                      draftPrompt.selectedDraftMode === 'future_unposted'
                        ? 'border-purple-600 bg-purple-50/70'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-black text-slate-900 text-xs">
                        {isAr ? 'مسودة مستقبلية — معلق دون أثر محاسبي' : 'Future Draft — Deferred (0 GL Impact)'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800">
                        {isAr ? 'مسودة' : 'Draft'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {isAr
                        ? 'يُحفظ السند جانباً بدون أي قيد محاسبي أو خصم من الخزينة أو الفئات حتى يتم اعتماده ومطابقة فئاته.'
                        : 'Kept aside with zero GL, balance, banknote, or dues impact until finalized with aligned banknotes.'}
                    </p>
                  </button>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setDraftPrompt((p) => ({ ...p, step: 1 }))}
                      className="px-3 py-2 rounded-xl text-slate-600 font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'السابق' : 'Back'}
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() =>
                        executeVoucherSubmit({
                          draftMode: draftPrompt.selectedDraftMode,
                          intent: draftPrompt.pendingIntent,
                        })
                      }
                      className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold cursor-pointer shadow-md disabled:opacity-50"
                    >
                      {isSubmitting
                        ? (isAr ? 'جاري الحفظ...' : 'Saving...')
                        : draftPrompt.pendingIntent === 'save_and_print'
                          ? (isAr ? 'تأكيد وحفظ وطباعة' : 'Confirm, Save & Print')
                          : (isAr ? 'تأكيد وحفظ المسودة' : 'Confirm & Save Draft')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Quick Add Account Modal */}
        {quickAccountModal.isOpen && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden my-auto max-h-[90vh] flex flex-col ${isAr ? 'text-right' : 'text-left'}`}>
              <div className="bg-slate-900 px-5 py-3.5 text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <PlusCircle className="h-5 w-5 text-emerald-400" />
                  <h4 className="text-sm font-extrabold">
                    {quickAccountModal.isSub
                      ? (isAr ? 'إضافة حساب أستاذ مساعد / مركز تكلفة' : 'Add New Sub-Ledger / Cost Center')
                      : (isAr ? 'إضافة حساب أستاذ عام جديد' : 'Add New General Ledger Account')}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickAccountModal((prev) => ({ ...prev, isOpen: false }))}
                  className="text-slate-400 hover:text-white p-1 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveQuickAccount} className="p-5 space-y-3.5 text-xs overflow-y-auto flex-1">
                {quickAccountModal.isSub && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-700">
                    <span className="text-[10px] text-slate-400 block">{isAr ? 'الحساب الرئيسي التابع له:' : 'Parent GL Account:'}</span>
                    <strong className="text-xs text-slate-900">{quickAccountModal.parentAccountName} ({quickAccountModal.parentAccountId})</strong>
                  </div>
                )}

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'كود الحساب (رقم فريد) *:' : 'Account Code *:'}
                  </label>
                  <input
                    type="text"
                    required
                    value={quickAccountModal.code}
                    onChange={(e) => setQuickAccountModal((prev) => ({ ...prev, code: e.target.value }))}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono font-bold focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الحساب بالعربية *:' : 'Account Name (Arabic) *:'}
                  </label>
                  <input
                    type="text"
                    required
                    value={quickAccountModal.nameAr}
                    onChange={(e) => setQuickAccountModal((prev) => ({ ...prev, nameAr: e.target.value }))}
                    placeholder={isAr ? 'مثال: شركة النور للتوريدات' : 'e.g. Al-Noor Supplies Co'}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-bold focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الحساب بالإنجليزية (اختياري):' : 'Account Name (English - Optional):'}
                  </label>
                  <input
                    type="text"
                    value={quickAccountModal.nameEn}
                    onChange={(e) => setQuickAccountModal((prev) => ({ ...prev, nameEn: e.target.value }))}
                    placeholder="e.g. Al-Noor Supplies Co"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-bold focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setQuickAccountModal((prev) => ({ ...prev, isOpen: false }))}
                    className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg font-bold cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold shadow-xs cursor-pointer"
                  >
                    {isAr ? 'حفظ وإدراج في السند' : 'Save & Select'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
      {payrollChipsOpen && (
        <PayrollChipsPickerModal
          isOpen={payrollChipsOpen}
          onClose={() => setPayrollChipsOpen(false)}
          mode="disburse"
          initialChannel="cash"
          initialSafeId={safe?.id || ''}
          lockChannel={true}
          lockSource={true}
          cashSafes={allSafes}
          onSuccess={() => {
            setPayrollChipsOpen(false);
            onClose();
          }}
        />
      )}
    </div>
  );
}

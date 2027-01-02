import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import RowActionMenu from './RowActionMenu';
import SplitUploadQrButton from './SplitUploadQrButton';
import { useTranslation } from 'react-i18next';
import HairlineEmptyState from './HairlineEmptyState';
import {
  Users,
  Wallet,
  Receipt,
  ArrowDownLeft,
  ArrowUpRight,
  FileCheck,
  PlusCircle,
  Eye,
  CheckCircle2,
  Calendar,
  X,
  Upload,
  Paperclip,
  Coins,
  Landmark,
  Building2,
  Wand2,
  AlertTriangle,
  RotateCcw,
  FileText,
  Check,
  Plus,
  Trash2,
  CalendarDays,
  CreditCard,
  Layers,
  ChevronDown,
  Copy,
  Hash,
  Bookmark,
  ExternalLink,
  ShieldAlert,
  Printer,
  Clock,
  AlertCircle,
  Edit,
  Save,
  ShieldCheck,
  MoreVertical,
  FileSpreadsheet,
  Search,
  ChevronRight,
  Wrench,
} from 'lucide-react';
import FilterToggleButton from './FilterToggleButton';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, fileToDataUrl } from '../firebase.js';
import {
  EGP_DENOMINATIONS,
  CORPORATE_BANK_ACCOUNTS,
  calculateBanknoteTotal,
  validateBanknoteMatch,
  checkSufficientBanknotes,
  postCashVoucher,
  generateCustodyOrAdvanceId,
  generateCustodySettlementId,
  generateAdvanceDeductionId,
  generateAdvanceInstallmentId,
  formatYYMMDD,
  formatYYMM,
  updateCustodyLedgerAfterVoucher,
  saveCustodyAdvanceDraft,
  deleteCustodyAdvanceDraft,
  updateCustodyOrAdvanceRecord
} from '../utils/cashLedgerEngine.js';
import { sortBankAccountsGlobal, getAccountDisplayName } from '../utils/bankEngine.js';
import {
  SUSPENSE_GL_CODE,
  SUSPENSE_GL_ACCOUNT,
  isEligibleCustodyBankAccount,
  resolveEffectiveAccountingDate,
  hasPeriodOverride,
} from '../utils/glRoutingHelpers.js';
import { PRECONFIGURED_COA } from '../utils/preconfiguredChartOfAccounts.js';
import AttachmentViewerModal from './AttachmentViewerModal.jsx';
import { RowCommentButton } from './comments';
import CustodyAcknowledgmentPrintSlip from './CustodyAcknowledgmentPrintSlip.jsx';
import EditCustodyModal from './EditCustodyModal.jsx';
import SearchableSelect from './SearchableSelect.jsx';
import CopyableCode from './CopyableCode';
import { highlightTargetRow } from '../utils/notificationEngine.js';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import { useNotification } from '../context/NotificationContext';

// Expense Categories for Itemized Custody Liquidation
const CUSTODY_EXPENSE_CATEGORIES = [
  { id: 'maintenance', nameAr: 'صيانة وقطع غيار ومهمات (6210)', nameEn: 'Maintenance & Spare Parts' },
  { id: 'direct_materials', nameAr: 'خامات ومستلزمات تشغيل عاجلة (5100)', nameEn: 'Direct Production Materials' },
  { id: 'fuel_transport', nameAr: 'وقود ونقل ومشالات وتوصيل (6110)', nameEn: 'Fuel, Freight & Transport' },
  { id: 'meals_hospitality', nameAr: 'إعاشة ووجبات وضيافة ورش (6220)', nameEn: 'Meals, Water & Hospitality' },
  { id: 'supplies', nameAr: 'مستلزمات نظافة وأدوات مكتبية (6230)', nameEn: 'Cleaning & General Supplies' },
  { id: 'general_expense', nameAr: 'مصروفات تشغيل متنوعة (6290)', nameEn: 'Miscellaneous General OPEX' }
];

// Cost Centers for Allocation
const COST_CENTERS_LIST = [
  { id: 'CC-PROD-01', nameAr: 'خط الإنتاج والتصنيع 1', nameEn: 'Line 1' },
  { id: 'CC-PROD-02', nameAr: 'خط الإنتاج والتصنيع 2', nameEn: 'Line 2' },
  { id: 'CC-FLEET', nameAr: 'أسطول النقل والسيارات', nameEn: 'Fleet' },
  { id: 'CC-MAINT', nameAr: 'ورشة الصيانة العامة', nameEn: 'Workshop' },
  { id: 'CC-ADMIN', nameAr: 'إدارة المصنع والمقر', nameEn: 'Admin' },
  { id: 'CC-GENERAL', nameAr: 'عام / غير مخصص', nameEn: 'General' }
];

// Helper to generate upcoming 18 months for payroll dropdowns
function getUpcomingMonths(count = 18) {
  const months = [];
  const now = new Date();
  const arMonths = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const y = d.getFullYear();
    const mNum = d.getMonth() + 1;
    const mStr = `${y}-${String(mNum).padStart(2, '0')}`;
    months.push({
      value: mStr,
      labelAr: `${arMonths[d.getMonth()]} ${y} (${mStr})`,
      labelEn: `${enMonths[d.getMonth()]} ${y} (${mStr})`
    });
  }
  return months;
}

export default function CustodiesAdvancesMaster({
  custodyRecords = [],
  workersList = [],
  allSafes = [],
  currentUser
}) {
  const { showAlert, showConfirm, toast, showToast } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const [selectedRecord, setSelectedRecord] = useState(null);
  const [selectedAttachmentForView, setSelectedAttachmentForView] = useState(null);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRowIds, setExpandedRowIds] = useState(() => new Set());
  const [busyAction, setBusyAction] = useState(false);
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );
  const toggleRowExpanded = (id) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const upcomingMonths = useMemo(() => getUpcomingMonths(18), []);
  const currentMonthValue = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  // Sub-Tab Switcher: 'all_records' | 'roster' | 'custodies_registry' | 'installments_schedule' | 'drafts'
  const [activeHubTab, setActiveHubTab] = useState(() => {
    if (typeof window === 'undefined') return 'all_records';
    const hp = new URLSearchParams((window.location.hash || '').split('?')[1] || '');
    const t = hp.get('tab');
    if (t === 'installments' || t === 'installments_schedule') return 'installments_schedule';
    if (t === 'roster' || t === 'custodies_registry' || t === 'drafts') return t;
    return 'all_records';
  });

  useEffect(() => {
    const applyDeepLink = () => {
      if (typeof window === 'undefined') return;
      const hp = new URLSearchParams((window.location.hash || '').split('?')[1] || '');
      const t = hp.get('tab');
      const q = hp.get('q');
      if (t === 'installments' || t === 'installments_schedule') {
        setActiveHubTab('installments_schedule');
      } else if (t === 'roster' || t === 'custodies_registry' || t === 'drafts' || t === 'all_records') {
        setActiveHubTab(t);
      }
      if (q) {
        setSearchQuery(q);
        setIsFiltersOpen(true);
      }
    };
    applyDeepLink();
    window.addEventListener('hashchange', applyDeepLink);
    return () => window.removeEventListener('hashchange', applyDeepLink);
  }, []);
  const [masterRegisterTypeFilter, setMasterRegisterTypeFilter] = useState('all'); // 'all' | 'custody' | 'advance'
  const [masterRegisterStatusFilter, setMasterRegisterStatusFilter] = useState('all'); // 'all' | 'active' | 'partially_settled' | 'settled'
  const [activeMenuRecordId, setActiveMenuRecordId] = useState(null);
  const [activeMenuAnchor, setActiveMenuAnchor] = useState(null);
  const [activePrintDocument, setActivePrintDocument] = useState(null);

  const closeRecordMenu = () => {
    setActiveMenuRecordId(null);
    setActiveMenuAnchor(null);
  };

  useEffect(() => {
    if (!activeMenuRecordId) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') closeRecordMenu();
    };
    const handleScrollOrResize = () => closeRecordMenu();
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [activeMenuRecordId]);

  // Live Drafts, SSOT Records, Departments & COA Collection Subscription
  const [draftsList, setDraftsList] = useState([]);
  const [ssotRecordsMap, setSsotRecordsMap] = useState({});
  const [departmentsList, setDepartmentsList] = useState([]);
  const [liveCorporateBanks, setLiveCorporateBanks] = useState([]);
  const [liveCoaAccounts, setLiveCoaAccounts] = useState([]);
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'custody_advance_drafts'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      setDraftsList(list);
    });
    const unsubSsot = onSnapshot(collection(db, 'custodies_and_advances'), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = { id: d.id, ...(d.data() || {}) };
      });
      setSsotRecordsMap(map);
    }, () => {});
    const unsubDepts = onSnapshot(collection(db, 'departments'), (snap) => {
      setDepartmentsList(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const unsubBanks = onSnapshot(collection(db, 'corporate_banks'), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((b) => isEligibleCustodyBankAccount(b));
      setLiveCorporateBanks(sortBankAccountsGlobal(list));
    });
    const unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), (snap) => {
      setLiveCoaAccounts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      unsub();
      unsubSsot();
      unsubDepts();
      unsubBanks();
      unsubCoa();
    };
  }, []);

  const departmentsMap = useMemo(() => {
    const m = {};
    departmentsList.forEach((d) => {
      m[d.id] = d;
    });
    return m;
  }, [departmentsList]);

  const resolveSourceDisplayName = (sourceId) => {
    const id = String(sourceId || '').trim();
    if (!id) return '—';
    const safeObj = allSafes.find((s) => s.id === id);
    if (safeObj) return isAr ? (safeObj.nameAr || safeObj.name || id) : (safeObj.nameEn || safeObj.name || id);
    const bankObj =
      liveCorporateBanks.find((b) => b.id === id) ||
      CORPORATE_BANK_ACCOUNTS.find((b) => b.id === id);
    if (bankObj) return getAccountDisplayName(bankObj, isAr);
    return id;
  };

  const resolveWorkerSubline = (workerMeta) => {
    if (!workerMeta) return '';
    const code = workerMeta.employeeCode || '';
    const deptId =
      workerMeta.departmentId ||
      (Array.isArray(workerMeta.departmentIds) ? workerMeta.departmentIds[0] : '') ||
      '';
    const dept = departmentsMap[deptId];
    const deptName = dept ? (isAr ? (dept.nameAr || dept.name || '') : (dept.nameEn || dept.name || '')) : '';
    const parts = [code, deptName].filter(Boolean);
    return parts.join(' · ');
  };

  const selectableBankAccounts = useMemo(() => {
    const pool = liveCorporateBanks.length > 0 ? liveCorporateBanks : CORPORATE_BANK_ACCOUNTS;
    return pool.filter((b) => isEligibleCustodyBankAccount(b));
  }, [liveCorporateBanks]);

  const custodyExpenseCoaOptions = useMemo(() => {
    const map = new Map();
    for (const acc of PRECONFIGURED_COA) map.set(String(acc.code), acc);
    for (const acc of liveCoaAccounts) {
      const c = String(acc.code || acc.id || '').trim();
      if (c) map.set(c, { ...(map.get(c) || {}), ...acc, code: c });
    }
    if (!map.has(SUSPENSE_GL_CODE)) map.set(SUSPENSE_GL_CODE, SUSPENSE_GL_ACCOUNT);
    const blocked = new Set(['1020101', '1020102', '1020401']);
    return Array.from(map.values())
      .filter((a) => {
        const c = String(a.code || '');
        if (!c || a.isActive === false || blocked.has(c)) return false;
        return a.type === 'sub' || a.accountType === 'sub' || String(a.level) === '4' || String(a.level) === '5' || c === SUSPENSE_GL_CODE;
      })
      .sort((a, b) => String(a.code).localeCompare(String(b.code)))
      .map((a) => ({
        value: String(a.code),
        label: `${a.nameAr || a.nameEn || a.code} — ${a.code}`,
        nameAr: a.nameAr || a.nameEn || a.code,
        searchText: `${a.code} ${a.nameAr || ''} ${a.nameEn || ''}`,
      }));
  }, [liveCoaAccounts]);

  // Action feedback alert toast
  const [actionAlert, setActionAlert] = useState(null); // { type: 'success' | 'error', text: '' }
  useEffect(() => {
    if (actionAlert) {
      const t = setTimeout(() => setActionAlert(null), 4500);
      return () => clearTimeout(t);
    }
  }, [actionAlert]);

  // Focus on specific custody/advance record (and optional action=settle) when navigating from QR code
  const pendingQrActionRef = useRef(null);
  useEffect(() => {
    const captureQrTarget = (recordId, action, workerId, kind) => {
      if (!recordId) return;
      if (action === 'settle') {
        pendingQrActionRef.current = { recordId, workerId: workerId || '', kind: kind || (recordId.startsWith('ADV-') ? 'advance' : 'custody') };
      }
      setSearchQuery(recordId);
      if (recordId.startsWith('ADV-') || recordId.startsWith('DED-')) {
        setActiveHubTab('installments_schedule');
      } else if (recordId.startsWith('CST-DRF-') || recordId.startsWith('ADV-DRF-')) {
        setActiveHubTab('drafts');
      } else {
        setActiveHubTab('custodies_registry');
      }
      setTimeout(() => highlightTargetRow(recordId), 600);
    };

    const handleFocusCustody = (e) => {
      const { recordId, action, workerId, kind } = e.detail || {};
      captureQrTarget(recordId, action, workerId, kind);
    };

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const hp = new URLSearchParams((window.location.hash || '').split('?')[1] || '');
      const rId = sp.get('recordId') || hp.get('recordId') || sp.get('id') || hp.get('id');
      const action = sp.get('action') || hp.get('action') || '';
      const workerId = sp.get('workerId') || hp.get('workerId') || '';
      const kind = sp.get('kind') || hp.get('kind') || '';
      if (rId) {
        captureQrTarget(rId, action, workerId, kind);
      }
    }

    window.addEventListener('app_focus_transaction', handleFocusCustody);
    return () => window.removeEventListener('app_focus_transaction', handleFocusCustody);
  }, []);

  // Edit Active Custody/Advance Modal state
  const [editModal, setEditModal] = useState({ isOpen: false, item: null });

  // Clipboard copy state
  const [copiedId, setCopiedId] = useState(null);
  const handleCopyId = (eOrId, maybeId) => {
    let id = maybeId;
    if (typeof eOrId === 'string') {
      id = eOrId;
    } else {
      eOrId?.stopPropagation?.();
    }
    if (!id) return;
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((curr) => (curr === id ? null : curr));
    }, 2000);
  };

  // Helper to trigger standard A4 acknowledgment print for ANY custody or advance record
  const handlePrintRecord = (record) => {
    if (!record) return;
    const worker = workersList.find((w) => w.id === record.workerId);
    const safeName = resolveSourceDisplayName(record.sourceSafeId || record.safeId);

    setActivePrintDocument({
      id: record.id,
      type: record.type || (record.id.startsWith('ADV-') ? 'salary_advance' : 'custody_issue'),
      workerId: record.workerId,
      workerName: record.workerName || (isAr ? (worker?.nameAr || worker?.name) : (worker?.name || worker?.nameAr)),
      workerRole: resolveWorkerSubline(worker) || '',
      amount: Number(record.originalAmount || record.amount || 0),
      currency: record.currency || 'EGP',
      sourceSafeId: record.sourceSafeId || record.safeId || 'SAFE-01',
      sourceSafeName: safeName,
      denominations: record.denominations || {},
      notes: record.notes || record.statement || '',
      date: record.issuedAt || record.createdAt || record.date || new Date().toISOString(),
      issuedByName: record.issuedByName || currentUser?.name || currentUser?.nameAr || (isAr ? 'مسؤول الخزينة' : 'Vault Officer')
    });
  };

  // ---------------------------------------------------------------------------
  // 1. ISSUE MODAL STATE (صرف عهدة أو سلفة مع مسودة وتوقيع المستفيد)
  // ---------------------------------------------------------------------------
  const [issueModal, setIssueModal] = useState({
    isOpen: false,
    type: 'custody_issue',
    draftId: null,
    isDraftMode: false
  });
  const [issueWorkerId, setIssueWorkerId] = useState('');
  const [issueAmount, setIssueAmount] = useState('');
  const [issueSourceId, setIssueSourceId] = useState(() => (allSafes[0]?.id || 'SAFE-01'));
  const [issueDenoms, setIssueDenoms] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });
  const [issueNotes, setIssueNotes] = useState('');
  const [issueAttachments, setIssueAttachments] = useState([]);
  const [bankReleaseMethod, setBankReleaseMethod] = useState('cash_withdrawal'); // 'cash_withdrawal' | 'transfer_out' | 'cheque'
  const [issueChequeNumber, setIssueChequeNumber] = useState('');
  const [issueChequeDueDate, setIssueChequeDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [issueBankRefNumber, setIssueBankRefNumber] = useState('');
  const [issueAccountingMonth, setIssueAccountingMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [showIssueGlRouting, setShowIssueGlRouting] = useState(false);
  const [hasPrinted, setHasPrinted] = useState(false);
  const [signedDocument, setSignedDocument] = useState(null);
  const [isPrintingAck, setIsPrintingAck] = useState(false);
  const [isSubmittingIssue, setIsSubmittingIssue] = useState(false);
  const [issueError, setIssueError] = useState('');

  // ---------------------------------------------------------------------------
  // 2. CUSTODY SETTLEMENT MODAL STATE (تسوية عهدة: توريد نقدي أو فواتير متعددة)
  // ---------------------------------------------------------------------------
  const [custodySettleModal, setCustodySettleModal] = useState({
    isOpen: false,
    method: 'cash_return', // 'cash_return' | 'expense_bill'
    workerId: '',
    targetCustodyId: ''
  });
  const [custodySettleCashAmount, setCustodySettleCashAmount] = useState('');
  const [custodySettleDestId, setCustodySettleDestId] = useState(() => (allSafes[0]?.id || 'SAFE-01'));
  const [custodySettleDenoms, setCustodySettleDenoms] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });
  const [custodySettleNotes, setCustodySettleNotes] = useState('');
  const [custodySettleAttachments, setCustodySettleAttachments] = useState([]);
  const [settleAccountingMonth, setSettleAccountingMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [showSettleGlRouting, setShowSettleGlRouting] = useState(false);
  // Overspent Custody Reimbursement state
  const [reimbMode, setReimbMode] = useState('pay_later'); // 'pay_now' | 'pay_later'
  const [reimbSourceId, setReimbSourceId] = useState(() => (allSafes[0]?.id || 'SAFE-01'));
  const [reimbBankMethod, setReimbBankMethod] = useState('cash_withdrawal'); // 'cash_withdrawal' | 'cheque'
  const [reimbChequeNumber, setReimbChequeNumber] = useState('');
  const [reimbChequeDueDate, setReimbChequeDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reimbDenoms, setReimbDenoms] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });

  // Multiple Expense Items State for Liquidate Tab
  const [custodyExpenseItems, setCustodyExpenseItems] = useState([
    {
      id: 'exp-1',
      title: '',
      category: 'maintenance',
      costCenterId: 'CC-PROD-01',
      amount: '',
      invoiceNumber: '',
      vendorName: ''
    }
  ]);
  const [isSubmittingCustodySettle, setIsSubmittingCustodySettle] = useState(false);
  const [custodySettleError, setCustodySettleError] = useState('');

  // ---------------------------------------------------------------------------
  // 3. ADVANCE SETTLEMENT MODAL STATE (سداد نقدي / خصم راتب شهر / أقساط مجدولة)
  // ---------------------------------------------------------------------------
  const [advanceSettleModal, setAdvanceSettleModal] = useState({
    isOpen: false,
    settleType: 'cash', // 'cash' | 'payroll_deduction' | 'installments'
    workerId: '',
    targetAdvanceId: ''
  });
  const [advanceCashAmount, setAdvanceCashAmount] = useState('');
  const [advanceDestId, setAdvanceDestId] = useState(() => (allSafes[0]?.id || 'SAFE-01'));
  const [advanceDenoms, setAdvanceDenoms] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });
  const [advancePayrollMonth, setAdvancePayrollMonth] = useState(currentMonthValue);
  const [advancePayrollAmount, setAdvancePayrollAmount] = useState('');
  const [advanceInstallmentCount, setAdvanceInstallmentCount] = useState(3);
  const [advanceInstallmentRows, setAdvanceInstallmentRows] = useState([]);
  const [advanceSettleNotes, setAdvanceSettleNotes] = useState('');
  const [advanceSettleAttachments, setAdvanceSettleAttachments] = useState([]);
  const [isSubmittingAdvanceSettle, setIsSubmittingAdvanceSettle] = useState(false);
  const [advanceSettleError, setAdvanceSettleError] = useState('');

  // ---------------------------------------------------------------------------
  // CALCULATIONS & ACTIVE RESOLVERS
  // ---------------------------------------------------------------------------
  const totalCustodies = custodyRecords.reduce((sum, r) => sum + (Number(r.currentCustodyBalance) || 0), 0);
  const totalAdvances = custodyRecords.reduce((sum, r) => sum + (Number(r.currentAdvanceBalance) || 0), 0);

  const filteredRecords = custodyRecords.filter((r) => {
    const name = r.workerName?.toLowerCase() || '';
    const q = searchQuery.toLowerCase();
    return name.includes(q) || r.workerId?.toLowerCase().includes(q);
  });

  // 1. Issue Modal Resolvers
  const isIssueBank = Boolean(
    issueSourceId?.startsWith('BANK-') ||
      selectableBankAccounts.some((b) => b.id === issueSourceId)
  );
  const selectedIssueSafe = useMemo(() => {
    return allSafes.find((s) => s.id === issueSourceId) || allSafes[0];
  }, [allSafes, issueSourceId]);
  const issueSafeDenoms = selectedIssueSafe?.balances?.EGP?.denominations || {};
  const issueSafeBal = Number(selectedIssueSafe?.balances?.EGP?.currentBalance) || 0;
  const countedIssueBanknotes = useMemo(() => calculateBanknoteTotal(issueDenoms), [issueDenoms]);
  const numIssueAmount = Number(issueAmount) || 0;
  const isIssueBanknoteBalanced = isIssueBank || Math.abs(countedIssueBanknotes - numIssueAmount) < 0.005;

  const selectedIssueWorker = useMemo(() => {
    return workersList.find((w) => w.id === issueWorkerId) || null;
  }, [workersList, issueWorkerId]);

  const selectedIssueWorkerName = useMemo(() => {
    return isAr
      ? (selectedIssueWorker?.nameAr || selectedIssueWorker?.name || issueWorkerId)
      : (selectedIssueWorker?.name || selectedIssueWorker?.nameAr || issueWorkerId);
  }, [selectedIssueWorker, issueWorkerId, isAr]);

  // SearchableSelect options for beneficiary workers - STRICTLY without raw IDs
  const issueWorkerOptions = useMemo(() => {
    return workersList.map((w) => ({
      value: w.id,
      label: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
      sublabel: resolveWorkerSubline(w) || (isAr ? 'موظف' : 'Staff'),
      badgeText: w.employeeCode || ''
    }));
  }, [workersList, isAr]);

  const custodySettleWorkerOptions = useMemo(() => {
    return workersList
      .map((w) => {
        const rec = custodyRecords.find((r) => r.workerId === w.id);
        const bal = Number(rec?.currentCustodyBalance) || 0;
        return {
          value: w.id,
          label: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
          sublabel: bal > 0
            ? (isAr ? `عهدة معلقة: ${bal.toLocaleString()} ج.م${resolveWorkerSubline(w) ? ` • ${resolveWorkerSubline(w)}` : ''}` : `Custody Bal: ${bal.toLocaleString()} EGP${resolveWorkerSubline(w) ? ` • ${resolveWorkerSubline(w)}` : ''}`)
            : (resolveWorkerSubline(w) || (isAr ? 'موظف' : 'Staff')),
          badgeText: bal > 0 ? (isAr ? `${bal.toLocaleString()} ج.م` : `${bal.toLocaleString()} EGP`) : (w.employeeCode || '')
        };
      })
      .sort((a, b) => {
        const aBal = Number(custodyRecords.find((r) => r.workerId === a.value)?.currentCustodyBalance) || 0;
        const bBal = Number(custodyRecords.find((r) => r.workerId === b.value)?.currentCustodyBalance) || 0;
        return bBal - aBal;
      });
  }, [workersList, custodyRecords, isAr]);

  const advanceSettleWorkerOptions = useMemo(() => {
    return workersList
      .map((w) => {
        const rec = custodyRecords.find((r) => r.workerId === w.id);
        const bal = Number(rec?.currentAdvanceBalance) || 0;
        return {
          value: w.id,
          label: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
          sublabel: bal > 0
            ? (isAr ? `سلفة مستحقة: ${bal.toLocaleString()} ج.م${resolveWorkerSubline(w) ? ` • ${resolveWorkerSubline(w)}` : ''}` : `Advance Bal: ${bal.toLocaleString()} EGP${resolveWorkerSubline(w) ? ` • ${resolveWorkerSubline(w)}` : ''}`)
            : (resolveWorkerSubline(w) || (isAr ? 'موظف' : 'Staff')),
          badgeText: bal > 0 ? (isAr ? `${bal.toLocaleString()} ج.م` : `${bal.toLocaleString()} EGP`) : (w.employeeCode || '')
        };
      })
      .sort((a, b) => {
        const aBal = Number(custodyRecords.find((r) => r.workerId === a.value)?.currentAdvanceBalance) || 0;
        const bBal = Number(custodyRecords.find((r) => r.workerId === b.value)?.currentAdvanceBalance) || 0;
        return bBal - aBal;
      });
  }, [workersList, custodyRecords, isAr]);

  // Requirement: Issuance blocked until print of document and re-upload of signed one
  const canFinalizeIssue = useMemo(() => {
    if (isSubmittingIssue) return false;
    if (numIssueAmount <= 0) return false;
    if (!issueWorkerId) return false;
    if (!hasPrinted) return false;
    if (!signedDocument) return false;
    if (!isIssueBank) {
      if (!isIssueBanknoteBalanced) return false;
      if (issueSafeBal < numIssueAmount) return false;
    }
    return true;
  }, [
    isSubmittingIssue,
    numIssueAmount,
    issueWorkerId,
    hasPrinted,
    signedDocument,
    isIssueBank,
    isIssueBanknoteBalanced,
    issueSafeBal
  ]);

  // 2. Unified Custody Settlement Resolvers
  const selectedCustodyWorkerRecord = useMemo(() => {
    return custodyRecords.find((r) => r.workerId === custodySettleModal.workerId) || null;
  }, [custodyRecords, custodySettleModal.workerId]);
  const selectedTargetCustodyDoc = useMemo(() => {
    if (!custodySettleModal.targetCustodyId) return null;
    const workerCusts = selectedCustodyWorkerRecord?.activeCustodies || {};
    return workerCusts[custodySettleModal.targetCustodyId] || null;
  }, [selectedCustodyWorkerRecord, custodySettleModal.targetCustodyId]);
  const custodyOutstandingBalance = selectedTargetCustodyDoc
    ? Math.max(0, Number(selectedTargetCustodyDoc.remainingAmount) || 0)
    : Number(selectedCustodyWorkerRecord?.currentCustodyBalance) || 0;
  const isCustodyDestBank = Boolean(
    custodySettleDestId?.startsWith('BANK-') ||
      selectableBankAccounts.some((b) => b.id === custodySettleDestId)
  );
  const countedCustodyBanknotes = useMemo(() => calculateBanknoteTotal(custodySettleDenoms), [custodySettleDenoms]);
  const numCustodyCashAmount = Math.max(0, Number(custodySettleCashAmount) || 0);
  const isCustodyBanknoteBalanced =
    numCustodyCashAmount <= 0 || isCustodyDestBank || Math.abs(countedCustodyBanknotes - numCustodyCashAmount) < 0.005;
  const selectedCustodyDestSafe = useMemo(() => {
    return allSafes.find((s) => s.id === custodySettleDestId) || allSafes[0];
  }, [allSafes, custodySettleDestId]);
  const custodyDestSafeDenoms = selectedCustodyDestSafe?.balances?.EGP?.denominations || {};

  // Sum of itemized expenses in unified custody settlement modal
  const totalCustodyItemizedExpenses = useMemo(() => {
    return custodyExpenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  }, [custodyExpenseItems]);

  // Unified math: diff = outstanding - expenses
  const settleDiff = useMemo(() => {
    return Math.round((custodyOutstandingBalance - totalCustodyItemizedExpenses) * 100) / 100;
  }, [custodyOutstandingBalance, totalCustodyItemizedExpenses]);
  const surplusCashDue = settleDiff > 0.005 ? settleDiff : 0;
  const overSpentAmount = settleDiff < -0.005 ? Math.abs(settleDiff) : 0;
  useEffect(() => {
    if (custodySettleModal.isOpen && surplusCashDue <= 0.005 && Number(custodySettleCashAmount) > 0) {
      setCustodySettleCashAmount('0');
    }
  }, [custodySettleModal.isOpen, surplusCashDue, custodySettleCashAmount]);
  const effectiveSurplusReturn = surplusCashDue > 0 ? Math.min(numCustodyCashAmount, surplusCashDue) : 0;
  const closingCustodyPreview = Math.max(
    0,
    Math.round((custodyOutstandingBalance - totalCustodyItemizedExpenses - effectiveSurplusReturn) * 100) / 100
  );

  // Overspent reimbursement resolvers
  const isReimbBank = Boolean(
    reimbSourceId?.startsWith('BANK-') ||
      selectableBankAccounts.some((b) => b.id === reimbSourceId)
  );
  const selectedReimbSafe = useMemo(() => {
    return allSafes.find((s) => s.id === reimbSourceId) || allSafes[0];
  }, [allSafes, reimbSourceId]);
  const reimbSafeDenoms = selectedReimbSafe?.balances?.EGP?.denominations || {};
  const reimbSafeBal = Number(selectedReimbSafe?.balances?.EGP?.currentBalance) || 0;
  const countedReimbBanknotes = useMemo(() => calculateBanknoteTotal(reimbDenoms), [reimbDenoms]);
  const isReimbBanknoteBalanced =
    overSpentAmount <= 0 || reimbMode !== 'pay_now' || isReimbBank || Math.abs(countedReimbBanknotes - overSpentAmount) < 0.005;

  // 3. Advance Settlement Resolvers
  const selectedAdvanceWorkerRecord = useMemo(() => {
    return custodyRecords.find((r) => r.workerId === advanceSettleModal.workerId) || null;
  }, [custodyRecords, advanceSettleModal.workerId]);
  const advanceOutstandingBalance = Number(selectedAdvanceWorkerRecord?.currentAdvanceBalance) || 0;
  const isAdvanceDestBank = Boolean(
    advanceDestId?.startsWith('BANK-') ||
      selectableBankAccounts.some((b) => b.id === advanceDestId)
  );
  const countedAdvanceBanknotes = useMemo(() => calculateBanknoteTotal(advanceDenoms), [advanceDenoms]);
  const numAdvanceCashAmount = Number(advanceCashAmount) || 0;
  const isAdvanceBanknoteBalanced = isAdvanceDestBank || Math.abs(countedAdvanceBanknotes - numAdvanceCashAmount) < 0.005;
  const selectedAdvanceDestSafe = useMemo(() => {
    return allSafes.find((s) => s.id === advanceDestId) || allSafes[0];
  }, [allSafes, advanceDestId]);
  const advanceDestSafeDenoms = selectedAdvanceDestSafe?.balances?.EGP?.denominations || {};

  const totalAdvanceInstallmentsSum = useMemo(() => {
    return advanceInstallmentRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  }, [advanceInstallmentRows]);

  // ---------------------------------------------------------------------------
  // SSOT RESOLVERS & REGISTRIES
  // ---------------------------------------------------------------------------
  // 1. Live preview of SSOT ID in Issue Modal
  const previewIssueSsotId = useMemo(() => {
    if (issueModal.draftId) return issueModal.draftId;
    return generateCustodyOrAdvanceId({
      type: issueModal.type,
      safeId: issueSourceId,
      date: new Date(),
      existingRecords: custodyRecords,
      drafts: draftsList
    });
  }, [issueModal.type, issueModal.draftId, issueSourceId, custodyRecords, draftsList]);

  // Data to pass to CustodyAcknowledgmentPrintSlip
  const printDataForAck = useMemo(() => {
    return {
      id: issueModal.draftId || previewIssueSsotId,
      type: issueModal.type,
      workerId: issueWorkerId,
      workerName: selectedIssueWorkerName,
      workerRole: resolveWorkerSubline(selectedIssueWorker) || '',
      amount: numIssueAmount,
      currency: 'EGP',
      sourceSafeId: issueSourceId,
      sourceSafeName:
        allSafes.find((s) => s.id === issueSourceId)?.nameAr ||
        getAccountDisplayName(
          selectableBankAccounts.find((b) => b.id === issueSourceId) || {},
          isAr
        ) ||
        issueSourceId,
      denominations: isIssueBank ? {} : issueDenoms,
      notes: issueNotes,
      date: new Date().toISOString(),
      issuedByName: currentUser?.name || currentUser?.nameAr || currentUser?.id || 'مسؤول الخزينة'
    };
  }, [
    issueModal.draftId,
    previewIssueSsotId,
    issueModal.type,
    issueWorkerId,
    selectedIssueWorkerName,
    selectedIssueWorker,
    numIssueAmount,
    issueSourceId,
    allSafes,
    isIssueBank,
    issueDenoms,
    issueNotes,
    currentUser
  ]);

  // Filtered drafts list
  const filteredDrafts = useMemo(() => {
    return draftsList.filter((d) => {
      const q = searchQuery.toLowerCase();
      const name = (d.workerName || '').toLowerCase();
      const wid = (d.workerId || '').toLowerCase();
      const id = (d.id || '').toLowerCase();
      return name.includes(q) || wid.includes(q) || id.includes(q);
    });
  }, [draftsList, searchQuery]);

  // 2. Extract all active custodies across all workers
  const allActiveCustodies = useMemo(() => {
    const list = [];
    custodyRecords.forEach((r) => {
      const activeMap = r.activeCustodies || {};
      const activeKeys = Object.keys(activeMap);
      let indexedRemainingSum = 0;
      if (activeKeys.length > 0) {
        activeKeys.forEach((k) => {
          const item = activeMap[k];
          const rem = Number(item.remainingAmount) || 0;
          indexedRemainingSum += rem;
          if (item.status !== 'settled' && rem > 0.005) {
            list.push({ ...item, workerName: r.workerName, workerId: r.workerId });
          }
        });
      }
      
      const unindexedBalance = (Number(r.currentCustodyBalance) || 0) - indexedRemainingSum;
      if (unindexedBalance > 0.01) {
        list.push({
          id: `CST-LEGACY-${r.workerId}`,
          type: 'custody_issue',
          workerId: r.workerId,
          workerName: r.workerName,
          originalAmount: unindexedBalance,
          settledAmount: 0,
          remainingAmount: unindexedBalance,
          status: 'active',
          sourceSafeId: 'SAFE-01',
          issuedAt: r.history?.[0]?.date || new Date().toISOString(),
          notes: isAr ? 'رصيد عهدة سابق' : 'Legacy open custody',
          isLegacy: true
        });
      }
    });
    return list.sort((a, b) => new Date(b.issuedAt || 0) - new Date(a.issuedAt || 0));
  }, [custodyRecords, isAr]);

      // 3. Extract all active advances across all workers (merged with live SSOT!)
  const allActiveAdvances = useMemo(() => {
    const list = [];
    const seenAdv = new Set();
    custodyRecords.forEach((r) => {
      const activeMap = r.activeAdvances || {};
      const activeKeys = Object.keys(activeMap);
      let indexedRemainingSum = 0;
      if (activeKeys.length > 0) {
        activeKeys.forEach((k) => {
          const item = activeMap[k];
          if (!item || !item.id || String(item.id).startsWith('PLAN-')) return;
          seenAdv.add(item.id);
          const merged = { ...item, ...(ssotRecordsMap[item.id] || {}) };
          if (merged.status === 'reversed') return;
          const orig = Number(merged.originalAmount || merged.amount || 0);
          const stld = Number(merged.settledAmount || 0);
          const rem = merged.remainingAmount !== undefined ? Number(merged.remainingAmount) : Math.max(0, orig - stld);
          indexedRemainingSum += rem;
          if (merged.status !== 'settled' && rem > 0.005) {
            list.push({ ...merged, workerName: r.workerName, workerId: r.workerId, remainingAmount: rem, settledAmount: stld, originalAmount: orig });
          }
        });
      }
      
      const unindexedBalance = (Number(r.currentAdvanceBalance) || 0) - indexedRemainingSum;
      if (unindexedBalance > 0.01) {
        list.push({
          id: `ADV-LEGACY-${r.workerId}`,
          type: 'salary_advance',
          workerId: r.workerId,
          workerName: r.workerName,
          originalAmount: unindexedBalance,
          settledAmount: 0,
          remainingAmount: unindexedBalance,
          status: 'active',
          sourceSafeId: 'SAFE-01',
          issuedAt: r.history?.[0]?.date || new Date().toISOString(),
          notes: isAr ? 'رصيد سلفة سابق' : 'Legacy open advance',
          isLegacy: true
        });
      }
    });
    Object.values(ssotRecordsMap).forEach((s) => {
      if (!s || !s.id || seenAdv.has(s.id) || String(s.id).startsWith('PLAN-')) return;
      if (s.type !== 'salary_advance' || s.status === 'reversed' || s.status === 'settled') return;
      const orig = Number(s.originalAmount || s.amount || 0);
      const stld = Number(s.settledAmount || 0);
      const rem = s.remainingAmount !== undefined ? Number(s.remainingAmount) : Math.max(0, orig - stld);
      if (rem > 0.005) {
        list.push({ ...s, remainingAmount: rem, settledAmount: stld, originalAmount: orig });
      }
    });
    return list.sort((a, b) => new Date(b.issuedAt || 0) - new Date(a.issuedAt || 0));
  }, [custodyRecords, ssotRecordsMap, isAr]);

  // 4. Extract all future installments and scheduled/deducted deductions across all advances
  const allScheduledDeductions = useMemo(() => {
    const list = [];
    allActiveAdvances.forEach((adv) => {
      if (adv.installments && Array.isArray(adv.installments) && adv.installments.length > 0) {
        adv.installments.forEach((inst, idx) => {
          list.push({
            id: inst.id || `${adv.id}-INS-${idx + 1}`,
            parentAdvanceId: adv.id,
            workerId: adv.workerId,
            workerName: adv.workerName,
            month: String(inst.monthKey || inst.month || '').slice(0, 7),
            amount: Number(inst.plannedAmount ?? inst.amount ?? 0),
            deductedAmount: Number(inst.deductedAmount || 0),
            status: inst.status || 'scheduled',
            payrollRunId: inst.payrollRunId || null,
            installmentNumber: inst.installmentNumber || idx + 1,
            notes: inst.notes || ''
          });
        });
      } else if (adv.settlementMethod === 'payroll_deduction' && adv.payrollMonth) {
        list.push({
          id: adv.deductionId || `DED-${adv.id}-${formatYYMM(adv.payrollMonth)}`,
          parentAdvanceId: adv.id,
          workerId: adv.workerId,
          workerName: adv.workerName,
          month: String(adv.payrollMonth).slice(0, 7),
          amount: Number(adv.remainingAmount) || 0,
          deductedAmount: 0,
          status: 'scheduled',
          notes: adv.notes || ''
        });
      }
    });
    return list.sort((a, b) => (a.month || '').localeCompare(b.month || ''));
  }, [allActiveAdvances]);

  // 5. Filtered active custodies and scheduled deductions
  const filteredCustodies = useMemo(() => {
    return allActiveCustodies.filter((c) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        (c.id && c.id.toLowerCase().includes(q)) ||
        (c.workerName && c.workerName.toLowerCase().includes(q)) ||
        (c.workerId && c.workerId.toLowerCase().includes(q)) ||
        (c.sourceSafeId && c.sourceSafeId.toLowerCase().includes(q))
      );
    });
  }, [allActiveCustodies, searchQuery]);

  const filteredDeductions = useMemo(() => {
    return allScheduledDeductions.filter((d) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        (d.id && d.id.toLowerCase().includes(q)) ||
        (d.parentAdvanceId && d.parentAdvanceId.toLowerCase().includes(q)) ||
        (d.workerName && d.workerName.toLowerCase().includes(q)) ||
        (d.workerId && d.workerId.toLowerCase().includes(q)) ||
        (d.month && d.month.includes(q))
      );
    });
  }, [allScheduledDeductions, searchQuery]);

  // 6. Comprehensive Extraction of ALL Present and Past Records across all workers & statuses
  const allHistoricalAndActiveRecords = useMemo(() => {
    const list = [];
    const seenIds = new Set();

    custodyRecords.forEach((r) => {
      const workerMeta = workersList.find((w) => w.id === r.workerId);
      const resolvedWorkerName = isAr
        ? (workerMeta?.nameAr || workerMeta?.name || r.workerName || r.workerId)
        : (workerMeta?.name || workerMeta?.nameAr || r.workerName || r.workerId);
      const workerRole = resolveWorkerSubline(workerMeta);

      // A. Extract all records from activeCustodies map (active, partially_settled, settled)
      const activeMap = r.activeCustodies || {};
      let indexedCustodyRem = 0;
      Object.keys(activeMap).forEach((k) => {
        const item = activeMap[k];
        if (item && item.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          const orig = Number(item.originalAmount || item.amount || 0);
          const stld = Number(item.settledAmount || 0);
          const rem = item.remainingAmount !== undefined ? Number(item.remainingAmount) : Math.max(0, orig - stld);
          indexedCustodyRem += rem;
          let status = item.status;
          if (!status) {
            status = rem <= 0.005 ? 'settled' : stld > 0 ? 'partially_settled' : 'active';
          }
          list.push({
            ...item,
            id: item.id,
            type: 'custody_issue',
            workerId: r.workerId,
            workerName: resolvedWorkerName,
            workerRole,
            originalAmount: orig,
            settledAmount: stld,
            remainingAmount: rem,
            status,
            issuedAt: item.issuedAt || item.date || item.createdAt || new Date().toISOString(),
            sourceSafeId: item.sourceSafeId || 'SAFE-01',
            attachments: Array.isArray(item.attachments) ? item.attachments : [],
            signedDocument: item.signedDocument || null,
            notes: item.notes || item.description || ''
          });
        }
      });

      // B. Extract all records from activeAdvances map (active, partially_settled, settled)
      const advMap = r.activeAdvances || {};
      let indexedAdvanceRem = 0;
      Object.keys(advMap).forEach((k) => {
        const item = advMap[k];
        if (item && item.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          const ssotOverride = ssotRecordsMap[item.id] || {};
          const merged = { ...item, ...ssotOverride };
          const orig = Number(merged.originalAmount || merged.amount || 0);
          const stld = Number(merged.settledAmount || 0);
          const rem = merged.remainingAmount !== undefined ? Number(merged.remainingAmount) : Math.max(0, orig - stld);
          if (merged.status !== 'reversed') indexedAdvanceRem += rem;
          let status = merged.status;
          if (!status) {
            status = rem <= 0.005 ? 'settled' : stld > 0 ? 'partially_settled' : 'active';
          }
          list.push({
            ...merged,
            id: merged.id,
            type: 'salary_advance',
            workerId: r.workerId,
            workerName: resolvedWorkerName,
            workerRole,
            originalAmount: orig,
            settledAmount: stld,
            remainingAmount: rem,
            status,
            issuedAt: item.issuedAt || item.date || item.createdAt || new Date().toISOString(),
            sourceSafeId: item.sourceSafeId || 'SAFE-01',
            attachments: Array.isArray(item.attachments) ? item.attachments : [],
            signedDocument: item.signedDocument || null,
            notes: item.notes || item.description || ''
          });
        }
      });

      // C. Unindexed legacy custody balance (if any)
      const unindexedCustody = (Number(r.currentCustodyBalance) || 0) - indexedCustodyRem;
      if (unindexedCustody > 0.01) {
        const legacyId = `CST-LEGACY-${r.workerId}`;
        if (!seenIds.has(legacyId)) {
          seenIds.add(legacyId);
          list.push({
            id: legacyId,
            type: 'custody_issue',
            workerId: r.workerId,
            workerName: resolvedWorkerName,
            workerRole,
            originalAmount: unindexedCustody,
            settledAmount: 0,
            remainingAmount: unindexedCustody,
            status: 'active',
            sourceSafeId: 'SAFE-01',
            issuedAt: r.history?.[0]?.date || new Date().toISOString(),
            notes: isAr ? 'رصيد عهدة تشغيل سابق' : 'Legacy open custody balance',
            attachments: [],
            isLegacy: true
          });
        }
      }

      // D. Unindexed legacy advance balance (if any)
      const unindexedAdvance = (Number(r.currentAdvanceBalance) || 0) - indexedAdvanceRem;
      if (unindexedAdvance > 0.01) {
        const legacyId = `ADV-LEGACY-${r.workerId}`;
        if (!seenIds.has(legacyId)) {
          seenIds.add(legacyId);
          list.push({
            id: legacyId,
            type: 'salary_advance',
            workerId: r.workerId,
            workerName: resolvedWorkerName,
            workerRole,
            originalAmount: unindexedAdvance,
            settledAmount: 0,
            remainingAmount: unindexedAdvance,
            status: 'active',
            sourceSafeId: 'SAFE-01',
            issuedAt: r.history?.[0]?.date || new Date().toISOString(),
            notes: isAr ? 'رصيد سلفة شخصية سابق' : 'Legacy open advance balance',
            attachments: [],
            isLegacy: true
          });
        }
      }

      // E. Scan history array strictly for real past issuances not indexed above (never settlements/plans!)
      if (Array.isArray(r.history)) {
        r.history.forEach((h) => {
          const recId = String(h.id || h.voucherId || '');
          if (!recId || recId.startsWith('PLAN-') || seenIds.has(recId)) return;
          const isCustody = h.type === 'custody_issue';
          const isAdvance = h.type === 'salary_advance';
          if (isCustody || isAdvance) {
            seenIds.add(recId);
            const amount = Number(h.amount || h.debit || 0);
            list.push({
              id: recId,
              type: isAdvance ? 'salary_advance' : 'custody_issue',
              workerId: r.workerId,
              workerName: resolvedWorkerName,
              workerRole,
              originalAmount: amount,
              settledAmount: amount,
              remainingAmount: 0,
              status: 'settled',
              sourceSafeId: h.sourceSafeId || h.safeId || 'SAFE-01',
              issuedAt: h.date || new Date().toISOString(),
              notes: h.notes || h.description || '',
              attachments: Array.isArray(h.attachments) ? h.attachments : []
            });
          }
        });
      }
    });

    // Include any reversed / SSOT-only records not present in activeCustodies/activeAdvances
    Object.values(ssotRecordsMap).forEach((s) => {
      if (!s || !s.id || seenIds.has(s.id)) return;
      seenIds.add(s.id);
      const workerMeta = workersList.find((w) => w.id === s.workerId);
      const resolvedWorkerName = isAr
        ? (workerMeta?.nameAr || workerMeta?.name || s.workerName || s.workerId)
        : (workerMeta?.name || workerMeta?.nameAr || s.workerName || s.workerId);
      list.push({
        ...s,
        workerName: resolvedWorkerName,
        workerRole: resolveWorkerSubline(workerMeta),
        originalAmount: Number(s.originalAmount || s.amount || 0),
        settledAmount: Number(s.settledAmount || 0),
        remainingAmount: s.status === 'reversed' ? 0 : Number(s.remainingAmount ?? Math.max(0, Number(s.originalAmount || 0) - Number(s.settledAmount || 0))),
        attachments: Array.isArray(s.attachments) ? s.attachments : [],
        signedDocument: s.signedDocument || null,
        notes: s.notes || s.description || '',
      });
    });

    return list.sort((a, b) => new Date(b.issuedAt || 0) - new Date(a.issuedAt || 0));
  }, [custodyRecords, ssotRecordsMap, departmentsMap, workersList, isAr]);

  // 7. Filtered master register records (type filter, status filter, search query)
  const filteredAllRecords = useMemo(() => {
    let list = allHistoricalAndActiveRecords;

    // Type filter
    if (masterRegisterTypeFilter === 'custody') {
      list = list.filter((r) => r.type === 'custody_issue');
    } else if (masterRegisterTypeFilter === 'advance') {
      list = list.filter((r) => r.type === 'salary_advance');
    }

    // Status filter
    if (masterRegisterStatusFilter === 'active') {
      list = list.filter((r) => r.status === 'active' && r.remainingAmount > 0.005);
    } else if (masterRegisterStatusFilter === 'partially_settled') {
      list = list.filter((r) => r.status === 'partially_settled' || (r.settledAmount > 0 && r.remainingAmount > 0.005));
    } else if (masterRegisterStatusFilter === 'settled') {
      list = list.filter((r) => r.status === 'settled' || r.remainingAmount <= 0.005);
    }

    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((r) => {
        return (
          (r.id && r.id.toLowerCase().includes(q)) ||
          (r.workerName && r.workerName.toLowerCase().includes(q)) ||
          (r.notes && r.notes.toLowerCase().includes(q)) ||
          (r.sourceSafeId && r.sourceSafeId.toLowerCase().includes(q))
        );
      });
    }

    return list;
  }, [allHistoricalAndActiveRecords, masterRegisterTypeFilter, masterRegisterStatusFilter, searchQuery]);

  useRecordDeepLinkTarget({
    routeTabId: 'custodies_advances',
    acceptedTabs: ['cash_safes'],
    extraIdParams: ['id'],
    loading: false,
    hasRecord: (id) => allHistoricalAndActiveRecords.some((r) => r.id === id),
    onSubTabChange: (sub) => {
      if (['all_records', 'roster', 'custodies_registry', 'installments_schedule', 'drafts'].includes(sub)) {
        setActiveHubTab(sub);
      }
    },
    onRevealRecord: () => {
      const hadFilters = Boolean(searchQuery.trim() || masterRegisterTypeFilter !== 'all' || masterRegisterStatusFilter !== 'all');
      setActiveHubTab('all_records');
      setSearchQuery('');
      setMasterRegisterTypeFilter('all');
      setMasterRegisterStatusFilter('all');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار العهدة/السلفة' : 'Filters cleared to show the target custody/advance', 'info');
      }
    },
  });

  // ---------------------------------------------------------------------------
  // AUTO-FILL HELPERS
  // ---------------------------------------------------------------------------
  const handleAutoFillIssue = () => {
    if (numIssueAmount <= 0) return;
    let remaining = numIssueAmount;
    const optimal = {};
    EGP_DENOMINATIONS.forEach((d) => (optimal[d] = 0));

    for (const denom of EGP_DENOMINATIONS) {
      if (remaining < denom) continue;
      const neededNotes = Math.floor(remaining / denom);
      const availableNotes = isIssueBank ? Infinity : (Number(issueSafeDenoms[denom]) || 0);
      const countToTake = Math.min(neededNotes, availableNotes);

      if (countToTake > 0) {
        optimal[denom] = countToTake;
        remaining = Math.round((remaining - countToTake * denom) * 100) / 100;
      }
    }
    setIssueDenoms(optimal);
    setIssueError('');
  };

  const handleAutoFillCustodyReturn = () => {
    if (numCustodyCashAmount <= 0) return;
    let remaining = numCustodyCashAmount;
    const optimal = {};
    EGP_DENOMINATIONS.forEach((d) => (optimal[d] = 0));

    for (const denom of EGP_DENOMINATIONS) {
      if (remaining < denom) continue;
      const countToTake = Math.floor(remaining / denom);
      if (countToTake > 0) {
        optimal[denom] = countToTake;
        remaining = Math.round((remaining - countToTake * denom) * 100) / 100;
      }
    }
    setCustodySettleDenoms(optimal);
    setCustodySettleError('');
  };

  const handleAutoFillAdvanceReturn = () => {
    if (numAdvanceCashAmount <= 0) return;
    let remaining = numAdvanceCashAmount;
    const optimal = {};
    EGP_DENOMINATIONS.forEach((d) => (optimal[d] = 0));

    for (const denom of EGP_DENOMINATIONS) {
      if (remaining < denom) continue;
      const countToTake = Math.floor(remaining / denom);
      if (countToTake > 0) {
        optimal[denom] = countToTake;
        remaining = Math.round((remaining - countToTake * denom) * 100) / 100;
      }
    }
    setAdvanceDenoms(optimal);
    setAdvanceSettleError('');
  };

  const handleIssueDenomChange = (denom, val) => {
    if (val === '' || val === undefined) {
      setIssueDenoms((prev) => ({ ...prev, [denom]: 0 }));
      setIssueError('');
      return;
    }
    if (val === '-' || val === '-0') {
      setIssueDenoms((prev) => ({ ...prev, [denom]: '-' }));
      return;
    }
    const clean = String(val).replace(/[^0-9-]/g, '');
    const count = parseInt(clean, 10);
    setIssueDenoms((prev) => ({ ...prev, [denom]: isNaN(count) ? 0 : count }));
    setIssueError('');
  };

  const handleToggleIssueSign = (denom) => {
    setIssueDenoms((prev) => {
      const current = Number(prev[denom]) || 0;
      if (current === 0) return { ...prev, [denom]: -1 };
      return { ...prev, [denom]: -current };
    });
    setIssueError('');
  };

  const handleCustodySettleDenomChange = (denom, val) => {
    if (val === '' || val === undefined) {
      setCustodySettleDenoms((prev) => ({ ...prev, [denom]: 0 }));
      setCustodySettleError('');
      return;
    }
    if (val === '-' || val === '-0') {
      setCustodySettleDenoms((prev) => ({ ...prev, [denom]: '-' }));
      return;
    }
    const clean = String(val).replace(/[^0-9-]/g, '');
    const count = parseInt(clean, 10);
    setCustodySettleDenoms((prev) => ({ ...prev, [denom]: isNaN(count) ? 0 : count }));
    setCustodySettleError('');
  };

  const handleToggleCustodySettleSign = (denom) => {
    setCustodySettleDenoms((prev) => {
      const current = Number(prev[denom]) || 0;
      if (current === 0) return { ...prev, [denom]: -1 };
      return { ...prev, [denom]: -current };
    });
    setCustodySettleError('');
  };

  const handleAdvanceDenomChange = (denom, val) => {
    if (val === '' || val === undefined) {
      setAdvanceDenoms((prev) => ({ ...prev, [denom]: 0 }));
      setAdvanceSettleError('');
      return;
    }
    if (val === '-' || val === '-0') {
      setAdvanceDenoms((prev) => ({ ...prev, [denom]: '-' }));
      return;
    }
    const clean = String(val).replace(/[^0-9-]/g, '');
    const count = parseInt(clean, 10);
    setAdvanceDenoms((prev) => ({ ...prev, [denom]: isNaN(count) ? 0 : count }));
    setAdvanceSettleError('');
  };

  const handleToggleAdvanceSign = (denom) => {
    setAdvanceDenoms((prev) => {
      const current = Number(prev[denom]) || 0;
      if (current === 0) return { ...prev, [denom]: -1 };
      return { ...prev, [denom]: -current };
    });
    setAdvanceSettleError('');
  };

  // Helper to generate installment schedule rows with SSOT IDs
  const generateInstallments = (count, totalTarget, parentAdvanceId = '') => {
    const now = new Date();
    const rows = [];
    const target = Number(totalTarget) || advanceOutstandingBalance || 0;
    const baseMonthly = count > 0 ? Math.floor(target / count) : 0;
    const remainder = target - (baseMonthly * count);

    for (let i = 0; i < count; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const mStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const amt = i === 0 ? (baseMonthly + remainder) : baseMonthly;
      const instId = parentAdvanceId
        ? generateAdvanceInstallmentId(parentAdvanceId, i + 1, mStr)
        : `ADV-INS${i + 1}-${formatYYMM(mStr)}`;

      rows.push({
        id: instId,
        installmentNumber: i + 1,
        month: mStr,
        amount: amt > 0 ? String(amt) : '',
        notes: ''
      });
    }
    return rows;
  };

  // ---------------------------------------------------------------------------
  // MODAL OPENERS & DRAFT HANDLERS
  // ---------------------------------------------------------------------------
  const handleOpenIssue = (type = 'custody_issue', workerId = '') => {
    setIssueModal({ isOpen: true, type, draftId: null, isDraftMode: false });
    setIssueWorkerId(workerId);
    setIssueAmount('');
    setIssueError('');
    setIssueNotes('');
    setIssueAttachments([]);
    setHasPrinted(false);
    setSignedDocument(null);
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    setIssueDenoms(init);
  };

  const handleResumeDraft = (draft) => {
    setIssueModal({
      isOpen: true,
      type: draft.type || 'custody_issue',
      draftId: draft.id,
      isDraftMode: true
    });
    setIssueWorkerId(draft.workerId || '');
    setIssueAmount(String(draft.amount || ''));
    setIssueSourceId(draft.sourceSafeId || allSafes[0]?.id || 'SAFE-01');
    if (draft.denominations) {
      setIssueDenoms({ ...draft.denominations });
    }
    setIssueNotes(draft.notes || '');
    setIssueAttachments(Array.isArray(draft.attachments) ? [...draft.attachments] : []);
    setSignedDocument(draft.signedDocument || null);
    setHasPrinted(Boolean(draft.hasPrinted));
    setIssueError('');
  };

  const handleDirectPrintDraft = (draft) => {
    setIssueWorkerId(draft.workerId || '');
    setIssueAmount(String(draft.amount || ''));
    setIssueSourceId(draft.sourceSafeId || allSafes[0]?.id || 'SAFE-01');
    setIssueModal((prev) => ({
      ...prev,
      draftId: draft.id,
      type: draft.type || 'custody_issue'
    }));
    setIsPrintingAck(true);
  };

  const handleDeleteDraft = async (draftId) => {
    if (!(await showConfirm({ message: isAr ? 'هل أنت متأكد من حذف هذه المسودة نهائياً؟' : 'Are you sure you want to delete this draft?', variant: 'danger' }))) {
      return;
    }
    try {
      await deleteCustodyAdvanceDraft(draftId);
      setActionAlert({
        type: 'success',
        text: isAr ? 'تم حذف المسودة بنجاح' : 'Draft deleted successfully'
      });
    } catch (err) {
      showAlert({ message: err.message || 'Failed to delete draft', variant: 'error' });
    }
  };

  const handleOpenPrintAck = () => {
    if (!issueWorkerId) {
      setIssueError(isAr ? 'يرجى اختيار الموظف المستفيد قبل الطباعة' : 'Please select beneficiary worker before printing');
      return;
    }
    if (numIssueAmount <= 0) {
      setIssueError(isAr ? 'يرجى إدخال مبلغ صحيح قبل الطباعة' : 'Please enter valid amount before printing');
      return;
    }
    setIssueError('');
    setIsPrintingAck(true);
  };

  const handleSignedDocUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const fileData = await fileToDataUrl(file);
      if (fileData) {
        setSignedDocument({
          ...fileData,
          isSignedAcknowledgement: true,
          uploadedAt: new Date().toISOString()
        });
        setIssueError('');
      }
    } catch (err) {
      console.error('Signed document upload error:', err);
      setIssueError(isAr ? 'فشل تحميل ملف الإقرار' : 'Failed to upload document');
    } finally {
      if (e.target) e.target.value = '';
    }
  };

  const handleSaveDraft = async () => {
    if (!issueWorkerId) {
      setIssueError(isAr ? 'يرجى اختيار الموظف المستفيد لحفظ المسودة' : 'Please select beneficiary staff member');
      return;
    }
    if (numIssueAmount <= 0) {
      setIssueError(isAr ? 'يرجى إدخال مبلغ صحيح لحفظ المسودة' : 'Please enter a valid amount');
      return;
    }

    setIsSubmittingIssue(true);
    setIssueError('');

    try {
      const targetDraftId = issueModal.draftId || previewIssueSsotId;
      const cleanIssueDenoms = Object.fromEntries(
        Object.entries(issueDenoms).map(([k, v]) => [k, Number(v) || 0])
      );

      await saveCustodyAdvanceDraft({
        draftId: targetDraftId,
        type: issueModal.type,
        workerId: issueWorkerId,
        workerName: selectedIssueWorkerName,
        amount: numIssueAmount,
        currency: 'EGP',
        sourceSafeId: issueSourceId,
        denominations: isIssueBank ? {} : cleanIssueDenoms,
        notes: issueNotes,
        attachments: issueAttachments,
        signedDocument,
        hasPrinted,
        currentUser
      });

      setIssueModal({ isOpen: false, type: 'custody_issue', draftId: null, isDraftMode: false });
      setIssueAmount('');
      setIssueNotes('');
      setIssueAttachments([]);
      setSignedDocument(null);
      setHasPrinted(false);
      setActionAlert({
        type: 'success',
        text: isAr
          ? 'تم حفظ العملية كمسودة بنجاح! يمكنك استكمال الطباعة والتوقيع والصرف في أي وقت من تبويب "مسودات بانتظار التوقيع".'
          : 'Saved as draft! You can complete signature and disbursement anytime from the Drafts tab.'
      });
    } catch (err) {
      setIssueError(err.message || (isAr ? 'فشل حفظ المسودة' : 'Failed to save draft'));
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  const handleOpenSettleCustody = (workerId = '', method = 'cash_return', targetCustodyId = '') => {
    const initialWorkerId = workerId || custodyRecords.find((r) => (Number(r.currentCustodyBalance) || 0) > 0)?.workerId || '';
    const initialRecord = custodyRecords.find((r) => r.workerId === initialWorkerId);
    
    // Find open custodies for this worker
    const workerCustodies = allActiveCustodies.filter((c) => c.workerId === initialWorkerId);
    const chosenCustody = (targetCustodyId && workerCustodies.find((c) => c.id === targetCustodyId)) || workerCustodies[0] || null;
    const initialBal = chosenCustody ? Number(chosenCustody.remainingAmount) : (Number(initialRecord?.currentCustodyBalance) || 0);

    setCustodySettleModal({
      isOpen: true,
      method,
      workerId: initialWorkerId,
      targetCustodyId: chosenCustody?.id || ''
    });
    setCustodySettleCashAmount(method === 'cash_return' && initialBal > 0 ? String(initialBal) : '0');
    setCustodyExpenseItems([
      {
        id: 'exp-1',
        title: '',
        amount: method === 'cash_return' ? '' : (initialBal > 0 ? String(initialBal) : ''),
        invoiceNumber: '',
        accountCode: '',
        accountNameAr: ''
      }
    ]);
    setCustodySettleError('');
    setCustodySettleNotes('');
    setCustodySettleAttachments([]);
    setShowSettleGlRouting(false);
    setReimbMode('pay_later');
    setReimbChequeNumber('');
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    setCustodySettleDenoms(init);
    setReimbDenoms({ ...init });
  };

  const handleOpenSettleAdvance = (workerId = '', settleType = 'cash', targetAdvanceId = '') => {
    const initialWorkerId = workerId || custodyRecords.find((r) => (Number(r.currentAdvanceBalance) || 0) > 0)?.workerId || '';
    const initialRecord = custodyRecords.find((r) => r.workerId === initialWorkerId);

    const workerAdvances = allActiveAdvances.filter((a) => a.workerId === initialWorkerId);
    const chosenAdvance = (targetAdvanceId && workerAdvances.find((a) => a.id === targetAdvanceId)) || workerAdvances[0] || null;
    const initialBal = chosenAdvance ? Number(chosenAdvance.remainingAmount) : (Number(initialRecord?.currentAdvanceBalance) || 0);

    setAdvanceSettleModal({
      isOpen: true,
      settleType,
      workerId: initialWorkerId,
      targetAdvanceId: chosenAdvance?.id || ''
    });
    setAdvanceCashAmount(initialBal > 0 ? String(initialBal) : '');
    setAdvancePayrollMonth(currentMonthValue);
    setAdvancePayrollAmount(initialBal > 0 ? String(initialBal) : '');
    setAdvanceInstallmentCount(3);
    setAdvanceInstallmentRows(generateInstallments(3, initialBal, chosenAdvance?.id || ''));
    setAdvanceSettleError('');
    setAdvanceSettleNotes('');
    setAdvanceSettleAttachments([]);
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    setAdvanceDenoms(init);
  };

  // Consume one-shot QR settle deep-link once live custody records arrive
  useEffect(() => {
    const req = pendingQrActionRef.current;
    if (!req || !req.recordId) return;
    if (custodyRecords.length === 0) return;

    const match = allHistoricalAndActiveRecords.find((item) => item.id === req.recordId);
    pendingQrActionRef.current = null;

    if (match) {
      const rem = Number(match.remainingAmount) || 0;
      if (match.status === 'settled' || rem <= 0.01) {
        setActiveHubTab('all_records');
        setSearchQuery(match.id);
        setActionAlert({
          type: 'success',
          text: isAr
            ? `السجل (${match.id}) مسوى بالكامل بالفعل.`
            : `Record (${match.id}) is already fully settled.`,
        });
      } else if (req.kind === 'advance' || match.type === 'salary_advance') {
        handleOpenSettleAdvance(match.workerId || req.workerId, 'cash', match.id);
      } else {
        handleOpenSettleCustody(match.workerId || req.workerId, 'expense_bill', match.id);
      }
    } else if (req.workerId) {
      if (req.kind === 'advance') {
        handleOpenSettleAdvance(req.workerId, 'cash', req.recordId);
      } else {
        handleOpenSettleCustody(req.workerId, 'expense_bill', req.recordId);
      }
    }

    // Clear one-shot params so page reload doesn't re-open modal
    if (typeof window !== 'undefined' && window.location.hash.includes('?')) {
      const [hashTab, hashQ] = window.location.hash.split('?');
      const params = new URLSearchParams(hashQ || '');
      params.delete('action');
      params.delete('recordId');
      params.delete('workerId');
      params.delete('kind');
      const nextQ = params.toString();
      window.history.replaceState(null, '', nextQ ? `${hashTab}?${nextQ}` : hashTab);
    }
  }, [custodyRecords, allHistoricalAndActiveRecords]);

  // ---------------------------------------------------------------------------
  // SUBMISSION HANDLERS
  // ---------------------------------------------------------------------------
  // 1. Submit Issue Custody or Advance
  const handleSubmitIssue = async (e) => {
    e.preventDefault();
    if (!issueWorkerId) {
      setIssueError(isAr ? 'يرجى اختيار العامل / الموظف المستفيد' : 'Please select beneficiary staff member');
      return;
    }
    if (numIssueAmount <= 0) {
      setIssueError(isAr ? 'يرجى إدخال مبلغ صحيح أكبر من الصفر' : 'Please enter a valid amount greater than zero');
      return;
    }
    if (!hasPrinted) {
      setIssueError(isAr ? 'يلزم أولاً طباعة إقرار وتعهد الاستلام للتوقيع' : 'You must print the acknowledgment form for signature first');
      return;
    }
    if (!signedDocument) {
      setIssueError(isAr ? 'يلزم إعادة رفع الإقرار بعد توقيع المستفيد باليد لاعتماد الصرف' : 'You must upload the signed acknowledgment document before issuing');
      return;
    }

    if (!isIssueBank) {
      if (!isIssueBanknoteBalanced) {
        setIssueError(isAr ? 'تفقيط الفئات الورقية غير متطابق مع إجمالي المبلغ' : 'Banknote counts do not match total amount');
        return;
      }
      if (issueSafeBal < numIssueAmount) {
        setIssueError(
          isAr
            ? `رصيد الخزينة المصدرية (${issueSafeBal.toLocaleString()} ج.م) لا يكفي لصرف هذا المبلغ`
            : `Source safe balance (${issueSafeBal.toLocaleString()} EGP) is insufficient`
        );
        return;
      }
    } else if (bankReleaseMethod === 'cheque' && !issueChequeNumber.trim()) {
      setIssueError(isAr ? 'يرجى إدخال رقم الشيك عند اختيار الصرف بشيك بنكي' : 'Cheque number is required for cheque releases');
      return;
    }

    if (issueNotes.trim().length < 3) {
      setIssueError(isAr ? 'يرجى إدخال بيان وسبب صرف واضح (3 أحرف على الأقل) لتسهيل المراجعة والتوجيه المحاسبي' : 'Please enter a clear disbursement statement (at least 3 characters)');
      return;
    }

    setIsSubmittingIssue(true);
    setIssueError('');

    try {
      const worker = workersList.find((w) => w.id === issueWorkerId);
      const workerName = isAr
        ? (worker?.nameAr || worker?.name || issueWorkerId)
        : (worker?.name || worker?.nameAr || issueWorkerId);

      // Use the previewed or draft deterministic SSOT ID
      const ssotId = issueModal.draftId || previewIssueSsotId;

      // Merge signedDocument into attachments array
      const finalAttachments = [...issueAttachments];
      if (signedDocument && !finalAttachments.some((a) => a.url === signedDocument.url || a.dataUrl === signedDocument.dataUrl)) {
        finalAttachments.unshift(signedDocument);
      }

      const cleanIssueDenoms = Object.fromEntries(
        Object.entries(issueDenoms).map(([k, v]) => [k, Number(v) || 0])
      );

      await postCashVoucher({
        safeId: issueSourceId,
        type: issueModal.type,
        amount: numIssueAmount,
        currency: 'EGP',
        denominations: isIssueBank ? {} : cleanIssueDenoms,
        mainAccount: '1020401',
        mainAccountAr: issueModal.type === 'custody_issue' ? 'عهد العاملين' : 'سلف العاملين',
        subAccountId: issueWorkerId,
        subAccountName: workerName,
        description: issueNotes.trim(),
        bankReleaseMethod: isIssueBank ? bankReleaseMethod : undefined,
        chequeNumber: isIssueBank && bankReleaseMethod === 'cheque' ? issueChequeNumber.trim() : '',
        chequeDueDate: isIssueBank && bankReleaseMethod === 'cheque' ? issueChequeDueDate : '',
        bankRefNumber: isIssueBank ? issueBankRefNumber.trim() : '',
        accountingMonth: issueAccountingMonth,
        attachments: finalAttachments,
        currentUser,
        customVoucherId: ssotId,
        ssotId
      });

      // If draft existed, clean it up from drafts collection
      if (issueModal.draftId) {
        await deleteCustodyAdvanceDraft(issueModal.draftId).catch(() => {});
      }

      setIssueModal({ isOpen: false, type: 'custody_issue', draftId: null, isDraftMode: false });
      setIssueAmount('');
      setIssueNotes('');
      setIssueAttachments([]);
      setSignedDocument(null);
      setHasPrinted(false);
      setActionAlert({
        type: 'success',
        text: isAr
          ? 'تم اعتماد وصرف السند وتوثيق الإقرار في السجلات'
          : 'Voucher issued with verified signature'
      });
    } catch (err) {
      setIssueError(err.message || (isAr ? 'فشلت عملية الصرف' : 'Disbursement failed'));
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  // 2. Submit Unified Custody Settlement (Expense Receipts + Surplus Cash Return + Overspent Reimbursement)
  const handleSubmitCustodySettle = async (e) => {
    e.preventDefault();
    if (!custodySettleModal.workerId) {
      setCustodySettleError(isAr ? 'يرجى تحديد صاحب العهدة' : 'Please select custody beneficiary');
      return;
    }

    const validExpenseItems = custodyExpenseItems
      .filter((i) => (Number(i.amount) || 0) > 0)
      .map((i) => {
        const code = String(i.accountCode || '').trim() || SUSPENSE_GL_CODE;
        const coaOpt = custodyExpenseCoaOptions.find((o) => o.value === code);
        return {
          id: i.id,
          title: i.title || '',
          description: i.title || custodySettleNotes || '',
          invoiceNumber: i.invoiceNumber || '',
          amount: Number(i.amount) || 0,
          accountCode: code,
          accountNameAr: i.accountNameAr || coaOpt?.nameAr || (code === SUSPENSE_GL_CODE ? 'حساب معلق — بانتظار التوجيه المحاسبي' : code),
        };
      });
    const expTotal = Math.round(validExpenseItems.reduce((s, it) => s + it.amount, 0) * 100) / 100;
    const cashRetAmt = surplusCashDue > 0 ? Math.min(numCustodyCashAmount, surplusCashDue) : 0;

    if (expTotal <= 0 && cashRetAmt <= 0) {
      setCustodySettleError(isAr ? 'يرجى إدخال بند مصروف واحد على الأقل أو مبلغ نقدي مردود أكبر من الصفر.' : 'Enter at least one expense item or a cash return amount greater than zero.');
      return;
    }
    if (custodySettleNotes.trim().length < 3) {
      setCustodySettleError(isAr ? 'يرجى إدخال بيان وتفاصيل التسوية العامة (3 أحرف على الأقل).' : 'Please enter a clear General Settlement Statement (at least 3 characters).');
      return;
    }
    if (surplusCashDue > 0.005 && numCustodyCashAmount > surplusCashDue + 0.005) {
      setCustodySettleError(isAr ? `النقدية المردودة (${numCustodyCashAmount.toLocaleString()} ج.م) تتجاوز الفائض المتاح (${surplusCashDue.toLocaleString()} ج.م).` : `Returned cash (${numCustodyCashAmount.toLocaleString()} EGP) exceeds surplus due (${surplusCashDue.toLocaleString()} EGP).`);
      return;
    }
    if (cashRetAmt > 0 && !isCustodyDestBank && !isCustodyBanknoteBalanced) {
      setCustodySettleError(isAr ? 'تفقيط الفئات الورقية للنقدية المردودة غير متطابق مع المبلغ.' : 'Returned cash banknote breakdown does not match amount.');
      return;
    }
    if (overSpentAmount > 0.005 && reimbMode === 'pay_now') {
      if (isReimbBank && reimbBankMethod === 'cheque' && !reimbChequeNumber.trim()) {
        setCustodySettleError(isAr ? 'يرجى إدخال رقم الشيك عند تعويض الموظف بشيك بنكي.' : 'Cheque number is required for cheque reimbursement.');
        return;
      }
      if (!isReimbBank) {
        if (reimbSafeBal + 0.005 < overSpentAmount) {
          setCustodySettleError(isAr ? `رصيد الخزينة (${reimbSafeBal.toLocaleString()} ج.م) لا يكفي لتعويض فارق المصروفات (${overSpentAmount.toLocaleString()} ج.م).` : `Safe balance (${reimbSafeBal.toLocaleString()} EGP) is insufficient to reimburse ${overSpentAmount.toLocaleString()} EGP.`);
          return;
        }
        if (!isReimbBanknoteBalanced) {
          setCustodySettleError(isAr ? 'تفقيط الفئات الورقية لتعويض الموظف غير متطابق.' : 'Reimbursement banknote breakdown does not match overage amount.');
          return;
        }
      }
    }

    const worker = workersList.find((w) => w.id === custodySettleModal.workerId);
    const workerName = isAr
      ? (worker?.nameAr || worker?.name || selectedCustodyWorkerRecord?.workerName || custodySettleModal.workerId)
      : (worker?.name || worker?.nameAr || selectedCustodyWorkerRecord?.workerName || custodySettleModal.workerId);

    const targetCustodyId = custodySettleModal.targetCustodyId;
    const targetCustody = allActiveCustodies.find((c) => c.id === targetCustodyId);
    const baseSeq = (targetCustody?.settlements?.length || 0) + 1;

    setIsSubmittingCustodySettle(true);
    setCustodySettleError('');

    try {
      // 1. Submit Expense Receipts Liquidation (with overspent reimbursement if expTotal > outstanding)
      if (expTotal > 0) {
        const expSsotId = targetCustodyId
          ? generateCustodySettlementId(targetCustodyId, baseSeq)
          : `STL-CST-${Date.now().toString().slice(-6)}`;
        const cleanReimbDenoms = Object.fromEntries(
          Object.entries(reimbDenoms).map(([k, v]) => [k, Number(v) || 0])
        );
        await updateCustodyLedgerAfterVoucher({
          workerId: custodySettleModal.workerId,
          workerName,
          voucherId: expSsotId,
          ssotId: expSsotId,
          targetCustodyId,
          type: 'settlement_expense',
          amount: expTotal,
          description: custodySettleNotes.trim(),
          accountingMonth: settleAccountingMonth,
          items: validExpenseItems,
          attachments: custodySettleAttachments,
          reimbursementMode: overSpentAmount > 0.005 ? reimbMode : 'none',
          reimbursementSourceId: overSpentAmount > 0.005 && reimbMode === 'pay_now' ? reimbSourceId : '',
          reimbursementIsBank: isReimbBank,
          reimbursementDenominations: overSpentAmount > 0.005 && reimbMode === 'pay_now' && !isReimbBank ? cleanReimbDenoms : {},
          reimbursementBankReleaseMethod: isReimbBank ? reimbBankMethod : 'cash_withdrawal',
          reimbursementChequeNumber: isReimbBank && reimbBankMethod === 'cheque' ? reimbChequeNumber.trim() : '',
          reimbursementChequeDueDate: isReimbBank && reimbBankMethod === 'cheque' ? reimbChequeDueDate : '',
          currentUser
        });
      }

      // 2. Submit Surplus Cash Return (if surplus cash returned alongside or alone)
      if (cashRetAmt > 0) {
        const cashSeq = expTotal > 0 ? baseSeq + 1 : baseSeq;
        const cashSsotId = targetCustodyId
          ? generateCustodySettlementId(targetCustodyId, cashSeq)
          : `STL-CSH-${Date.now().toString().slice(-6)}`;
        const cleanCustodySettleDenoms = Object.fromEntries(
          Object.entries(custodySettleDenoms).map(([k, v]) => [k, Number(v) || 0])
        );
        await postCashVoucher({
          safeId: custodySettleDestId,
          isBankAccount: isCustodyDestBank,
          type: 'custody_settle',
          amount: cashRetAmt,
          currency: 'EGP',
          denominations: isCustodyDestBank ? {} : cleanCustodySettleDenoms,
          mainAccount: '1020401',
          mainAccountAr: 'عهد العاملين',
          subAccountId: custodySettleModal.workerId,
          subAccountName: workerName,
          description: custodySettleNotes.trim(),
          accountingMonth: settleAccountingMonth,
          attachments: expTotal > 0 ? [] : custodySettleAttachments,
          currentUser,
          customVoucherId: cashSsotId,
          ssotId: cashSsotId,
          targetCustodyId
        });
      }

      setCustodySettleModal({ isOpen: false, method: 'expense_bill', workerId: '', targetCustodyId: '' });
      setCustodySettleCashAmount('0');
      setCustodySettleNotes('');
      setCustodySettleAttachments([]);
      setReimbMode('pay_later');
      setReimbChequeNumber('');
      setActionAlert({
        type: 'success',
        text: isAr
          ? 'تم اعتماد تسوية العهدة وتحديث السجل المحاسبي'
          : 'Custody settlement completed and posted'
      });
    } catch (err) {
      setCustodySettleError(err.message || (isAr ? 'فشلت تسوية العهدة' : 'Custody settlement failed'));
    } finally {
      setIsSubmittingCustodySettle(false);
    }
  };

  // 3. Submit Advance Settlement (Cash OR Single Month Deduction OR Installments)
  const handleSubmitAdvanceSettle = async (e) => {
    e.preventDefault();
    if (!advanceSettleModal.workerId) {
      setAdvanceSettleError(isAr ? 'يرجى اختيار العامل لسداد السلفة' : 'Please select worker to repay advance');
      return;
    }

    const worker = workersList.find((w) => w.id === advanceSettleModal.workerId);
    const workerName = isAr
      ? (worker?.nameAr || worker?.name || selectedAdvanceWorkerRecord?.workerName || advanceSettleModal.workerId)
      : (worker?.name || worker?.nameAr || selectedAdvanceWorkerRecord?.workerName || advanceSettleModal.workerId);

    const targetAdvanceId = advanceSettleModal.targetAdvanceId;
    const targetAdvance = allActiveAdvances.find((a) => a.id === targetAdvanceId);

    setIsSubmittingAdvanceSettle(true);
    setAdvanceSettleError('');

    try {
      if (advanceSettleModal.settleType === 'cash') {
        // Mode 1: Cash / Bank Repayment
        if (numAdvanceCashAmount <= 0) {
          setAdvanceSettleError(isAr ? 'يرجى إدخال مبلغ صحيح أكبر من الصفر' : 'Please enter valid amount');
          setIsSubmittingAdvanceSettle(false);
          return;
        }
        if (numAdvanceCashAmount > advanceOutstandingBalance) {
          setAdvanceSettleError(
            isAr
              ? `المبلغ المدخل (${numAdvanceCashAmount.toLocaleString()} ج.م) يتجاوز رصيد السلفة (${advanceOutstandingBalance.toLocaleString()} ج.م)`
              : `Amount exceeds current advance balance`
          );
          setIsSubmittingAdvanceSettle(false);
          return;
        }
        if (!isAdvanceDestBank && !isAdvanceBanknoteBalanced) {
          setAdvanceSettleError(isAr ? 'تفقيط الفئات الورقية غير متطابق مع المبلغ المسدد' : 'Banknotes do not match');
          setIsSubmittingAdvanceSettle(false);
          return;
        }

        const seq = (targetAdvance?.settlements?.length || 0) + 1;
        const repaymentId = targetAdvanceId
          ? `REP-${targetAdvanceId}-${String(seq).padStart(2, '0')}`
          : `REP-ADV-${Date.now().toString().slice(-6)}`;

        const cleanAdvanceDenoms = Object.fromEntries(
          Object.entries(advanceDenoms).map(([k, v]) => [k, Number(v) || 0])
        );

        await postCashVoucher({
          safeId: advanceDestId,
          isBankAccount: isAdvanceDestBank,
          type: 'advance_settle',
          amount: numAdvanceCashAmount,
          currency: 'EGP',
          denominations: isAdvanceDestBank ? {} : cleanAdvanceDenoms,
          mainAccount: '1020401',
          mainAccountAr: 'سلف العاملين',
          subAccountId: advanceSettleModal.workerId,
          subAccountName: workerName,
          description: advanceSettleNotes || (isAr ? `سداد سلفة نقدية (${targetAdvanceId || ''})` : `Salary advance repayment (${targetAdvanceId || ''})`),
          attachments: advanceSettleAttachments,
          currentUser,
          customVoucherId: repaymentId,
          ssotId: repaymentId,
          targetAdvanceId
        });
      } else if (advanceSettleModal.settleType === 'payroll_deduction') {
        // Mode 2: Deduction from salary of specific month
        const numDeductAmt = Number(advancePayrollAmount) || 0;
        if (numDeductAmt <= 0) {
          setAdvanceSettleError(isAr ? 'يرجى إدخال مبلغ الخصم من الراتب' : 'Please enter deduction amount');
          setIsSubmittingAdvanceSettle(false);
          return;
        }
        if (numDeductAmt > advanceOutstandingBalance) {
          setAdvanceSettleError(isAr ? 'مبلغ الخصم أكبر من رصيد السلفة المستحق' : 'Deduction exceeds advance balance');
          setIsSubmittingAdvanceSettle(false);
          return;
        }

        const deductionId = generateAdvanceDeductionId(targetAdvanceId, advancePayrollMonth);

        await updateCustodyLedgerAfterVoucher({
          workerId: advanceSettleModal.workerId,
          workerName,
          voucherId: deductionId,
          ssotId: deductionId,
          targetAdvanceId,
          type: 'salary_deduction_month',
          amount: numDeductAmt,
          payrollMonth: advancePayrollMonth,
          description: advanceSettleNotes || (isAr ? `خصم سلفة معتمدة من راتب شهر ${advancePayrollMonth}` : `Payroll deduction for month ${advancePayrollMonth}`),
          attachments: advanceSettleAttachments,
          currentUser
        });
      } else {
        // Mode 3: Multiple Months Installments Schedule
        if (totalAdvanceInstallmentsSum <= 0) {
          setAdvanceSettleError(isAr ? 'يرجى إدخال مبالغ الأقساط الشهرية' : 'Please enter installment amounts');
          setIsSubmittingAdvanceSettle(false);
          return;
        }
        if (totalAdvanceInstallmentsSum > advanceOutstandingBalance) {
          setAdvanceSettleError(
            isAr
              ? `إجمالي الأقساط (${totalAdvanceInstallmentsSum.toLocaleString()} ج.م) يتجاوز رصيد السلفة المستحق (${advanceOutstandingBalance.toLocaleString()} ج.م)`
              : `Installments sum exceeds advance balance`
          );
          setIsSubmittingAdvanceSettle(false);
          return;
        }

        const validInstallments = advanceInstallmentRows
          .filter((r) => (Number(r.amount) || 0) > 0 && r.month)
          .map((r, idx) => ({
            id: `INST-${targetAdvanceId}-${Date.now().toString(36)}-${idx + 1}`,
            monthKey: String(r.month).slice(0, 7),
            plannedAmount: Number(r.amount) || 0,
          }));
        if (!targetAdvanceId) {
          setAdvanceSettleError(isAr ? 'يرجى اختيار السلفة المراد جدولتها' : 'Please select an advance to schedule');
          setIsSubmittingAdvanceSettle(false);
          return;
        }
        const fnSavePlan = httpsCallable(functions, 'financeSaveAdvanceInstallmentPlan');
        await fnSavePlan({
          advanceId: targetAdvanceId,
          installments: validInstallments,
          currentUser,
        });
      }

      setAdvanceSettleModal({ isOpen: false, settleType: 'cash', workerId: '', targetAdvanceId: '' });
      setAdvanceCashAmount('');
      setAdvancePayrollAmount('');
      setAdvanceSettleNotes('');
      setAdvanceSettleAttachments([]);
    } catch (err) {
      setAdvanceSettleError(err.message || (isAr ? 'فشلت عملية تسوية السلفة' : 'Advance settlement failed'));
    } finally {
      setIsSubmittingAdvanceSettle(false);
    }
  };

  const handleReverseIssuance = async (record) => {
    const ok = await showConfirm({
      title: isAr ? 'عكس إصدار عهدة / سلفة' : 'Reverse Issuance',
      message: isAr
        ? `سيتم إنشاء قيد عكسي وإعادة ${Number(record.originalAmount || 0).toLocaleString()} ج.م إلى المصدر (${resolveSourceDisplayName(record.sourceSafeId)}) وإلغاء الرصيد المعلق. متابعة؟`
        : `This will post a reversal JE, restore ${Number(record.originalAmount || 0).toLocaleString()} EGP to ${resolveSourceDisplayName(record.sourceSafeId)}, and mark the record reversed. Continue?`,
      confirmLabel: isAr ? 'تأكيد العكس' : 'Confirm Reverse',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyAction(true);
    try {
      const fn = httpsCallable(functions, 'financeReverseCustodyOrAdvance');
      await fn({ ssotId: record.id, reason: isAr ? 'عكس من سجل العهد والسلف' : 'Reversed from Custodies & Advances', currentUser });
      toast.success(isAr ? 'تم عكس الإصدار وإنشاء القيد العكسي بنجاح.' : 'Issuance reversed successfully.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر عكس الإصدار.' : 'Failed to reverse issuance.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleReverseSettlement = async (record, settlement) => {
    const ok = await showConfirm({
      title: isAr ? 'عكس التسوية' : 'Reverse Settlement',
      message: isAr
        ? `سيتم عكس التسوية (${Number(settlement.amount || 0).toLocaleString()} ج.م) وإعادة المبلغ للرصيد المفتوح للسجل ${record.id}. متابعة؟`
        : `Reverse settlement (${Number(settlement.amount || 0).toLocaleString()} EGP) and restore the open balance on ${record.id}?`,
      confirmLabel: isAr ? 'تأكيد العكس' : 'Confirm Reverse',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyAction(true);
    try {
      const fn = httpsCallable(functions, 'financeReverseCustodySettlement');
      await fn({
        ssotId: record.id,
        settlementId: settlement.settlementId,
        reason: isAr ? 'عكس تسوية من سجل العهد والسلف' : 'Settlement reversed from Custodies & Advances',
        currentUser,
      });
      toast.success(isAr ? 'تم عكس التسوية بنجاح.' : 'Settlement reversed successfully.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر عكس التسوية.' : 'Failed to reverse settlement.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRepairLegacyPlan = async (record) => {
    const ok = await showConfirm({
      title: isAr ? 'إصلاح خطة تقسيط قديمة مكررة' : 'Repair Legacy Duplicate Plan',
      message: isAr
        ? `سيتم حذف السجل المكرر (${record.id}) ونقل جدول الأقساط إلى السلفة الأصلية وإعادة فتح رصيدها المعلق.`
        : `This will remove duplicate record (${record.id}), move its installments onto the parent Advance, and restore the Advance's open balance.`,
      confirmLabel: isAr ? 'إصلاح الآن' : 'Repair Now',
    });
    if (!ok) return;
    setBusyAction(true);
    try {
      const fn = httpsCallable(functions, 'financeRepairLegacyInstallmentPlan');
      await fn({ planDocId: record.id, currentUser });
      toast.success(isAr ? 'تم إصلاح السجل وإعادة فتح رصيد السلفة الأصلية.' : 'Legacy plan repaired and parent advance restored.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الإصلاح.' : 'Repair failed.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleFileUpload = async (e, targetSetter) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const data = await fileToDataUrl(f);
      if (data) targetSetter((prev) => [...prev, data]);
    }
    if (e.target) e.target.value = '';
  };

  return (
    <div className={`space-y-6 ${isAr ? 'text-right' : 'text-left'}`}>
      {/* ========================================================================= */}
      {/* 1. TOP SUMMARY KPI CARDS                                                  */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between"
          title={isAr ? 'إجمالي العهد المعلقة (طرف العاملين) — مصروفات وتشغيل لم تسوى بعد' : 'Total outstanding custodies pending operational expense settlement'}
        >
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-1">
              {isAr ? 'إجمالي العهد' : 'Open Custodies'}
            </span>
            <div className="text-2xl font-black font-mono text-amber-700">
              {totalCustodies.toLocaleString()} <span className="text-sm font-bold text-slate-500">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[11px] text-slate-400 mt-1 block">
              {isAr ? 'معلقة للتسوية' : 'Pending settlement'}
            </span>
          </div>
          <div className="h-12 w-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
            <Wallet className="h-6 w-6" />
          </div>
        </div>

        <div
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between"
          title={isAr ? 'إجمالي السلف المعلقة (خصم من الراتب) — سلف مستحقة السداد أو الخصم' : 'Total outstanding advances pending payroll deduction or repayment'}
        >
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-1">
              {isAr ? 'إجمالي السلف' : 'Open Advances'}
            </span>
            <div className="text-2xl font-black font-mono text-purple-700">
              {totalAdvances.toLocaleString()} <span className="text-sm font-bold text-slate-500">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[11px] text-slate-400 mt-1 block">
              {isAr ? 'مستحقة السداد' : 'Pending repayment'}
            </span>
          </div>
          <div className="h-12 w-12 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600 shrink-0">
            <Users className="h-6 w-6" />
          </div>
        </div>

        <div
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between"
          title={isAr ? 'عدد أصحاب العهد والسلف من إجمالي العمالة والموظفين' : 'Staff with open custody or advance balances'}
        >
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-1">
              {isAr ? 'المستفيدون' : 'Beneficiaries'}
            </span>
            <div className="text-2xl font-black font-mono text-slate-800">
              {custodyRecords.filter((r) => r.currentCustodyBalance > 0 || r.currentAdvanceBalance > 0).length}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 block">
              {isAr ? 'أرصدة مفتوحة' : 'Open balances'}
            </span>
          </div>
          <div className="h-12 w-12 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
            <FileCheck className="h-6 w-6" />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. DEDICATED 2-TIER ACTION BUTTON STACKS & COLLAPSIBLE FILTERS            */}
      {/* ========================================================================= */}
      {(() => {
        const custodiesFilterCount = [
          searchQuery.trim() !== '',
          activeHubTab === 'all_records' && masterRegisterTypeFilter !== 'all',
          activeHubTab === 'all_records' && masterRegisterStatusFilter !== 'all',
        ].filter(Boolean).length;

        return (
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              {/* Streamlined Action Buttons: Issue Custody & Issue Advance only (Settle / Schedule / Reverse live on each row) */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleOpenIssue('custody_issue')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-sm active:scale-[0.98]"
                >
                  <PlusCircle className="h-4 w-4" />
                  <span>{isAr ? 'صرف عهدة' : '+ Issue Custody'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenIssue('salary_advance')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-sm active:scale-[0.98]"
                >
                  <PlusCircle className="h-4 w-4" />
                  <span>{isAr ? 'صرف سلفة' : '+ Issue Advance'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 ms-auto">
                {custodiesFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setMasterRegisterTypeFilter('all');
                      setMasterRegisterStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
                <FilterToggleButton
                  isOpen={isFiltersOpen}
                  onClick={() => setIsFiltersOpen((v) => !v)}
                  activeCount={custodiesFilterCount}
                  isAr={isAr}
                />
              </div>
            </div>

            {isFiltersOpen && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5 animate-in fade-in duration-150">
                <div className="relative w-full">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isAr ? 'بحث بالاسم أو كود الموظف...' : 'Search by worker name or employee ID...'}
                    className="w-full ps-9 pe-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* 3. SUB-TABS NAVIGATION & WORKFLOW REGISTRIES                              */}
      {/* ========================================================================= */}
      <div className="space-y-3">
        {/* Action Alert Banner */}
        {actionAlert && (
          <div className={`p-3.5 rounded-xl border flex items-center justify-between text-xs font-bold transition-all shadow-xs ${
            actionAlert.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}>
            <div className="flex items-center gap-2">
              {actionAlert.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              )}
              <span>{actionAlert.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionAlert(null)}
              className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Navigation Pills */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setActiveHubTab('all_records')}
            title={isAr ? 'السجل العام للعهد والسلف' : 'General Custodies & Advances Register'}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeHubTab === 'all_records'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <FileSpreadsheet className={`h-4 w-4 ${activeHubTab === 'all_records' ? 'text-amber-400' : 'text-slate-500'}`} />
            <span>{isAr ? 'السجل العام' : 'All Records'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeHubTab === 'all_records' ? 'bg-slate-800 text-amber-300 font-bold' : 'bg-slate-100 text-slate-700'
            }`}>
              {filteredAllRecords.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveHubTab('roster')}
            title={isAr ? 'أرصدة العاملين (الملخص)' : 'Staff Balances Roster'}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeHubTab === 'roster'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>{isAr ? 'أرصدة العاملين' : 'Staff Balances'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeHubTab === 'roster' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}>
              {filteredRecords.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveHubTab('custodies_registry')}
            title={isAr ? 'سجل العهد المفتوحة (SSOT)' : 'Open Custodies Registry (SSOT)'}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeHubTab === 'custodies_registry'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-white text-amber-900 hover:bg-amber-50 border border-amber-200'
            }`}
          >
            <Wallet className="h-4 w-4 text-amber-300" />
            <span>{isAr ? 'العهد المفتوحة' : 'Open Custodies'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeHubTab === 'custodies_registry' ? 'bg-amber-700 text-white' : 'bg-amber-100 text-amber-800'
            }`}>
              {filteredCustodies.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveHubTab('installments_schedule')}
            title={isAr ? 'جدول الأقساط والخصومات المجدولة' : 'Scheduled Deductions & Installments'}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeHubTab === 'installments_schedule'
                ? 'bg-purple-600 text-white shadow-sm'
                : 'bg-white text-purple-900 hover:bg-purple-50 border border-purple-200'
            }`}
          >
            <CalendarDays className="h-4 w-4 text-purple-300" />
            <span>{isAr ? 'جدول الأقساط' : 'Installments'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeHubTab === 'installments_schedule' ? 'bg-purple-700 text-white' : 'bg-purple-100 text-purple-800'
            }`}>
              {filteredDeductions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveHubTab('drafts')}
            title={isAr ? 'مسودات بانتظار التوقيع والاعتماد' : 'Drafts Pending Signature'}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeHubTab === 'drafts'
                ? 'bg-amber-700 text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-amber-50/60 border border-amber-200'
            }`}
          >
            <Clock className={`h-4 w-4 ${activeHubTab === 'drafts' ? 'text-amber-200' : 'text-amber-600'}`} />
            <span>{isAr ? 'المسودات' : 'Drafts'}</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black ${
              draftsList.length > 0
                ? activeHubTab === 'drafts'
                  ? 'bg-amber-900 text-amber-200'
                  : 'bg-amber-100 text-amber-900'
                : activeHubTab === 'drafts'
                ? 'bg-amber-800 text-white'
                : 'bg-slate-100 text-slate-500'
            }`}>
              {draftsList.length}
            </span>
          </button>
        </div>

        {/* ----------------------------------------------------------------------- */}
        {/* VIEW 0: GENERAL REGISTER (DEFAULT TAB: ALL RECORDS PAST & PRESENT)      */}
        {/* ----------------------------------------------------------------------- */}
        {activeHubTab === 'all_records' && (
          <div className="space-y-4">
            {/* Total Pending Overview Strip + Collapsible Type/Status Filters */}
            {isFiltersOpen && (
            <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs animate-in fade-in duration-150">
              <div className="flex flex-wrap items-center gap-2">
                {/* Type Filters */}
                <div className="flex items-center bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setMasterRegisterTypeFilter('all')}
                    title={isAr ? 'عرض كافة السجلات' : 'Show all record types'}
                    className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                      masterRegisterTypeFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? 'الكل' : 'All'} ({allHistoricalAndActiveRecords.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMasterRegisterTypeFilter('custody')}
                    title={isAr ? 'عهد تشغيل نقدية' : 'Operational custodies'}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                      masterRegisterTypeFilter === 'custody'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-amber-800'
                    }`}
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>{isAr ? 'عهد' : 'Custodies'}</span>
                    <span className="text-[10px] opacity-80">
                      ({allHistoricalAndActiveRecords.filter((r) => r.type === 'custody_issue').length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMasterRegisterTypeFilter('advance')}
                    title={isAr ? 'سلف شخصية على الراتب' : 'Staff salary advances'}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                      masterRegisterTypeFilter === 'advance'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-purple-800'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>{isAr ? 'سلف' : 'Advances'}</span>
                    <span className="text-[10px] opacity-80">
                      ({allHistoricalAndActiveRecords.filter((r) => r.type === 'salary_advance').length})
                    </span>
                  </button>
                </div>

                {/* Status Filter */}
                <div className="flex items-center bg-slate-100 p-1 rounded-xl">
                  {[
                    { id: 'all', labelAr: 'الكل', labelEn: 'All', tipAr: 'كافة الحالات', tipEn: 'All statuses' },
                    { id: 'active', labelAr: 'نشطة', labelEn: 'Open', tipAr: 'معلقة / نشطة', tipEn: 'Active open' },
                    { id: 'partially_settled', labelAr: 'جزئية', labelEn: 'Partial', tipAr: 'مسددة جزئياً', tipEn: 'Partially settled' },
                    { id: 'settled', labelAr: 'مسواة', labelEn: 'Settled', tipAr: 'مسواة بالكامل', tipEn: 'Fully settled' },
                    { id: 'reversed', labelAr: 'معكوسة', labelEn: 'Reversed', tipAr: 'سجلات معكوسة', tipEn: 'Reversed records' }
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setMasterRegisterStatusFilter(st.id)}
                      title={isAr ? st.tipAr : st.tipEn}
                      className={`px-2.5 py-1.5 rounded-lg font-bold transition cursor-pointer text-[11px] ${
                        masterRegisterStatusFilter === st.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? st.labelAr : st.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              {/* Total Pending Overview Badge */}
              <div
                className="flex items-center gap-2"
                title={isAr ? 'إجمالي الرصيد المعلق في العرض' : 'Total Outstanding in View'}
              >
                <span className="text-[11px] text-slate-500 font-bold">
                  {isAr ? 'المعلق:' : 'Outstanding:'}
                </span>
                <span className="font-mono font-black text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                  {filteredAllRecords
                    .reduce((sum, r) => sum + (Number(r.remainingAmount) || 0), 0)
                    .toLocaleString()}{' '}
                  {isAr ? 'ج.م' : 'EGP'}
                </span>
              </div>
            </div>
            )}

            {/* Master Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="py-3 px-2 w-8"></th>
                      <th className="py-3 px-4 min-w-[140px]">{isAr ? 'التاريخ' : 'Date'}</th>
                      <th className="py-3 px-3 text-center">{isAr ? 'النوع' : 'Type'}</th>
                      <th className="py-3 px-4 min-w-[160px]">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-3 px-3 text-end">{isAr ? 'الأصلي' : 'Original'}</th>
                      <th className="py-3 px-3 text-end">{isAr ? 'المسدد' : 'Settled'}</th>
                      <th className="py-3 px-3 text-end">{isAr ? 'المتبقي' : 'Remaining'}</th>
                      <th className="py-3 px-3 text-center">{isAr ? 'المصدر' : 'Source'}</th>
                      <th className="py-3 px-3 text-center">{isAr ? 'المرفقات' : 'Files'}</th>
                      <th className="py-3 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                      <th className="py-3 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAllRecords.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="p-4">
                          <HairlineEmptyState
                            compact
                            isAr={isAr}
                            title={isAr ? 'لا توجد سجلات عهد أو سلف مطابقة لمعايير البحث' : 'No matching custody or advance records found'}
                          />
                        </td>
                      </tr>
                    ) : (
                      filteredAllRecords.map((r) => {
                        const original = Number(r.originalAmount || 0);
                        const settled = Number(r.settledAmount || 0);
                        const remaining = Number(r.remainingAmount || 0);
                        const isReversed = r.status === 'reversed';
                        const isSettled = !isReversed && (remaining <= 0.005 || r.status === 'settled');
                        const isPartiallySettled = !isReversed && !isSettled && (settled > 0.005 || r.status === 'partially_settled');
                        const isCustody = r.type === 'custody_issue';
                        const isLegacyPlan = String(r.id || '').startsWith('PLAN-');
                        const attachmentsCount = (r.attachments?.length || 0) + (r.signedDocument ? 1 : 0);
                        const safeName = resolveSourceDisplayName(r.sourceSafeId);
                        const settlements = Array.isArray(r.settlements) ? r.settlements : [];
                        const installments = Array.isArray(r.installments) ? r.installments : [];
                        const paidInstCount = installments.filter((x) => x && x.status === 'deducted').length;
                        const isExpanded = expandedRowIds.has(r.id);

                        return (
                          <React.Fragment key={r.id}>
                          <tr
                            id={r.id}
                            data-row-id={r.id}
                            data-comment-doc={r.id}
                            data-highlight-id={r.id}
                            data-comment-tab="custodies_advances"
                            data-comment-module="finance"
                            onClick={() => toggleRowExpanded(r.id)}
                            className={`hover:bg-slate-50/80 transition group cursor-pointer ${isReversed ? 'opacity-60' : ''}`}
                          >
                            {/* Expand Chevron */}
                            <td className="py-3 px-2 text-center text-slate-400">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-slate-700 mx-auto" />
                              ) : (
                                <ChevronRight className={`h-4 w-4 mx-auto ${isAr ? 'rotate-180' : ''}`} />
                              )}
                            </td>

                            {/* Date (Prominent) & Record ID (Subtle below) */}
                            <td className="py-3 px-4">
                              <div className="font-extrabold text-slate-900 text-xs">
                                {r.issuedAt ? new Date(r.issuedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}
                              </div>
                              <CopyableCode
                                code={r.id}
                                className="mt-0.5"
                                title={isAr ? `نسخ الكود: ${r.id}` : `Copy ID: ${r.id}`}
                              />
                            </td>

                            {/* Type Badge */}
                            <td className="py-3 px-3 text-center">
                              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                                isCustody
                                  ? 'bg-amber-100 text-amber-900 border border-amber-200'
                                  : 'bg-purple-100 text-purple-900 border border-purple-200'
                              }`}>
                                {isCustody ? (
                                  <>
                                    <Wallet className="h-3 w-3 text-amber-700 shrink-0" />
                                    <span>{isAr ? 'عهدة' : 'Custody'}</span>
                                  </>
                                ) : (
                                  <>
                                    <Users className="h-3 w-3 text-purple-700 shrink-0" />
                                    <span>{isAr ? 'سلفة' : 'Advance'}</span>
                                  </>
                                )}
                              </span>
                            </td>

                            {/* Beneficiary: Worker Name & Role - STRICTLY NO ID */}
                            <td className="py-3 px-4">
                              <div className="font-extrabold text-slate-900 text-xs">
                                {r.workerName}
                              </div>
                              {r.workerRole && (
                                <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                                  {r.workerRole}
                                </div>
                              )}
                            </td>

                            {/* Original Amount */}
                            <td className="py-3 px-3 text-end font-mono font-bold text-slate-800 text-xs">
                              {original.toLocaleString()} <span className="text-[10px] text-slate-500 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
                            </td>

                            {/* Settled Amount */}
                            <td className="py-3 px-3 text-end font-mono font-bold text-emerald-700 text-xs">
                              {settled.toLocaleString()} <span className="text-[10px] text-slate-500 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
                            </td>

                            {/* Remaining Amount */}
                            <td className="py-3 px-3 text-end font-mono font-black text-xs">
                              {isSettled ? (
                                <span
                                  className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 text-[11px] font-bold"
                                  title={isAr ? 'مسوى بالكامل' : 'Fully Settled'}
                                >
                                  0.00
                                </span>
                              ) : (
                                <span className={isCustody ? 'text-amber-800 text-sm' : 'text-purple-800 text-sm'}>
                                  {remaining.toLocaleString()} <span className="text-[10px] text-slate-500 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
                                </span>
                              )}
                            </td>

                            {/* Safe / Source */}
                            <td className="py-3 px-3 text-center">
                              <span className="font-mono text-[11px] text-slate-600 bg-slate-50 px-2 py-1 rounded-md border border-slate-200 font-medium inline-block max-w-[120px] truncate" title={safeName}>
                                {safeName}
                              </span>
                            </td>

                            {/* Attachments */}
                            <td className="py-3 px-3 text-center">
                              {attachmentsCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const att = r.signedDocument || (r.attachments && r.attachments[0]);
                                    if (att) setSelectedAttachmentForView(att);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition cursor-pointer text-[11px] font-bold"
                                  title={isAr ? 'معاينة المستندات المرفقة' : 'View Attachments'}
                                >
                                  <Paperclip className="h-3 w-3" />
                                  <span>{attachmentsCount}</span>
                                </button>
                              ) : (
                                <span className="text-slate-300 text-xs">—</span>
                              )}
                            </td>

                            {/* Status */}
                            <td className="py-3 px-3 text-center">
                              <div className="inline-flex flex-col items-center gap-1">
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                    isReversed
                                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                      : isSettled
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                      : isPartiallySettled
                                      ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  {isReversed
                                    ? (isAr ? 'معكوس' : 'Reversed')
                                    : isSettled
                                    ? (isAr ? 'مسواة' : 'Settled')
                                    : isPartiallySettled
                                    ? (isAr ? 'جزئية' : 'Partial')
                                    : (isAr ? 'معلقة' : 'Open')}
                                </span>
                                {installments.length > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[9px] font-bold font-mono">
                                    {paidInstCount}/{installments.length} {isAr ? 'أقساط' : 'inst'}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Actions Grouped under 3 Vertical Dots */}
                            <td className="py-3 px-3 text-center relative" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-center gap-1">
                                {/* Quick Row Comment Button */}
                                <RowCommentButton
                                  docId={r.id}
                                  docNumber={r.id}
                                  tab="custodies_advances"
                                  module="finance"
                                  subTab="custodies"
                                />

                                <div className="relative inline-block text-start">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (activeMenuRecordId === r.id) {
                                        closeRecordMenu();
                                      } else {
                                        const rect = e.currentTarget.getBoundingClientRect();
                                        const menuW = 240;
                                        const estH = 260;
                                        const openUp = rect.bottom + estH > window.innerHeight - 16 && rect.top > estH;
                                        const rawLeft = isAr ? rect.left : rect.right - menuW;
                                        const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - menuW - 8));
                                        setActiveMenuAnchor({
                                          left: clampedLeft,
                                          ...(openUp
                                            ? { bottom: Math.max(8, window.innerHeight - rect.top + 4) }
                                            : { top: Math.max(8, rect.bottom + 4) }),
                                        });
                                        setActiveMenuRecordId(r.id);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
                                    title={isAr ? 'إجراءات السجل' : 'Record actions'}
                                  >
                                    <MoreVertical className="h-4 w-4" />
                                  </button>

                                  {activeMenuRecordId === r.id && activeMenuAnchor && createPortal(
                                    <>
                                      <div
                                        className="fixed inset-0 z-[105]"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          closeRecordMenu();
                                        }}
                                      />
                                      <div
                                        style={{
                                          position: 'fixed',
                                          width: 240,
                                          left: activeMenuAnchor.left,
                                          ...(activeMenuAnchor.bottom !== undefined
                                            ? { bottom: activeMenuAnchor.bottom }
                                            : { top: activeMenuAnchor.top }),
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                        className="z-[110] bg-white rounded-xl shadow-2xl border border-slate-200 py-1 text-xs divide-y divide-slate-100 animate-in fade-in-50 zoom-in-95"
                                      >
                                        <div className="py-1">
                                          {/* 1. Print A4 acknowledgment slip */}
                                        <button
                                          type="button"
                                          title={isAr ? 'طباعة إقرار الاستلام والتعهد (A4)' : 'Print A4 acknowledgment form'}
                                          onClick={() => {
                                            closeRecordMenu();
                                            handlePrintRecord(r);
                                          }}
                                          className="w-full text-start px-3 py-2 text-slate-700 hover:bg-slate-100 flex items-center gap-2 font-bold cursor-pointer"
                                        >
                                          <Printer className="h-3.5 w-3.5 text-slate-500" />
                                          <span>{isAr ? 'طباعة الإقرار' : 'Print Form'}</span>
                                        </button>

                                        {/* 2. Settle custody */}
                                        {isCustody && !isSettled && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              closeRecordMenu();
                                              handleOpenSettleCustody(r.workerId, 'expense_bill', r.id);
                                            }}
                                            className="w-full text-start px-3 py-2 text-amber-700 hover:bg-amber-50 flex items-center gap-2 font-bold cursor-pointer"
                                          >
                                            <Wallet className="h-3.5 w-3.5 text-amber-600" />
                                            <span>{isAr ? 'تسوية العهدة' : 'Settle Custody'}</span>
                                          </button>
                                        )}

                                        {/* 3. Repay advance */}
                                        {!isCustody && !isSettled && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              closeRecordMenu();
                                              handleOpenSettleAdvance(r.workerId, 'cash', r.id);
                                            }}
                                            className="w-full text-start px-3 py-2 text-purple-700 hover:bg-purple-50 flex items-center gap-2 font-bold cursor-pointer"
                                          >
                                            <Users className="h-3.5 w-3.5 text-purple-600" />
                                            <span>{isAr ? 'سداد / تقسيط' : 'Repay / Schedule'}</span>
                                          </button>
                                        )}

                                        {/* 4. Edit record details & attachments */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            closeRecordMenu();
                                            setEditModal({ isOpen: true, item: r });
                                          }}
                                          className="w-full text-start px-3 py-2 text-slate-700 hover:bg-slate-100 flex items-center gap-2 font-bold cursor-pointer"
                                        >
                                          <Edit className="h-3.5 w-3.5 text-slate-500" />
                                          <span>{isAr ? 'تعديل السجل' : 'Edit Record'}</span>
                                        </button>
                                      </div>

                                      <div className="py-1">
                                        {/* 5. View employee statement */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            closeRecordMenu();
                                            const workerRec = custodyRecords.find((w) => w.workerId === r.workerId);
                                            if (workerRec) setSelectedRecord(workerRec);
                                          }}
                                          className="w-full text-start px-3 py-2 text-slate-700 hover:bg-slate-100 flex items-center gap-2 font-bold cursor-pointer"
                                        >
                                          <Eye className="h-3.5 w-3.5 text-slate-500" />
                                          <span>{isAr ? 'كشف الحساب' : 'Statement'}</span>
                                        </button>

                                        {/* 6. Reverse Issuance (when 0 active settlements) */}
                                        {!isReversed && !isLegacyPlan && settlements.filter((s) => String(s?.status || 'active') !== 'reversed').length === 0 && (
                                          <button
                                            type="button"
                                            disabled={busyAction}
                                            onClick={() => {
                                              closeRecordMenu();
                                              handleReverseIssuance(r);
                                            }}
                                            className="w-full text-start px-3 py-2 text-rose-700 hover:bg-rose-50 flex items-center gap-2 font-bold cursor-pointer disabled:opacity-50"
                                          >
                                            <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                                            <span>{isAr ? 'عكس الإصدار' : 'Reverse Issuance'}</span>
                                          </button>
                                        )}

                                        {/* 7. General Admin Legacy Duplicate PLAN-ADV Repair */}
                                        {isLegacyPlan && isGeneralAdmin && (
                                          <button
                                            type="button"
                                            disabled={busyAction}
                                            onClick={() => {
                                              closeRecordMenu();
                                              handleRepairLegacyPlan(r);
                                            }}
                                            className="w-full text-start px-3 py-2 text-amber-800 hover:bg-amber-50 flex items-center gap-2 font-bold cursor-pointer disabled:opacity-50"
                                          >
                                            <Wrench className="h-3.5 w-3.5 text-amber-700" />
                                            <span>{isAr ? 'إصلاح السجل المكرر' : 'Repair Legacy Plan'}</span>
                                          </button>
                                        )}

                                        {/* 8. Copy SSOT ID */}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            closeRecordMenu();
                                            handleCopyId(e, r.id);
                                          }}
                                          className="w-full text-start px-3 py-2 text-slate-600 hover:bg-slate-100 flex items-center gap-2 cursor-pointer font-mono"
                                        >
                                          <Copy className="h-3.5 w-3.5 text-slate-400" />
                                          <span>{isAr ? 'نسخ الكود' : 'Copy ID'}</span>
                                        </button>
                                      </div>
                                    </div>
                                    </>,
                                    document.body
                                  )}
                              </div>
                              </div>
                            </td>
                          </tr>

                          {/* Expandable Nested Sub-Records Row: Settlements & Installment Schedule */}
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={11} className="px-6 py-4 space-y-3 border-t border-slate-200/70">
                                {/* Quick inline actions bar */}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="text-[11px] font-bold text-slate-600">
                                    {isAr ? 'التفاصيل الفرعية والتسويات المرتبطة' : 'Linked Sub-Records & Settlements'}
                                    {r.notes && <span className="ms-2 font-normal text-slate-500">— {r.notes}</span>}
                                  </div>
                                  {!isReversed && !isSettled && !isLegacyPlan && (
                                    <div className="flex items-center gap-2">
                                      {isCustody ? (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenSettleCustody(r.workerId, 'expense_bill', r.id)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer"
                                        >
                                          <FileCheck className="h-3 w-3" />
                                          <span>{isAr ? 'تسوية العهدة' : 'Settle Custody'}</span>
                                        </button>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleOpenSettleAdvance(r.workerId, 'cash', r.id)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold cursor-pointer"
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            <span>{isAr ? 'سداد / تقسيط' : 'Repay / Schedule'}</span>
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Settlements Sub-Table */}
                                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                                  <div className="px-3 py-1.5 bg-slate-100/80 border-b border-slate-200 text-[11px] font-black text-slate-700">
                                    {isAr ? `التسويات المسجلة (${settlements.length})` : `Settlements (${settlements.length})`}
                                  </div>
                                  {settlements.length === 0 ? (
                                    <div className="px-3 py-3 text-[11px] text-slate-400 text-center">
                                      {isAr ? 'لا توجد تسويات مسجلة بعد.' : 'No settlements recorded yet.'}
                                    </div>
                                  ) : (
                                    <table className="w-full text-[11px]">
                                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-100 font-bold">
                                        <tr>
                                          <th className="py-1.5 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                                          <th className="py-1.5 px-3 text-start">{isAr ? 'النوع' : 'Type'}</th>
                                          <th className="py-1.5 px-3 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                                          <th className="py-1.5 px-3 text-start">{isAr ? 'ملاحظات / مرجع' : 'Notes / Ref'}</th>
                                          <th className="py-1.5 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                                          <th className="py-1.5 px-3 text-end">{isAr ? 'إجراء' : 'Action'}</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {settlements.map((s) => {
                                          const sRev = String(s.status || 'active') === 'reversed';
                                          const isPayrollDed = s.type === 'payroll_deduction' || Boolean(s.payrollRunId);
                                          return (
                                            <tr key={s.settlementId} className={sRev ? 'opacity-50 line-through' : ''}>
                                              <td className="py-1.5 px-3 font-mono text-slate-700">
                                                {s.date ? String(s.date).slice(0, 10) : '—'}
                                              </td>
                                              <td className="py-1.5 px-3 font-bold text-slate-800">
                                                {isPayrollDed
                                                  ? (isAr ? `استقطاع راتب (${s.payrollMonth || s.payrollRunId || ''})` : `Payroll Deduction (${s.payrollMonth || s.payrollRunId || ''})`)
                                                  : s.type === 'settlement_expense'
                                                  ? (isAr ? 'تسوية مصروفات' : 'Expense Liquidation')
                                                  : (isAr ? 'رد نقدي' : 'Cash Return')}
                                              </td>
                                              <td className="py-1.5 px-3 text-end font-mono font-bold text-emerald-700">
                                                {Number(s.amount || 0).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                              </td>
                                              <td className="py-1.5 px-3 text-slate-600">
                                                {s.notes || s.settlementId}
                                              </td>
                                              <td className="py-1.5 px-3 text-center">
                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${sRev ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                                  {sRev ? (isAr ? 'معكوسة' : 'Reversed') : (isAr ? 'نشطة' : 'Active')}
                                                </span>
                                              </td>
                                              <td className="py-1.5 px-3 text-end">
                                                {!sRev && !isPayrollDed && (
                                                  <button
                                                    type="button"
                                                    disabled={busyAction}
                                                    onClick={() => handleReverseSettlement(r, s)}
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                                                  >
                                                    <RotateCcw className="h-2.5 w-2.5" />
                                                    <span>{isAr ? 'عكس' : 'Reverse'}</span>
                                                  </button>
                                                )}
                                                {!sRev && isPayrollDed && (
                                                  <span className="text-[10px] text-slate-400">
                                                    {isAr ? 'عكس من الرواتب' : 'Via HR Payroll'}
                                                  </span>
                                                )}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  )}
                                </div>

                                {/* Installment Schedule Sub-Table (for Advances with installments) */}
                                {!isCustody && installments.length > 0 && (
                                  <div className="bg-white rounded-xl border border-purple-200 overflow-hidden">
                                    <div className="px-3 py-1.5 bg-purple-50/80 border-b border-purple-200 flex items-center justify-between text-[11px] font-black text-purple-900">
                                      <span>{isAr ? `جدول الأقساط الشهرية (${paidInstCount}/${installments.length})` : `Installment Schedule (${paidInstCount}/${installments.length})`}</span>
                                      {!isReversed && !isSettled && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenSettleAdvance(r.workerId, 'installments', r.id)}
                                          className="text-[10px] font-bold text-purple-700 hover:underline cursor-pointer"
                                        >
                                          {isAr ? 'تعديل الجدول' : 'Edit Schedule'}
                                        </button>
                                      )}
                                    </div>
                                    <div className="p-2.5 flex flex-wrap gap-2">
                                      {installments.map((ins, iIdx) => {
                                        const isDed = ins.status === 'deducted';
                                        return (
                                          <div
                                            key={ins.id || iIdx}
                                            className={`px-3 py-1.5 rounded-xl border text-[11px] flex items-center gap-2 ${
                                              isDed
                                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                                : 'bg-purple-50/60 border-purple-200 text-purple-900'
                                            }`}
                                          >
                                            <span className="font-mono font-bold">{ins.monthKey || ins.month}</span>
                                            <span className="font-mono font-black">
                                              {Number(ins.plannedAmount ?? ins.amount ?? 0).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                            </span>
                                            <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold ${isDed ? 'bg-emerald-200/80 text-emerald-900' : 'bg-white border border-purple-200 text-purple-700'}`}>
                                              {isDed ? (isAr ? 'تم الخصم' : 'Deducted') : (isAr ? 'مجدول' : 'Scheduled')}
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------------- */}
        {/* VIEW 1: STAFF BALANCES ROSTER                                           */}
        {/* ----------------------------------------------------------------------- */}
        {activeHubTab === 'roster' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-4">{isAr ? 'المستفيد' : 'Beneficiary'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'الوظيفة' : 'Role'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'رصيد العهد' : 'Custodies'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'رصيد السلف' : 'Advances'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'آخر حركة' : 'Last Activity'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-4">
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد عهد أو سلف مسجلة حالياً' : 'No custodies or advances currently recorded'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((r) => {
                    const hasCustody = (Number(r.currentCustodyBalance) || 0) > 0;
                    const hasAdvance = (Number(r.currentAdvanceBalance) || 0) > 0;
                    return (
                      <tr key={r.workerId} className="hover:bg-slate-50/80 transition">
                        <td className="py-3 px-4 font-extrabold text-slate-900">
                          {r.workerName || r.workerId}
                        </td>
                        <td className="py-3 px-4 text-center text-slate-600 font-medium text-xs">
                          {resolveWorkerSubline(workersList.find((w) => w.id === r.workerId)) || (isAr ? 'موظف' : 'Staff')}
                        </td>
                        <td className="py-3 px-4 text-center font-mono font-black text-amber-700">
                          {hasCustody ? `${Number(r.currentCustodyBalance).toLocaleString()} ${isAr ? 'ج.م' : 'EGP'}` : '—'}
                        </td>
                        <td className="py-3 px-4 text-center font-mono font-black text-purple-700">
                          {hasAdvance ? `${Number(r.currentAdvanceBalance).toLocaleString()} ${isAr ? 'ج.م' : 'EGP'}` : '—'}
                        </td>
                        <td className="py-3 px-4 text-center text-[11px] text-slate-400">
                          {r.history?.[0]?.date ? new Date(r.history[0].date).toLocaleDateString(isAr ? 'ar-EG' : 'en-US') : '—'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <RowActionMenu
                              isAr={isAr}
                              items={[
                                {
                                  key: 'settle_bills',
                                  label: isAr ? 'تسوية فواتير' : 'Settle Bills',
                                  icon: Wallet,
                                  tone: 'warning',
                                  hidden: !hasCustody,
                                  onClick: () => handleOpenSettleCustody(r.workerId, 'expense_bill'),
                                },
                                {
                                  key: 'return_cash',
                                  label: isAr ? 'رد نقدية' : 'Return Cash',
                                  icon: Wallet,
                                  tone: 'warning',
                                  hidden: !hasCustody,
                                  onClick: () => handleOpenSettleCustody(r.workerId, 'cash_return'),
                                },
                                {
                                  key: 'repay_advance',
                                  label: isAr ? 'سداد سلفة' : 'Repay Advance',
                                  icon: Wallet,
                                  tone: 'purple',
                                  hidden: !hasAdvance,
                                  onClick: () => handleOpenSettleAdvance(r.workerId, 'cash'),
                                },
                                {
                                  key: 'statement',
                                  label: isAr ? 'كشف الحساب' : 'Statement',
                                  icon: Eye,
                                  dividerBefore: hasCustody || hasAdvance,
                                  onClick: () => setSelectedRecord(r),
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ----------------------------------------------------------------------- */}
        {/* VIEW 2: OPEN CUSTODIES REGISTRY (SSOT TRACKING)                         */}
        {/* ----------------------------------------------------------------------- */}
        {activeHubTab === 'custodies_registry' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
              <thead className="bg-amber-50/70 text-amber-950 border-b border-amber-200 font-bold">
                <tr>
                  <th className="py-3 px-4" title={isAr ? 'تاريخ الصرف وكود العهدة الموحد (SSOT ID)' : 'Issue date and Custody SSOT ID'}>{isAr ? 'التاريخ والكود' : 'Date & ID'}</th>
                  <th className="py-3 px-4">{isAr ? 'المستفيد' : 'Beneficiary'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'المصدر' : 'Source'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'الأصلي' : 'Original'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'المسدد' : 'Settled'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'المتبقي' : 'Remaining'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustodies.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-4">
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد عهد مفتوحة مطابقة للبحث' : 'No matching open custodies found'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredCustodies.map((c) => {
                    const original = Number(c.originalAmount) || 0;
                    const settled = Number(c.settledAmount) || 0;
                    const remaining = Number(c.remainingAmount) || 0;
                    const isSettled = remaining <= 0.01;

                    return (
                      <tr key={c.id} id={c.id} data-row-id={c.id} data-id={c.id} className="hover:bg-amber-50/40 transition">
                        <td className="py-3 px-4">
                          <div className="font-extrabold text-slate-900 text-xs">
                            {c.issuedAt ? new Date(c.issuedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}
                          </div>
                          <CopyableCode
                            code={c.id}
                            className="mt-0.5"
                            title={isAr ? `نسخ كود العهدة: ${c.id}` : `Copy SSOT ID: ${c.id}`}
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-extrabold text-slate-900">{c.workerName || c.workerId}</div>
                          {resolveWorkerSubline(workersList.find((w) => w.id === c.workerId)) && (
                            <div className="text-[10px] text-slate-500 font-medium">{resolveWorkerSubline(workersList.find((w) => w.id === c.workerId))}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="text-[11px] text-slate-700 bg-slate-50 px-2 py-1 rounded-md border border-slate-200 font-semibold inline-block max-w-[160px] truncate" title={resolveSourceDisplayName(c.sourceSafeId)}>
                            {resolveSourceDisplayName(c.sourceSafeId)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-end font-mono font-bold text-slate-700">
                          {original.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                        </td>
                        <td className="py-3 px-4 text-end font-mono font-bold text-emerald-700">
                          {settled.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                        </td>
                        <td className="py-3 px-4 text-end font-mono font-black text-amber-700 text-sm">
                          {remaining.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isSettled
                                ? 'bg-emerald-100 text-emerald-800'
                                : settled > 0
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                            title={
                              isSettled
                                ? (isAr ? 'مسواة بالكامل' : 'Fully Settled')
                                : settled > 0
                                ? (isAr ? 'مسواة جزئياً' : 'Partially Settled')
                                : (isAr ? 'نشطة معلقة' : 'Active Open')
                            }
                          >
                            {isSettled
                              ? (isAr ? 'مسواة' : 'Settled')
                              : settled > 0
                              ? (isAr ? 'جزئية' : 'Partial')
                              : (isAr ? 'معلقة' : 'Open')}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <RowActionMenu
                              isAr={isAr}
                              items={[
                                {
                                  key: 'settle_bills',
                                  label: isAr ? 'تسوية فواتير' : 'Settle Bills',
                                  icon: Wallet,
                                  tone: 'warning',
                                  hidden: isSettled,
                                  onClick: () => handleOpenSettleCustody(c.workerId, 'expense_bill', c.id),
                                },
                                {
                                  key: 'return_cash',
                                  label: isAr ? 'رد نقدية' : 'Return Cash',
                                  icon: Wallet,
                                  tone: 'warning',
                                  hidden: isSettled,
                                  onClick: () => handleOpenSettleCustody(c.workerId, 'cash_return', c.id),
                                },
                                {
                                  key: 'edit',
                                  label: isAr ? 'تعديل العهدة' : 'Edit Custody',
                                  icon: Edit,
                                  tone: 'info',
                                  dividerBefore: !isSettled,
                                  onClick: () => setEditModal({ isOpen: true, item: c }),
                                },
                                {
                                  key: 'history',
                                  label: isAr ? 'كشف الحركات' : 'History',
                                  icon: Eye,
                                  onClick: () => {
                                    const rec = custodyRecords.find((r) => r.workerId === c.workerId);
                                    if (rec) setSelectedRecord(rec);
                                  },
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ----------------------------------------------------------------------- */}
        {/* VIEW 3: SCHEDULED DEDUCTIONS & INSTALLMENTS REGISTRY                     */}
        {/* ----------------------------------------------------------------------- */}
        {activeHubTab === 'installments_schedule' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
              <thead className="bg-purple-50/70 text-purple-950 border-b border-purple-200 font-bold">
                <tr>
                  <th className="py-3 px-4" title={isAr ? 'القسط وكود القسط الموحد (SSOT ID)' : 'Installment and SSOT ID'}>{isAr ? 'القسط والكود' : 'Inst & ID'}</th>
                  <th className="py-3 px-4">{isAr ? 'كود السلفة' : 'Advance ID'}</th>
                  <th className="py-3 px-4">{isAr ? 'المستفيد' : 'Beneficiary'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'الشهر' : 'Month'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'النوع' : 'Type'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDeductions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-4">
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد أقساط مجدولة' : 'No scheduled installments'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredDeductions.map((d) => (
                    <tr key={d.id} id={d.id} data-row-id={d.id} data-id={d.id} className="hover:bg-purple-50/40 transition">
                      <td className="py-3 px-4">
                        <div className="font-extrabold text-slate-900 text-xs">
                          {d.parentAdvanceId?.includes('DED') || !d.installmentNumber
                            ? (isAr ? 'خصم راتب' : 'Payroll Ded')
                            : (isAr ? `قسط #${d.installmentNumber}` : `Inst #${d.installmentNumber}`)}
                        </div>
                        <CopyableCode
                          code={d.id}
                          className="mt-0.5 text-purple-600/80 hover:text-purple-900"
                          iconClassName="text-purple-400"
                          title={isAr ? `نسخ كود القسط: ${d.id}` : `Copy Installment ID: ${d.id}`}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <CopyableCode code={d.parentAdvanceId} />
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-extrabold text-slate-900">{d.workerName || d.workerId}</div>
                        {resolveWorkerSubline(workersList.find((w) => w.id === d.workerId)) && (
                          <div className="text-[10px] text-slate-500 font-medium">{resolveWorkerSubline(workersList.find((w) => w.id === d.workerId))}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-slate-100 text-slate-800 border border-slate-200">
                          {d.month}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-end font-mono font-black text-purple-800 text-sm">
                        {Number(d.amount).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                      </td>
                      <td className="py-3 px-4 text-center text-[11px] text-slate-500 font-bold">
                        {d.parentAdvanceId?.includes('DED') || !d.installmentNumber
                          ? (isAr ? 'خصم راتب' : 'Payroll')
                          : (isAr ? `قسط #${d.installmentNumber}` : `Inst #${d.installmentNumber}`)}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.status === 'deducted'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {d.status === 'deducted'
                            ? (isAr ? 'تم الخصم' : 'Deducted')
                            : (isAr ? 'مجدول' : 'Scheduled')}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenSettleAdvance(d.workerId, 'cash', d.parentAdvanceId)}
                            className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-900 rounded-lg text-[11px] font-bold border border-purple-200 transition cursor-pointer"
                            title={isAr ? 'سداد نقدي مبكر' : 'Early Cash Repayment'}
                          >
                            {isAr ? 'سداد مبكر' : 'Repay Early'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const parentAdv = allActiveAdvances.find((a) => a.id === d.parentAdvanceId) || {
                                id: d.parentAdvanceId,
                                type: 'salary_advance',
                                workerId: d.workerId,
                                workerName: d.workerName,
                                originalAmount: d.amount,
                                remainingAmount: d.amount
                              };
                              setEditModal({ isOpen: true, item: parentAdv });
                            }}
                            className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded transition cursor-pointer"
                            title={isAr ? 'تعديل بيانات السلفة' : 'Edit Advance'}
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ----------------------------------------------------------------------- */}
        {/* VIEW 4: DRAFTS PENDING SIGNATURE & ISSUANCE                             */}
        {/* ----------------------------------------------------------------------- */}
        {activeHubTab === 'drafts' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-4 bg-amber-50/70 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
                  <Clock className="h-4 w-4" />
                </div>
                <div>
                  <h4
                    className="text-xs font-extrabold text-amber-950"
                    title={
                      isAr
                        ? 'العمليات المحفوظة كمسودة لا تؤثر على رصيد الخزينة حتى يتم طباعة الإقرار وتوقيعه حياً من المستفيد ورفعه ثم اعتماد الصرف.'
                        : 'Drafts do not impact vault balance until printed, signed, uploaded, and approved.'
                    }
                  >
                    {isAr ? 'مسودات التوقيع' : 'Pending Drafts'}
                  </h4>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenIssue('custody_issue')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>{isAr ? 'مسودة عهدة +' : '+ Custody Draft'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenIssue('salary_advance')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>{isAr ? 'مسودة سلفة +' : '+ Advance Draft'}</span>
                </button>
              </div>
            </div>

            <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-4" title={isAr ? 'تاريخ الإنشاء وكود المسودة (SSOT ID)' : 'Created date and Draft SSOT ID'}>{isAr ? 'التاريخ والكود' : 'Date & ID'}</th>
                  <th className="py-3 px-4">{isAr ? 'النوع' : 'Type'}</th>
                  <th className="py-3 px-4">{isAr ? 'المستفيد' : 'Beneficiary'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'المصدر' : 'Source'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-4 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDrafts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-4">
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد مسودات معلقة' : 'No pending drafts'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredDrafts.map((d) => {
                    const isCustody = d.type === 'custody_issue';
                    const hasDoc = Boolean(d.signedDocument);
                    const isPrinted = Boolean(d.hasPrinted);
                    const isReadyToIssue = isPrinted && hasDoc;

                    return (
                      <tr key={d.id} id={d.id} data-row-id={d.id} data-id={d.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-4">
                          <div className="font-extrabold text-slate-900 text-xs">
                            {d.createdAt ? new Date(d.createdAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}
                          </div>
                          <CopyableCode
                            code={d.id}
                            className="mt-0.5"
                            title={isAr ? `نسخ كود المسودة: ${d.id}` : `Copy Draft ID: ${d.id}`}
                          />
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isCustody ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-purple-100 text-purple-800 border border-purple-200'
                          }`}>
                            {isCustody ? (isAr ? 'عهدة' : 'Custody') : (isAr ? 'سلفة' : 'Advance')}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-extrabold text-slate-900">{d.workerName || d.workerId}</div>
                          {resolveWorkerSubline(workersList.find((w) => w.id === d.workerId)) && (
                            <div className="text-[10px] text-slate-500 font-medium">{resolveWorkerSubline(workersList.find((w) => w.id === d.workerId))}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="text-[11px] text-slate-700 bg-slate-50 px-2 py-1 rounded-md border border-slate-200 font-semibold inline-block max-w-[160px] truncate" title={resolveSourceDisplayName(d.sourceSafeId)}>
                            {resolveSourceDisplayName(d.sourceSafeId)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-end font-mono font-black text-slate-900 text-sm">
                          {Number(d.amount || 0).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex flex-col gap-1 items-center">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  isPrinted ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}
                                title={isPrinted ? (isAr ? 'طُبع الإقرار' : 'Printed') : (isAr ? 'لم يطبع الإقرار بعد' : 'Not printed yet')}
                              >
                                {isPrinted ? (isAr ? 'مطبوع' : 'Printed') : (isAr ? 'غير مطبوع' : 'Unprinted')}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  hasDoc ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}
                                title={hasDoc ? (isAr ? 'تم رفع الإقرار الموقع' : 'Signed document uploaded') : (isAr ? 'بانتظار رفع الإقرار الموقع' : 'Missing signed document')}
                              >
                                {hasDoc ? (isAr ? 'موقع' : 'Signed') : (isAr ? 'غير موقع' : 'Unsigned')}
                              </span>
                            </div>
                            {isReadyToIssue && (
                              <span className="text-[10px] font-bold text-emerald-700 flex items-center gap-0.5">
                                <ShieldCheck className="h-3 w-3" />
                                {isAr ? 'جاهزة للاعتماد' : 'Ready'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <RowActionMenu
                              isAr={isAr}
                              items={[
                                {
                                  key: 'resume',
                                  label: isAr ? 'استكمال / صرف' : 'Resume',
                                  icon: Edit,
                                  tone: 'success',
                                  onClick: () => handleResumeDraft(d),
                                },
                                {
                                  key: 'print',
                                  label: isAr ? 'طباعة الإقرار' : 'Print Form',
                                  icon: Printer,
                                  tone: 'warning',
                                  onClick: () => handleDirectPrintDraft(d),
                                },
                                {
                                  key: 'delete',
                                  label: isAr ? 'حذف المسودة' : 'Delete',
                                  icon: Trash2,
                                  tone: 'danger',
                                  dividerBefore: true,
                                  onClick: () => handleDeleteDraft(d.id),
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 4. ISSUE MODAL (CUSTODY OR ADVANCE)                                       */}
      {/* ========================================================================= */}
      {issueModal.isOpen && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            <div className={`px-6 py-4 text-white flex items-center justify-between shrink-0 ${
              issueModal.type === 'custody_issue' ? 'bg-gradient-to-r from-amber-600 to-amber-700' : 'bg-gradient-to-r from-purple-600 to-purple-700'
            }`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <Wallet className="h-5 w-5 text-white/90 shrink-0" />
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <h3
                    className="text-sm font-extrabold"
                    title={
                      isAr
                        ? 'تحديد الحساب المصدر (خزينة نقدية أو حساب بنكي)'
                        : 'Select source account (Physical safe or corporate bank)'
                    }
                  >
                    {issueModal.type === 'custody_issue'
                      ? (isAr ? 'صرف عهدة' : 'Issue Custody')
                      : (isAr ? 'صرف سلفة' : 'Issue Advance')}
                  </h3>
                  <CopyableCode
                    code={previewIssueSsotId}
                    className="text-white/95 hover:text-white bg-white/15 px-2 py-0.5 rounded-md border border-white/25"
                    iconClassName="text-white/80"
                    title={isAr ? `نسخ الكود الموحد: ${previewIssueSsotId}` : `Copy SSOT ID: ${previewIssueSsotId}`}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIssueModal({ isOpen: false, type: 'custody_issue' })}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitIssue} className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
              {issueError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{issueError}</span>
                </div>
              )}

              {/* SSOT Unique Identifier Preview Badge */}
              <div className="p-3 bg-slate-900 text-white rounded-xl flex items-center justify-between shadow-xs gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-7 w-7 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
                    <Hash className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <span
                      className="text-[10px] text-slate-400 uppercase tracking-wider block font-mono"
                      title={isAr ? 'المعرف الرقمي الموحد للسند (SSOT ID)' : 'Single Source of Truth (SSOT ID)'}
                    >
                      {isAr ? 'الكود الموحد' : 'SSOT ID'}
                    </span>
                    <CopyableCode
                      code={previewIssueSsotId}
                      className="text-xs font-black text-amber-300 hover:text-amber-200"
                      iconClassName="text-amber-400"
                      title={isAr ? 'نسخ المعرف الموحد' : 'Copy SSOT ID'}
                    />
                  </div>
                </div>
              </div>

              {/* Beneficiary Worker */}
              <div>
                <label
                  className="block font-bold text-slate-700 mb-1"
                  title={isAr ? 'الموظف / صاحب العهدة' : 'Beneficiary Worker / Staff Member'}
                >
                  {isAr ? 'المستفيد *' : 'Beneficiary *'}
                </label>
                <SearchableSelect
                  options={issueWorkerOptions}
                  value={issueWorkerId}
                  onChange={(val) => {
                    setIssueWorkerId(val);
                    setIssueError('');
                  }}
                  placeholder={isAr ? 'اختر المستفيد...' : 'Select staff...'}
                  isAr={isAr}
                  className="w-full font-bold"
                />
              </div>

              {/* Source Account Selector (Safes + Banks) */}
              <div>
                <label
                  className="block font-bold text-slate-700 mb-1"
                  title={isAr ? 'الحساب المصدر للصرف (خزينة نقدية أو بنك)' : 'Source Account (Physical Safe or Bank)'}
                >
                  {isAr ? 'الحساب المصدر *' : 'Source Account *'}
                </label>
                <select
                  value={issueSourceId}
                  onChange={(e) => {
                    setIssueSourceId(e.target.value);
                    setIssueError('');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white focus:ring-2 focus:ring-slate-900 focus:outline-none"
                >
                  <optgroup label={isAr ? 'الخزائن النقدية الفعلية (صرف فئات ورقية)' : 'Physical Cash Vaults'}>
                    {allSafes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {isAr ? s.nameAr : (s.nameEn || s.nameAr)} ({s.id}) — {isAr ? 'رصيد:' : 'Bal:'} {(s.balances?.EGP?.currentBalance || 0).toLocaleString()} ج.م
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={isAr ? 'الحسابات البنكية الجارية المعتمدة فقط' : 'Eligible Current Bank Accounts Only'}>
                    {selectableBankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {getAccountDisplayName(b, isAr)}{b.accountNumber ? ` — (${b.accountNumber})` : ''}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              {/* Bank Release Method Selector (Current Account Only: Direct Cash Withdrawal vs Cheque) */}
              {isIssueBank && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-2.5">
                  <div
                    className="text-[11px] font-black text-blue-900"
                    title={isAr ? 'طريقة الصرف من الحساب البنكي الجاري' : 'Bank Release Method for current account'}
                  >
                    {isAr ? 'طريقة الصرف *' : 'Release Method *'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setBankReleaseMethod('cash_withdrawal')}
                      title={isAr ? 'سحب نقدي مباشر (منفذ فوراً)' : 'Direct Cash Withdrawal (Done)'}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        bankReleaseMethod === 'cash_withdrawal'
                          ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      {isAr ? 'سحب نقدي' : 'Cash Withdrawal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankReleaseMethod('transfer_out')}
                      title={isAr ? 'تحويل بنكي (منفذ فوراً)' : 'Bank Transfer (Done)'}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        bankReleaseMethod === 'transfer_out'
                          ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                      }`}
                    >
                      {isAr ? 'تحويل بنكي' : 'Bank Transfer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankReleaseMethod('cheque')}
                      title={isAr ? 'شيك صادر (معلق حتى الصرف)' : 'Outgoing Cheque (Not Yet)'}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        bankReleaseMethod === 'cheque'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      {isAr ? 'شيك صادر' : 'Outgoing Cheque'}
                    </button>
                  </div>
                  {bankReleaseMethod === 'cheque' ? (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-1">
                          {isAr ? 'رقم الشيك *' : 'Cheque Number *'}
                        </label>
                        <input
                          type="text"
                          required
                          value={issueChequeNumber}
                          onChange={(e) => setIssueChequeNumber(e.target.value)}
                          placeholder="CHQ-000123"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-1">
                          {isAr ? 'تاريخ الاستحقاق' : 'Due Date'}
                        </label>
                        <input
                          type="date"
                          value={issueChequeDueDate}
                          onChange={(e) => setIssueChequeDueDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 mb-1">
                        {bankReleaseMethod === 'transfer_out'
                          ? (isAr ? 'مرجع التحويل البنكي / رقم العملية (اختياري)' : 'Bank Transfer Ref # (optional)')
                          : (isAr ? 'مرجع السحب / الإيصال البنكي (اختياري)' : 'Bank Withdrawal Ref (optional)')}
                      </label>
                      <input
                        type="text"
                        value={issueBankRefNumber}
                        onChange={(e) => setIssueBankRefNumber(e.target.value)}
                        placeholder={bankReleaseMethod === 'transfer_out'
                          ? (isAr ? 'رقم التحويل / InstaPay / Wire' : 'Wire / InstaPay / Transfer ref #')
                          : (isAr ? 'رقم إيصال السحب من البنك' : 'ATM / teller receipt #')}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                      />
                    </div>
                  )}
                  <p className="text-[10px] text-blue-800/80">
                    {bankReleaseMethod === 'cheque'
                      ? (isAr ? 'يُسجّل الشيك تلقائياً في سجل الحركات البنكية بحالة (معلق) مع قيد أوراق دفع.' : 'Logs automatically to Bank Transactions as Not Yet with Notes Payable transit JE.')
                      : bankReleaseMethod === 'transfer_out'
                      ? (isAr ? 'يُسجّل التحويل تلقائياً في سجل الحركات البنكية بحالة (منفذ) ويُخصم من رصيد البنك فوراً.' : 'Logs automatically to Bank Transactions as Done and deducts bank balance immediately.')
                      : (isAr ? 'يُسجّل السحب تلقائياً في سجل الحركات البنكية بحالة (منفذ) ويُخصم من رصيد البنك فوراً.' : 'Logs automatically to Bank Transactions as Done and deducts bank balance immediately.')}
                  </p>
                </div>
              )}

              {/* Amount & Balance Indicator */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'المبلغ المطلوب صرفه (ج.م) *:' : 'Disbursement Amount (EGP) *:'}
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={issueAmount}
                    onChange={(e) => {
                      setIssueAmount(e.target.value);
                      setIssueError('');
                    }}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-base font-black font-mono border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-600">
                    <span className="text-[10px] text-slate-400 block">{isAr ? 'قناة الصرف:' : 'Channel:'}</span>
                    <strong className="text-slate-800">
                      {isIssueBank
                        ? bankReleaseMethod === 'cheque'
                          ? (isAr ? 'شيك صادر (معلق)' : 'Outgoing Cheque (Not Yet)')
                          : bankReleaseMethod === 'transfer_out'
                          ? (isAr ? 'تحويل بنكي (منفذ)' : 'Bank Transfer (Done)')
                          : (isAr ? 'سحب نقدي مباشر (منفذ)' : 'Direct Cash Withdrawal (Done)')
                        : (isAr ? 'صرف نقدية بالخزينة' : 'Physical Vault Cash')}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Banknote Denominations (If physical safe) */}
              {!isIssueBank && (
                <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/50 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-slate-800 text-xs">
                      {isAr ? 'تفقيط الفئات الورقية المنصرفة:' : 'Banknote Denomination Breakdown:'}
                    </span>
                    <button
                      type="button"
                      onClick={handleAutoFillIssue}
                      disabled={numIssueAmount <= 0}
                      className="flex items-center gap-1 px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-md text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Wand2 className="h-3 w-3" />
                      <span>{isAr ? 'توزيع تلقائي للفئات' : 'Auto-Fill'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {EGP_DENOMINATIONS.map((denom) => {
                      const rawCount = issueDenoms[denom];
                      const numCount = Number(rawCount) || 0;
                      const isNegative = typeof rawCount === 'string' && rawCount.startsWith('-') ? true : numCount < 0;
                      const avail = issueSafeDenoms[denom] || 0;
                      const isShort = isNegative ? false : (!isIssueBank && numCount > avail);

                      return (
                        <div
                          key={denom}
                          className={`p-2 rounded-xl border text-center transition relative flex flex-col justify-between ${
                            isShort
                              ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-400'
                              : isNegative
                              ? 'bg-amber-50/80 border-amber-300 ring-1 ring-amber-400/50'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="font-extrabold text-slate-800">{denom} {isAr ? 'ج.م' : 'EGP'}</span>
                            <button
                              type="button"
                              onClick={() => handleToggleIssueSign(denom)}
                              title={isAr ? 'تبديل الإشارة (+ أو - فكة مرتدة)' : 'Toggle sign (+ or - change)'}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-black cursor-pointer transition ${
                                isNegative ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                              }`}
                            >
                              {isNegative ? '-' : '+'}
                            </button>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={rawCount === 0 ? '' : rawCount}
                            onChange={(e) => handleIssueDenomChange(denom, e.target.value)}
                            placeholder="0"
                            className={`w-full text-center font-mono font-black text-xs border rounded-lg py-1 my-1 focus:outline-none transition ${
                              isNegative
                                ? 'border-amber-300 bg-amber-50 text-amber-900 focus:ring-1 focus:ring-amber-500'
                                : 'border-slate-200 bg-white text-slate-900 focus:ring-1 focus:ring-slate-900'
                            }`}
                          />
                          <div className="flex items-center justify-between text-[10px] text-slate-400 mt-0.5 font-mono">
                            <span>{isNegative ? (isAr ? 'فكة مرتدة' : 'Change') : `${isAr ? 'متاح:' : 'Avail:'} ${avail}`}</span>
                            <span className={`font-bold ${isNegative ? 'text-amber-800' : 'text-slate-600'}`}>
                              {(numCount * denom).toLocaleString()}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className={`p-2 rounded-lg border text-center text-xs font-bold ${
                    isIssueBanknoteBalanced ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}>
                    {isIssueBanknoteBalanced
                      ? (isAr ? `متطابق (${countedIssueBanknotes.toLocaleString()} ج.م)` : `Matched (${countedIssueBanknotes.toLocaleString()} EGP)`)
                      : (isAr ? `فارق: ${Math.abs(numIssueAmount - countedIssueBanknotes).toLocaleString()} ج.م` : `Variance: ${Math.abs(numIssueAmount - countedIssueBanknotes).toLocaleString()} EGP`)}
                  </div>
                </div>
              )}

              {/* Notes (Mandatory Statement) */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'بيان وسبب الصرف (إلزامي للمحاسبة) *:' : 'Disbursement Statement & Purpose (Mandatory) *:'}
                </label>
                <input
                  type="text"
                  required
                  value={issueNotes}
                  onChange={(e) => setIssueNotes(e.target.value)}
                  placeholder={issueModal.type === 'custody_issue' ? (isAr ? 'مثال: عهدة صيانة خط 1 وشراء مستلزمات' : 'e.g. Line 1 maintenance supplies') : (isAr ? 'مثال: سلفة زواج أو علاج تخصم من راتب الشهر' : 'e.g. Personal advance deducted from salary')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
                />
              </div>

              {/* Collapsed Accounting & Period Routing */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowIssueGlRouting((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <span>
                    {isAr ? 'التوجيه المحاسبي والفترة (تلقائي: 1020401 — العهد والسلف)' : 'Accounting & Period Routing (Auto: 1020401)'}
                  </span>
                  <ChevronDown className={`w-4 h-4 transition ${showIssueGlRouting ? 'rotate-180' : ''}`} />
                </button>
                {showIssueGlRouting && (
                  <div className="p-3 border-t border-slate-200 bg-white space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">{isAr ? 'الحساب المحاسبي:' : 'GL Account:'}</span>
                      <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                        1020401 · {issueModal.type === 'custody_issue' ? (isAr ? 'العهد' : 'Custody') : (isAr ? 'السلف' : 'Advance')}
                      </span>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">
                        {isAr ? 'شهر الاستحقاق المحاسبي (اختياري):' : 'Accounting Month Override (optional):'}
                      </label>
                      <input
                        type="month"
                        value={issueAccountingMonth}
                        onChange={(e) => setIssueAccountingMonth(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Supporting Attachments */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'المستندات المؤيدة الإضافية (طلب صرف، فواتير أولية):' : 'Additional Supporting Documents (Request form, initial quote):'}
                </label>
                <SplitUploadQrButton
                  isAr={isAr}
                  multiple
                  accept="image/*,application/pdf"
                  label={isAr ? 'إرفاق صور أو ملفات PDF' : 'Attach Images or PDFs'}
                  sessionLabel={isAr ? 'مرفقات صرف العهدة' : 'Custody Issue Attachments'}
                  currentUser={currentUser}
                  onFilesSelect={(files) => handleFileUpload({ target: { files, value: '' } }, setIssueAttachments)}
                  className="w-full"
                />
                {issueAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {issueAttachments.map((a, i) => (
                      <div key={i} className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 rounded-lg text-[11px] text-slate-700 border border-slate-200">
                        <Paperclip className="h-3 w-3 text-slate-500 shrink-0" />
                        <span className="truncate max-w-[160px] font-medium">{a.name || `مستند ${i + 1}`}</span>
                        <button
                          type="button"
                          onClick={() => setIssueAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer transition"
                          title={isAr ? 'إزالة الملف' : 'Remove file'}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Beneficiary Signature & Acknowledgment Workflow (Mandatory for Voucher Issuance) */}
              <div className="border-2 border-amber-300/80 bg-amber-50/50 rounded-2xl p-4 space-y-3.5 mt-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="h-7 w-7 rounded-lg bg-amber-200/80 flex items-center justify-center text-amber-900 font-bold text-xs">
                      1
                    </div>
                    <div>
                      <h4
                        className="font-black text-slate-900 text-xs"
                        title={
                          isAr
                            ? 'يلزم طباعة الإقرار وتوقيعه حياً من المستفيد ثم إعادة رفعه قبل السماح بترحيل سند الصرف.'
                            : 'You must print the form, obtain physical signature, and re-upload before voucher issuance.'
                        }
                      >
                        {isAr ? 'إقرار المستفيد (إلزامي)' : 'Beneficiary Acknowledgment (Required)'}
                      </h4>
                    </div>
                  </div>

                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    hasPrinted && signedDocument
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : 'bg-amber-100 text-amber-900 border border-amber-300'
                  }`}>
                    {hasPrinted && signedDocument
                      ? (isAr ? 'مكتمل' : 'Ready')
                      : (isAr ? 'بانتظار التوقيع' : 'Pending')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Step 1: Print */}
                  <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2 flex flex-col justify-between">
                    <div>
                      <div
                        className="flex items-center justify-between mb-1"
                        title={
                          isAr
                            ? 'طباعة نموذج A4 رسمي يتضمن التفقيط والبيانات والتعهد القانوني.'
                            : 'Print standard A4 form with Tafqeet and legal pledge.'
                        }
                      >
                        <span className="font-extrabold text-slate-800 text-xs">
                          {isAr ? '1: طباعة الإقرار' : '1: Print Form'}
                        </span>
                        {hasPrinted && (
                          <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                            <Check className="h-3 w-3" />
                            {isAr ? 'مطبوع' : 'Printed'}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleOpenPrintAck}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>{hasPrinted ? (isAr ? 'إعادة الطباعة' : 'Re-print') : (isAr ? 'طباعة الإقرار' : 'Print Form')}</span>
                    </button>
                  </div>

                  {/* Step 2: Upload Signed Document */}
                  <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2 flex flex-col justify-between">
                    <div>
                      <div
                        className="flex items-center justify-between mb-1"
                        title={
                          isAr
                            ? 'صورة ضوئية أو ملف PDF للمستند بعد توقيع وبصمة المستفيد.'
                            : 'Scan or PDF of document after staff signature.'
                        }
                      >
                        <span className="font-extrabold text-slate-800 text-xs">
                          {isAr ? '2: رفع الإقرار الموقع' : '2: Upload Signed'}
                        </span>
                        {signedDocument && (
                          <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                            <Check className="h-3 w-3" />
                            {isAr ? 'مرفوع' : 'Uploaded'}
                          </span>
                        )}
                      </div>
                    </div>

                    {signedDocument ? (
                      <div className="flex items-center justify-between p-2 bg-emerald-50 border border-emerald-200 rounded-xl">
                        <div className="flex items-center gap-1.5 truncate">
                          <Paperclip className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span className="truncate text-[11px] font-bold text-emerald-900">
                            {signedDocument.name || (isAr ? 'إقرار موقع ومرفق' : 'Signed document')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSelectedAttachmentForView(signedDocument)}
                            className="p-1 text-emerald-700 hover:text-emerald-900 cursor-pointer"
                            title={isAr ? 'معاينة المستند' : 'Preview'}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSignedDocument(null)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title={isAr ? 'إلغاء' : 'Remove'}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{isAr ? 'رفع المستند الموقع (PDF / صورة)' : 'Upload Signed Document'}</span>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          onChange={handleSignedDocUpload}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Advisory guidance */}
                {(!hasPrinted || !signedDocument) && (
                  <div className="p-2.5 bg-amber-100/70 border border-amber-300/80 rounded-xl text-[11px] text-amber-950 flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                    <span>
                      {isAr
                        ? 'إذا كان المستفيد غير متاح للتوقيع الفوري، يمكنك الضغط على "حفظ كمسودة" بالأسفل للاحتفاظ ببيانات السند وإتمام الصرف لاحقاً بمجرد استلام الإقرار الموقع.'
                        : 'If the beneficiary is unavailable to sign now, click "Save as Draft" below to keep details and disburse later upon signature.'}
                    </span>
                  </div>
                )}
              </div>
            </form>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-4 border-t border-slate-200 bg-slate-50 shrink-0">
              {/* Draft button */}
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={isSubmittingIssue || !issueWorkerId || numIssueAmount <= 0}
                className="w-full sm:w-auto px-4 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-extrabold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
                title={isAr ? 'حفظ العملية كمسودة لاستكمال التوقيع والصرف لاحقاً' : 'Save draft to complete signature and issue later'}
              >
                <Save className="h-4 w-4" />
                <span>{isAr ? 'حفظ كمسودة' : 'Save as Draft'}</span>
              </button>

              <div className="flex items-center justify-end gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setIssueModal({ isOpen: false, type: 'custody_issue', draftId: null, isDraftMode: false })}
                  className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer text-xs"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleSubmitIssue}
                  disabled={!canFinalizeIssue}
                  className={`px-5 py-2 font-bold rounded-xl text-white text-xs shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    canFinalizeIssue ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-slate-400'
                  }`}
                  title={
                    !hasPrinted
                      ? (isAr ? 'يرجى طباعة الإقرار أولاً' : 'Please print the acknowledgment first')
                      : !signedDocument
                      ? (isAr ? 'يرجى رفع الإقرار بعد توقيع المستفيد' : 'Please upload signed document')
                      : (!isIssueBank && !isIssueBanknoteBalanced)
                      ? (isAr ? 'الفئات الورقية غير متطابقة مع المبلغ' : 'Banknotes mismatch')
                      : (!isIssueBank && issueSafeBal < numIssueAmount)
                      ? (isAr ? 'رصيد الخزينة غير كافٍ' : 'Insufficient safe balance')
                      : (isAr ? 'تأكيد واعتماد الصرف' : 'Approve & Issue')
                  }
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {isSubmittingIssue
                      ? (isAr ? 'جاري المعالجة...' : 'Processing...')
                      : (isAr ? 'تأكيد واعتماد الصرف' : 'Approve & Issue Voucher')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* 5. UNIFIED CUSTODY SETTLEMENT MODAL (Expenses + Surplus Cash + Overspent Reimb) */}
      {/* ========================================================================= */}
      {custodySettleModal.isOpen && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? "text-right" : "text-left"}`}>
            {/* Header */}
            <div className="bg-gradient-to-r from-amber-600 to-amber-700 px-6 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileCheck className="h-5 w-5 text-white/90 shrink-0" />
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <h3
                    className="text-sm font-extrabold"
                    title={
                      isAr
                        ? 'تسجيل فواتير المصروفات + الفائض النقدي أو تعويض فارق الصرف الزائد'
                        : 'Expense receipts + surplus cash return or overspent employee reimbursement'
                    }
                  >
                    {isAr ? 'تسوية عهدة' : 'Settle Custody'}
                  </h3>
                  {custodySettleModal.targetCustodyId && (
                    <CopyableCode
                      code={custodySettleModal.targetCustodyId}
                      className="text-white/95 hover:text-white bg-white/15 px-2 py-0.5 rounded-md border border-white/25"
                      iconClassName="text-white/80"
                      title={isAr ? `نسخ كود العهدة: ${custodySettleModal.targetCustodyId}` : `Copy Custody ID: ${custodySettleModal.targetCustodyId}`}
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustodySettleModal({ isOpen: false, method: "expense_bill", workerId: "", targetCustodyId: "" })}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5 text-xs overflow-y-auto flex-1">
              {custodySettleError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{custodySettleError}</span>
                </div>
              )}

              {/* Beneficiary, Target Custody & Subtle SSOT Chip */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? "الموظف / صاحب العهدة *:" : "Custody Beneficiary *:"}
                  </label>
                  <SearchableSelect
                    options={custodySettleWorkerOptions}
                    value={custodySettleModal.workerId}
                    onChange={(wId) => {
                      const workerCusts = allActiveCustodies.filter((c) => c.workerId === wId);
                      const first = workerCusts[0] || null;
                      setCustodySettleModal((prev) => ({
                        ...prev,
                        workerId: wId,
                        targetCustodyId: first?.id || ""
                      }));
                      setCustodySettleCashAmount("0");
                      setCustodySettleError("");
                    }}
                    placeholder={isAr ? "-- ابحث واختر صاحب العهدة --" : "-- Search & Select Beneficiary --"}
                    isAr={isAr}
                    className="w-full font-bold"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="font-bold text-slate-700">
                      {isAr ? "العهدة المستهدفة:" : "Target Custody:"}
                    </label>
                    {custodySettleModal.targetCustodyId && (
                      <CopyableCode
                        code={custodySettleModal.targetCustodyId}
                        className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 hover:text-amber-950 border border-amber-200 font-bold"
                        iconClassName="text-amber-600"
                        title={isAr ? 'نسخ المعرف الموحد' : 'Copy SSOT ID'}
                      />
                    )}
                  </div>
                  <select
                    value={custodySettleModal.targetCustodyId || ""}
                    onChange={(e) => {
                      const cId = e.target.value;
                      setCustodySettleModal((prev) => ({ ...prev, targetCustodyId: cId }));
                      setCustodySettleCashAmount("0");
                      setCustodySettleError("");
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  >
                    <option value="">{isAr ? "-- تسوية عامة على رصيد العهدة --" : "-- General Custody Settlement --"}</option>
                    {allActiveCustodies
                      .filter((c) => c.workerId === custodySettleModal.workerId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} — {isAr ? "المتبقي:" : "Rem:"} {Number(c.remainingAmount).toLocaleString()} ج.م ({new Date(c.issuedAt).toLocaleDateString(isAr ? "ar-EG" : "en-US")})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {/* Outstanding Balance Strip */}
              {custodySettleModal.workerId && (
                <div className="p-3 bg-amber-50/90 rounded-xl border border-amber-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-amber-600" />
                    <span className="font-bold text-slate-700">
                      {isAr ? "رصيد العهدة المعلق المطلوب تسويته:" : "Outstanding Custody Balance:"}
                    </span>
                  </div>
                  <span className="font-mono font-black text-amber-900 text-sm">
                    {custodyOutstandingBalance.toLocaleString()} {isAr ? "ج.م" : "EGP"}
                  </span>
                </div>
              )}

              {/* SECTION 1: EXPENSE RECEIPTS (Category & Cost Center moved to #gl_routing) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-extrabold text-slate-900 text-xs sm:text-sm">
                      {isAr ? "١. فواتير وبنود المصروفات (اختياري — اتركها صفراً لرد النقدية فقط)" : "1. Expense Receipts (Optional — leave 0 for pure cash return)"}
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCustodyExpenseItems((prev) => [
                        ...prev,
                        {
                          id: `exp-${prev.length + 1}-${Date.now().toString().slice(-4)}`,
                          title: "",
                          amount: "",
                          invoiceNumber: "",
                          accountCode: "",
                          accountNameAr: ""
                        }
                      ]);
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-sm"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isAr ? "إضافة بند +" : "+ Add Item"}</span>
                  </button>
                </div>

                <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-start">
                      <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 text-center w-10">#</th>
                          <th className="py-2.5 px-3 text-start min-w-[180px]">{isAr ? "بيان المصروف *" : "Description *"}</th>
                          {showSettleGlRouting && (
                            <th className="py-2.5 px-3 text-start min-w-[200px]">{isAr ? "الحساب المحاسبي (GL)" : "GL Account"}</th>
                          )}
                          <th className="py-2.5 px-3 text-start min-w-[110px]">{isAr ? "رقم الفاتورة" : "Invoice #"}</th>
                          <th className="py-2.5 px-3 text-end min-w-[110px]">{isAr ? "القيمة (ج.م)" : "Amount (EGP)"}</th>
                          <th className="py-2.5 px-2 text-center w-9"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {custodyExpenseItems.map((item, index) => (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 text-center font-mono text-slate-400 font-bold">
                              {index + 1}
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                value={item.title}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustodyExpenseItems((prev) =>
                                    prev.map((r, i) => (i === index ? { ...r, title: val } : r))
                                  );
                                }}
                                placeholder={isAr ? "مثال: شراء سيور وقطع صيانة" : "e.g. Belts & spare parts"}
                                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold focus:ring-1 focus:ring-amber-500 focus:outline-none"
                              />
                            </td>
                            {showSettleGlRouting && (
                              <td className="py-2 px-3 min-w-[200px]">
                                <SearchableSelect
                                  options={custodyExpenseCoaOptions}
                                  value={item.accountCode || SUSPENSE_GL_CODE}
                                  onChange={(val) => {
                                    const opt = custodyExpenseCoaOptions.find((o) => o.value === val);
                                    setCustodyExpenseItems((prev) =>
                                      prev.map((r, i) =>
                                        i === index
                                          ? { ...r, accountCode: val, accountNameAr: opt?.nameAr || val }
                                          : r
                                      )
                                    );
                                  }}
                                  placeholder={isAr ? "حساب معلق (1020499)" : "Pending (1020499)"}
                                  isAr={isAr}
                                  allowWrap
                                />
                              </td>
                            )}
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                value={item.invoiceNumber || ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustodyExpenseItems((prev) =>
                                    prev.map((r, i) => (i === index ? { ...r, invoiceNumber: val } : r))
                                  );
                                }}
                                placeholder="INV-001"
                                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono focus:ring-1 focus:ring-amber-500 focus:outline-none"
                              />
                            </td>
                            <td className="py-2 px-3 text-end">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={item.amount}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustodyExpenseItems((prev) =>
                                    prev.map((r, i) => (i === index ? { ...r, amount: val } : r))
                                  );
                                  setCustodySettleError("");
                                }}
                                placeholder="0.00"
                                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono font-bold text-end focus:ring-1 focus:ring-amber-500 focus:outline-none"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              {custodyExpenseItems.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setCustodyExpenseItems((prev) => prev.filter((_, i) => i !== index))}
                                  className="p-1 text-slate-300 hover:text-rose-600 rounded transition cursor-pointer"
                                  title={isAr ? "حذف البند" : "Remove item"}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-bold">
                        <tr>
                          <td colSpan={showSettleGlRouting ? 4 : 3} className="py-2.5 px-3 text-start text-slate-600">
                            {isAr ? "إجمالي فواتير المصروفات:" : "Total Expense Receipts:"}
                          </td>
                          <td className="py-2.5 px-3 text-end font-mono font-black text-sm text-slate-900">
                            {totalCustodyItemizedExpenses.toLocaleString()} {isAr ? "ج.م" : "EGP"}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>

                {/* Collapsed Accounting & Period Routing Accordion */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowSettleGlRouting((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <span>
                      {isAr
                        ? "التوجيه المحاسبي والفترة (اختياري — الحساب ومركز التكلفة تُدار من شاشة #gl_routing)"
                        : "Accounting & Period Routing (Optional — GL & Cost Center managed in #gl_routing)"}
                    </span>
                    <ChevronDown className={`w-4 h-4 transition ${showSettleGlRouting ? "rotate-180" : ""}`} />
                  </button>
                  {showSettleGlRouting && (
                    <div className="p-3 border-t border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                      <div>
                        <label className="block font-bold text-slate-600 mb-1">
                          {isAr ? "شهر الاستحقاق المحاسبي (P&L):" : "Accounting Month (P&L):"}
                        </label>
                        <input
                          type="month"
                          value={settleAccountingMonth}
                          onChange={(e) => setSettleAccountingMonth(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-xs"
                        />
                      </div>
                      <div className="flex items-end text-[10px] text-slate-500">
                        {isAr
                          ? "تم إظهار عمود الحساب المحاسبي (GL) لكل بند. يتم تعيين مركز التكلفة من #gl_routing."
                          : "Per-line GL Account column enabled. Assign Cost Center later inside #gl_routing."}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION 2: SMART CASH DIFFERENCE PANEL */}
              {custodySettleModal.workerId && (
                <div className="space-y-3">
                  {/* Case A: Exact Match */}
                  {Math.abs(settleDiff) <= 0.005 && (
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-emerald-800">
                      <div className="flex items-center gap-2 font-bold">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>
                          {isAr
                            ? "الفواتير تطابق رصيد العهدة بالكامل — لا يلزم أي حركة نقدية إضافية."
                            : "Fully Liquidated — Expenses match custody balance exactly (no cash movement needed)."}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Case B: Surplus Cash to Return */}
                  {surplusCashDue > 0.005 && (
                    <div className="rounded-2xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Coins className="w-4 h-4 text-blue-700" />
                          <h4 className="font-black text-blue-950 text-xs sm:text-sm">
                            {isAr
                              ? `٢. الفائض النقدي المطلوب رده (حتى ${surplusCashDue.toLocaleString()} ج.م)`
                              : `2. Return Surplus Cash (up to ${surplusCashDue.toLocaleString()} EGP)`}
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCustodySettleCashAmount(String(surplusCashDue))}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {isAr ? `رد كامل الفائض (${surplusCashDue.toLocaleString()})` : `Return Full (${surplusCashDue.toLocaleString()})`}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            {isAr ? "المبلغ المردود الآن (اتركه 0 لإبقاء المتبقي مفتوحاً):" : "Amount Returned Now (leave 0 to keep remaining open):"}
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max={surplusCashDue}
                            value={custodySettleCashAmount}
                            onChange={(e) => {
                              setCustodySettleCashAmount(e.target.value);
                              setCustodySettleError("");
                            }}
                            placeholder="0.00"
                            className="w-full px-3 py-2 text-sm font-black font-mono border border-blue-200 bg-white rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            {isAr ? "الحساب المستلم (خزينة أو حساب بنكي جاري):" : "Destination Safe or Current Bank:"}
                          </label>
                          <select
                            value={custodySettleDestId}
                            onChange={(e) => {
                              setCustodySettleDestId(e.target.value);
                              setCustodySettleError("");
                            }}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white"
                          >
                            <optgroup label={isAr ? "الخزائن النقدية الفعلية" : "Physical Cash Vaults"}>
                              {allSafes.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {isAr ? s.nameAr : (s.nameEn || s.nameAr)} ({s.id}) — {(s.balances?.EGP?.currentBalance || 0).toLocaleString()} ج.م
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={isAr ? "الحسابات البنكية الجارية المعتمدة فقط" : "Eligible Current Bank Accounts"}>
                              {selectableBankAccounts.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {getAccountDisplayName(b, isAr)}{b.accountNumber ? ` — (${b.accountNumber})` : ''}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>
                      </div>

                      {effectiveSurplusReturn > 0 && !isCustodyDestBank && (
                        <div className="border border-blue-200/80 rounded-xl p-3 bg-white space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-800 text-[11px]">
                              {isAr ? "تفقيط الفئات الورقية المردودة:" : "Returned Banknote Counts:"}
                            </span>
                            <button
                              type="button"
                              onClick={handleAutoFillCustodyReturn}
                              className="flex items-center gap-1 px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-md text-[11px] font-bold cursor-pointer"
                            >
                              <Wand2 className="h-3 w-3" />
                              <span>{isAr ? "توزيع تلقائي" : "Auto-Fill"}</span>
                            </button>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {EGP_DENOMINATIONS.map((denom) => {
                              const rawCount = custodySettleDenoms[denom];
                              const numCount = Number(rawCount) || 0;
                              return (
                                <div key={denom} className="p-2 rounded-xl border border-slate-200 bg-slate-50/60 text-center">
                                  <div className="text-[11px] font-extrabold text-slate-800 mb-1">{denom} {isAr ? "ج.م" : "EGP"}</div>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={rawCount === 0 ? "" : rawCount}
                                    onChange={(e) => handleCustodySettleDenomChange(denom, e.target.value)}
                                    placeholder="0"
                                    className="w-full text-center font-mono font-black text-xs border border-slate-200 rounded-lg py-1 bg-white"
                                  />
                                  <div className="text-[10px] text-slate-500 font-mono mt-0.5">{(numCount * denom).toLocaleString()}</div>
                                </div>
                              );
                            })}
                          </div>
                          <div className={`p-1.5 rounded-lg border text-center text-[11px] font-bold ${isCustodyBanknoteBalanced ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
                            {isCustodyBanknoteBalanced
                              ? (isAr ? `متطابق (${countedCustodyBanknotes.toLocaleString()} ج.م)` : `Matched (${countedCustodyBanknotes.toLocaleString()} EGP)`)
                              : (isAr ? `فارق: ${Math.abs(effectiveSurplusReturn - countedCustodyBanknotes).toLocaleString()} ج.م` : `Variance: ${Math.abs(effectiveSurplusReturn - countedCustodyBanknotes).toLocaleString()} EGP`)}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Case C: Overspent Custody (Expenses > Outstanding) */}
                  {overSpentAmount > 0.005 && (
                    <div className="rounded-2xl border-2 border-indigo-300 bg-indigo-50/60 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="w-5 h-5 text-indigo-700" />
                          <div>
                            <h4 className="font-black text-indigo-950 text-xs sm:text-sm">
                              {isAr
                                ? `٢. مصروفات تتجاوز العهدة — مستحق للموظف: ${overSpentAmount.toLocaleString()} ج.م`
                                : `2. Expenses Exceed Custody — Reimburse Employee: ${overSpentAmount.toLocaleString()} EGP`}
                            </h4>
                            <p className="text-[11px] text-indigo-800/80">
                              {isAr ? "تُقفل العهدة الأصلية وتُسجّل الزيادة كتعويض فوري أو مستحق مؤجل." : "Closes the original custody and tracks the extra amount as immediate payout or payable."}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setReimbMode("pay_now")}
                          className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                            reimbMode === "pay_now"
                              ? "bg-indigo-700 text-white border-indigo-700 shadow-sm"
                              : "bg-white text-slate-700 border-slate-200 hover:border-indigo-300"
                          }`}
                        >
                          {isAr ? "صرف التعويض الآن (خزينة / بنك)" : "Reimburse Now (Safe / Bank)"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReimbMode("pay_later")}
                          className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                            reimbMode === "pay_later"
                              ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                              : "bg-white text-slate-700 border-slate-200 hover:border-amber-300"
                          }`}
                        >
                          {isAr ? "سداد لاحقاً (مستحق للموظف 2020305)" : "Pay Later (Due to Employee 2020305)"}
                        </button>
                      </div>

                      {reimbMode === "pay_now" && (
                        <div className="space-y-3 pt-1">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              {isAr ? "مصدر صرف التعويض (خزينة أو حساب بنكي جاري) *:" : "Reimbursement Source (Safe or Current Bank) *:"}
                            </label>
                            <select
                              value={reimbSourceId}
                              onChange={(e) => {
                                setReimbSourceId(e.target.value);
                                setCustodySettleError("");
                              }}
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white"
                            >
                              <optgroup label={isAr ? "الخزائن النقدية الفعلية" : "Physical Cash Vaults"}>
                                {allSafes.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {isAr ? s.nameAr : (s.nameEn || s.nameAr)} ({s.id}) — {(s.balances?.EGP?.currentBalance || 0).toLocaleString()} ج.م
                                  </option>
                                ))}
                              </optgroup>
                              <optgroup label={isAr ? "الحسابات البنكية الجارية المعتمدة فقط" : "Eligible Current Bank Accounts"}>
                                {selectableBankAccounts.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {getAccountDisplayName(b, isAr)}{b.accountNumber ? ` — (${b.accountNumber})` : ''}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                          </div>

                          {isReimbBank ? (
                            <div className="p-3 bg-white border border-indigo-200 rounded-xl space-y-2">
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setReimbBankMethod("cash_withdrawal")}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${reimbBankMethod === "cash_withdrawal" ? "bg-blue-700 text-white border-blue-700" : "bg-slate-50 text-slate-700 border-slate-200"}`}
                                >
                                  {isAr ? "سحب نقدي مباشر (منفذ)" : "Cash Withdrawal (Done)"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReimbBankMethod("cheque")}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${reimbBankMethod === "cheque" ? "bg-amber-600 text-white border-amber-600" : "bg-slate-50 text-slate-700 border-slate-200"}`}
                                >
                                  {isAr ? "شيك صادر (معلق)" : "Outgoing Cheque (Not Yet)"}
                                </button>
                              </div>
                              {reimbBankMethod === "cheque" && (
                                <div className="grid grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={reimbChequeNumber}
                                    onChange={(e) => setReimbChequeNumber(e.target.value)}
                                    placeholder={isAr ? "رقم الشيك *" : "Cheque # *"}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono text-xs"
                                  />
                                  <input
                                    type="date"
                                    value={reimbChequeDueDate}
                                    onChange={(e) => setReimbChequeDueDate(e.target.value)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono text-xs"
                                  />
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="border border-indigo-200 rounded-xl p-3 bg-white space-y-2.5">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-slate-800 text-[11px]">
                                  {isAr ? "تفقيط الفئات الورقية للتعويض:" : "Reimbursement Banknote Counts:"}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    let rem = Math.round(overSpentAmount);
                                    const next = {};
                                    EGP_DENOMINATIONS.forEach((d) => (next[d] = 0));
                                    for (const d of EGP_DENOMINATIONS) {
                                      const avail = reimbSafeDenoms[d] || 0;
                                      const take = Math.min(Math.floor(rem / d), avail);
                                      if (take > 0) {
                                        next[d] = take;
                                        rem -= take * d;
                                      }
                                    }
                                    setReimbDenoms(next);
                                  }}
                                  className="flex items-center gap-1 px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-md text-[11px] font-bold cursor-pointer"
                                >
                                  <Wand2 className="h-3 w-3" />
                                  <span>{isAr ? "توزيع تلقائي" : "Auto-Fill"}</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {EGP_DENOMINATIONS.map((denom) => {
                                  const rawCount = reimbDenoms[denom];
                                  const numCount = Number(rawCount) || 0;
                                  return (
                                    <div key={denom} className="p-2 rounded-xl border border-slate-200 bg-slate-50/60 text-center">
                                      <div className="text-[11px] font-extrabold text-slate-800 mb-1">{denom} {isAr ? "ج.م" : "EGP"}</div>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={rawCount === 0 ? "" : rawCount}
                                        onChange={(e) => {
                                          const v = e.target.value.replace(/[^0-9]/g, "");
                                          setReimbDenoms((p) => ({ ...p, [denom]: v === "" ? 0 : Number(v) }));
                                        }}
                                        placeholder="0"
                                        className="w-full text-center font-mono font-black text-xs border border-slate-200 rounded-lg py-1 bg-white"
                                      />
                                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">{isAr ? "متاح:" : "Av:"} {reimbSafeDenoms[denom] || 0}</div>
                                    </div>
                                  );
                                })}
                              </div>
                              <div className={`p-1.5 rounded-lg border text-center text-[11px] font-bold ${isReimbBanknoteBalanced ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
                                {isReimbBanknoteBalanced
                                  ? (isAr ? `متطابق (${countedReimbBanknotes.toLocaleString()} ج.م)` : `Matched (${countedReimbBanknotes.toLocaleString()} EGP)`)
                                  : (isAr ? `فارق: ${Math.abs(overSpentAmount - countedReimbBanknotes).toLocaleString()} ج.م` : `Variance: ${Math.abs(overSpentAmount - countedReimbBanknotes).toLocaleString()} EGP`)}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION 3: MANDATORY STATEMENT & RECEIPTS */}
              <div className="space-y-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? "٣. بيان وتفاصيل التسوية العامة (إلزامي) *:" : "3. General Settlement Statement (Mandatory) *:"}
                  </label>
                  <input
                    type="text"
                    required
                    value={custodySettleNotes}
                    onChange={(e) => setCustodySettleNotes(e.target.value)}
                    placeholder={isAr ? "مثال: تسوية فواتير صيانة + توريد الباقي نقداً" : "e.g. Maintenance bills liquidation + surplus return"}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? "الفواتير الضريبية وإيصالات الصرف المؤيدة:" : "Tax Invoices & Expense Receipts:"}
                  </label>
                  <SplitUploadQrButton
                    isAr={isAr}
                    variant="amber"
                    multiple
                    accept="image/*,application/pdf"
                    label={isAr ? "إرفاق صور وفواتير ضريبية" : "Attach Invoices & Receipts"}
                    sessionLabel={isAr ? "فواتير تسوية العهدة" : "Custody Settlement Invoices"}
                    currentUser={currentUser}
                    onFilesSelect={(files) => handleFileUpload({ target: { files, value: "" } }, setCustodySettleAttachments)}
                    className="w-full"
                  />
                  {custodySettleAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2">
                      {custodySettleAttachments.map((a, i) => (
                        <div key={i} className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-900 rounded-lg text-[11px] font-bold border border-amber-200">
                          <Paperclip className="h-3 w-3 text-amber-600 shrink-0" />
                          <span className="truncate max-w-[160px]">{a.name || `مستند ${i + 1}`}</span>
                          <button
                            type="button"
                            onClick={() => setCustodySettleAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-amber-400 hover:text-rose-600 p-0.5 cursor-pointer transition"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Live Reconciliation Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 shrink-0 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-600">
                <span>{isAr ? "العهدة:" : "Outstanding:"} <strong className="font-mono text-slate-900">{custodyOutstandingBalance.toLocaleString()}</strong></span>
                <span className="text-slate-300">·</span>
                <span>{isAr ? "فواتير:" : "Expenses:"} <strong className="font-mono text-slate-900">{totalCustodyItemizedExpenses.toLocaleString()}</strong></span>
                {effectiveSurplusReturn > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-blue-700">{isAr ? "رد نقدي:" : "Cash Return:"} <strong className="font-mono">{effectiveSurplusReturn.toLocaleString()}</strong></span>
                  </>
                )}
                {overSpentAmount > 0.005 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-indigo-700">{isAr ? "مستحق للموظف:" : "Reimbursement:"} <strong className="font-mono">{overSpentAmount.toLocaleString()}</strong></span>
                  </>
                )}
                <span className="text-slate-300">·</span>
                <span className={closingCustodyPreview <= 0.01 ? "text-emerald-700" : "text-amber-800"}>
                  {isAr ? "المتبقي:" : "Closing:"} <strong className="font-mono">{closingCustodyPreview.toLocaleString()} {isAr ? "ج.م" : "EGP"}</strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCustodySettleModal({ isOpen: false, method: "expense_bill", workerId: "", targetCustodyId: "" })}
                  className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer"
                >
                  {isAr ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={handleSubmitCustodySettle}
                  disabled={
                    isSubmittingCustodySettle ||
                    (totalCustodyItemizedExpenses <= 0 && effectiveSurplusReturn <= 0) ||
                    (effectiveSurplusReturn > 0 && !isCustodyDestBank && !isCustodyBanknoteBalanced) ||
                    (overSpentAmount > 0.005 && reimbMode === "pay_now" && !isReimbBank && !isReimbBanknoteBalanced)
                  }
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-500 font-bold rounded-xl text-white shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingCustodySettle
                    ? (isAr ? "جاري التسوية..." : "Processing...")
                    : (isAr ? "اعتماد التسوية" : "Confirm Settlement")}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* 6. ADVANCE SETTLEMENT MODAL (سداد نقدي / خصم راتب شهر / تقسيط مجدول)       */}
      {/* ========================================================================= */}
      {advanceSettleModal.isOpen && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            {/* Header */}
            <div className="bg-gradient-to-r from-purple-600 to-purple-700 px-6 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <RotateCcw className="h-5 w-5 text-white/90 shrink-0" />
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <h3
                    className="text-sm font-extrabold"
                    title={
                      isAr
                        ? 'سداد نقدي فوري بالخزينة أو خصم مباشر من راتب شهر محدد أو جدولة تقسيط على عدة أشهر'
                        : 'Choose cash repayment, single month payroll deduction, or multi-month installments'
                    }
                  >
                    {isAr ? 'سداد سلفة' : 'Settle Advance'}
                  </h3>
                  {advanceSettleModal.targetAdvanceId && (
                    <CopyableCode
                      code={advanceSettleModal.targetAdvanceId}
                      className="text-white/95 hover:text-white bg-white/15 px-2 py-0.5 rounded-md border border-white/25"
                      iconClassName="text-white/80"
                      title={isAr ? `نسخ كود السلفة: ${advanceSettleModal.targetAdvanceId}` : `Copy Advance ID: ${advanceSettleModal.targetAdvanceId}`}
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdvanceSettleModal({ isOpen: false, settleType: 'cash', workerId: '' })}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* 3 Settlement Channel Tabs */}
            <div className="flex border-b border-slate-200 bg-slate-50 px-6 text-xs font-bold shrink-0 overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setAdvanceSettleModal((prev) => ({ ...prev, settleType: 'cash' }));
                  setAdvanceSettleError('');
                }}
                className={`py-3 px-4 border-b-2 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  advanceSettleModal.settleType === 'cash'
                    ? 'border-purple-600 text-purple-700 bg-white font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Coins className="h-4 w-4" />
                <span title={isAr ? 'سداد نقدي / بنكي فوري' : 'Instant Cash / Bank'}>{isAr ? '١. سداد نقدي' : '1. Cash / Bank'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAdvanceSettleModal((prev) => ({ ...prev, settleType: 'payroll_deduction' }));
                  setAdvancePayrollAmount(advanceOutstandingBalance > 0 ? String(advanceOutstandingBalance) : '');
                  setAdvanceSettleError('');
                }}
                className={`py-3 px-4 border-b-2 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  advanceSettleModal.settleType === 'payroll_deduction'
                    ? 'border-purple-600 text-purple-700 bg-white font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Calendar className="h-4 w-4" />
                <span title={isAr ? 'خصم من راتب شهر محدد' : 'Single Month Payroll Deduction'}>{isAr ? '٢. خصم راتب' : '2. Payroll Deduction'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAdvanceSettleModal((prev) => ({ ...prev, settleType: 'installments' }));
                  setAdvanceInstallmentRows(generateInstallments(advanceInstallmentCount, advanceOutstandingBalance));
                  setAdvanceSettleError('');
                }}
                className={`py-3 px-4 border-b-2 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  advanceSettleModal.settleType === 'installments'
                    ? 'border-purple-600 text-purple-700 bg-white font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CalendarDays className="h-4 w-4" />
                <span title={isAr ? 'تقسيط مجدول على عدة أشهر' : 'Multi-Month Installment Plan'}>{isAr ? '٣. تقسيط مجدول' : '3. Installments'}</span>
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
              {advanceSettleError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{advanceSettleError}</span>
                </div>
              )}

              {/* Beneficiary Selector */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الموظف / صاحب السلفة *:' : 'Staff Member with Advance *:'}
                </label>
                <SearchableSelect
                  options={advanceSettleWorkerOptions}
                  value={advanceSettleModal.workerId}
                  onChange={(wId) => {
                    const rec = custodyRecords.find((r) => r.workerId === wId);
                    setAdvanceSettleModal((prev) => ({ ...prev, workerId: wId }));
                    const bal = Number(rec?.currentAdvanceBalance) || 0;
                    if (bal > 0) {
                      setAdvanceCashAmount(String(bal));
                      setAdvancePayrollAmount(String(bal));
                      setAdvanceInstallmentRows(generateInstallments(advanceInstallmentCount, bal));
                    }
                    setAdvanceSettleError('');
                  }}
                  placeholder={isAr ? '-- ابحث واختر الموظف المسدد --' : '-- Search & Select Staff Member --'}
                  isAr={isAr}
                  className="w-full font-bold"
                />
              </div>

              {/* Selected Worker Current Advance Badge */}
              {advanceSettleModal.workerId && (
                <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-purple-600" />
                    <span className="font-bold text-slate-700">
                      {isAr ? 'إجمالي السلفة المستحقة في ذمة الموظف:' : 'Total Outstanding Advance Balance:'}
                    </span>
                  </div>
                  <span className="font-mono font-black text-purple-800 text-sm">
                    {advanceOutstandingBalance.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
              )}

              {/* Target Advance Selector (SSOT Linkage) */}
              {advanceSettleModal.workerId && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'السلفة المستهدفة للسداد أو التقسيط (رقم SSOT):' : 'Target Advance to Repay / Schedule (SSOT ID):'}
                  </label>
                  <select
                    value={advanceSettleModal.targetAdvanceId || ''}
                    onChange={(e) => {
                      const aId = e.target.value;
                      setAdvanceSettleModal((prev) => ({ ...prev, targetAdvanceId: aId }));
                      const chosen = allActiveAdvances.find((a) => a.id === aId);
                      if (chosen) {
                        const rem = Number(chosen.remainingAmount) || 0;
                        if (rem > 0) {
                          setAdvanceCashAmount(String(rem));
                          setAdvancePayrollAmount(String(rem));
                          setAdvanceInstallmentRows(generateInstallments(advanceInstallmentCount, rem, aId));
                        }
                      }
                      setAdvanceSettleError('');
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  >
                    <option value="">{isAr ? '-- سداد عام على رصيد السلف --' : '-- General Advance Repayment --'}</option>
                    {allActiveAdvances
                      .filter((a) => a.workerId === advanceSettleModal.workerId)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.id} — {isAr ? 'المتبقي:' : 'Rem:'} {Number(a.remainingAmount).toLocaleString()} ج.م ({new Date(a.issuedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {/* Active Target Advance Subtle SSOT Chip */}
              {advanceSettleModal.targetAdvanceId && (
                <div className="flex items-center gap-2 -mt-2">
                  <CopyableCode
                    code={advanceSettleModal.targetAdvanceId}
                    className="px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-800 hover:text-purple-950 border border-purple-200 font-bold"
                    iconClassName="text-purple-600"
                    title={isAr ? 'نسخ المعرف الموحد' : 'Copy SSOT ID'}
                  />
                </div>
              )}

              {/* ------------------------------------------------------------- */}
              {/* CHANNEL 1: CASH / BANK REPAYMENT                              */}
              {/* ------------------------------------------------------------- */}
              {advanceSettleModal.settleType === 'cash' && (
                <div className="space-y-4">
                  {/* Destination Account */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'الحساب المستلم للإيداع (خزينة نقدية أو بنك) *:' : 'Destination Account (Vault or Bank) *:'}
                    </label>
                    <select
                      value={advanceDestId}
                      onChange={(e) => {
                        setAdvanceDestId(e.target.value);
                        setAdvanceSettleError('');
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white focus:ring-2 focus:ring-slate-900 focus:outline-none"
                    >
                      <optgroup label={isAr ? 'الخزائن النقدية الفعلية (توريد نقدي)' : 'Physical Cash Vaults'}>
                        {allSafes.map((s) => (
                          <option key={s.id} value={s.id}>
                            {isAr ? s.nameAr : (s.nameEn || s.nameAr)} ({s.id}) — {isAr ? 'رصيد:' : 'Bal:'} {(s.balances?.EGP?.currentBalance || 0).toLocaleString()} ج.م
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={isAr ? 'الحسابات البنكية المعتمدة (تحويل أو إيداع بنكي)' : 'Corporate Bank Accounts'}>
                        {selectableBankAccounts.map((b) => (
                          <option key={b.id} value={b.id}>
                            {getAccountDisplayName(b, isAr)}{b.accountNumber ? ` — (${b.accountNumber})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>

                  {/* Repaid Amount */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'المبلغ المسدد نقداً (ج.م) *:' : 'Repaid Amount (EGP) *:'}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.5"
                        max={advanceOutstandingBalance || undefined}
                        required
                        value={advanceCashAmount}
                        onChange={(e) => {
                          setAdvanceCashAmount(e.target.value);
                          setAdvanceSettleError('');
                        }}
                        placeholder="0.00"
                        className="w-full px-3 py-2 text-base font-black font-mono border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-col justify-end">
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-600">
                        <span className="text-[10px] text-slate-400 block">{isAr ? 'نوع السداد:' : 'Payment Channel:'}</span>
                        <strong className="text-slate-800">
                          {isAdvanceDestBank ? (isAr ? 'إيداع بنكي مباشر' : 'Direct Bank Deposit') : (isAr ? 'توريد نقدي بالخزينة' : 'Physical Vault Cash')}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Banknotes Breakdown if Physical Vault */}
                  {!isAdvanceDestBank && (
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/50 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-slate-800 text-xs">
                          {isAr ? 'تفقيط الفئات الورقية المسددة بالخزينة:' : 'Repaid Banknote Denominations:'}
                        </span>
                        <button
                          type="button"
                          onClick={handleAutoFillAdvanceReturn}
                          disabled={numAdvanceCashAmount <= 0}
                          className="flex items-center gap-1 px-2 py-0.5 bg-purple-100 hover:bg-purple-200 text-purple-900 rounded-md text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Wand2 className="h-3 w-3" />
                          <span>{isAr ? 'توزيع تلقائي' : 'Auto-Fill'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {EGP_DENOMINATIONS.map((denom) => {
                          const rawCount = advanceDenoms[denom];
                          const numCount = Number(rawCount) || 0;
                          const isNegative = typeof rawCount === 'string' && rawCount.startsWith('-') ? true : numCount < 0;
                          const availInSafe = advanceDestSafeDenoms[denom] || 0;
                          const isShort = isNegative ? (!isAdvanceDestBank && Math.abs(numCount) > availInSafe) : false;

                          return (
                            <div
                              key={denom}
                              className={`p-2 rounded-xl border text-center transition relative flex flex-col justify-between ${
                                isShort
                                  ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-400'
                                  : isNegative
                                  ? 'bg-amber-50/80 border-amber-300 ring-1 ring-amber-400/50'
                                  : 'bg-white border-slate-200'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span className="font-extrabold text-slate-800">{denom} {isAr ? 'ج.م' : 'EGP'}</span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleAdvanceSign(denom)}
                                  title={isAr ? 'تبديل الإشارة (+ أو - فكة مرتدة)' : 'Toggle sign (+ or - change)'}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-black cursor-pointer transition ${
                                    isNegative ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                                  }`}
                                >
                                  {isNegative ? '-' : '+'}
                                </button>
                              </div>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={rawCount === 0 ? '' : rawCount}
                                onChange={(e) => handleAdvanceDenomChange(denom, e.target.value)}
                                placeholder="0"
                                className={`w-full text-center font-mono font-black text-xs border rounded-lg py-1 my-1 focus:outline-none transition ${
                                  isNegative
                                    ? 'border-amber-300 bg-amber-50 text-amber-900 focus:ring-1 focus:ring-amber-500'
                                    : 'border-slate-200 bg-white text-slate-900 focus:ring-1 focus:ring-slate-900'
                                }`}
                              />
                              <div className="flex items-center justify-between text-[10px] text-slate-400 mt-0.5 font-mono">
                                <span>{isNegative ? `${isAr ? 'فكة متاحة:' : 'Avail chg:'} ${availInSafe}` : (isAr ? 'مستلم' : 'Inflow')}</span>
                                <span className={`font-bold ${isNegative ? 'text-amber-800' : 'text-slate-600'}`}>
                                  {(numCount * denom).toLocaleString()}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className={`p-2 rounded-lg border text-center text-xs font-bold ${
                        isAdvanceBanknoteBalanced ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}>
                        {isAdvanceBanknoteBalanced
                          ? (isAr ? `متطابق (${countedAdvanceBanknotes.toLocaleString()} ج.م)` : `Matched (${countedAdvanceBanknotes.toLocaleString()} EGP)`)
                          : (isAr ? `فارق: ${Math.abs(numAdvanceCashAmount - countedAdvanceBanknotes).toLocaleString()} ج.م` : `Variance: ${Math.abs(numAdvanceCashAmount - countedAdvanceBanknotes).toLocaleString()} EGP`)}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ------------------------------------------------------------- */}
              {/* CHANNEL 2: SINGLE MONTH PAYROLL DEDUCTION                     */}
              {/* ------------------------------------------------------------- */}
              {advanceSettleModal.settleType === 'payroll_deduction' && (
                <div className="space-y-4 bg-purple-50/50 p-4 rounded-2xl border border-purple-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Month Picker */}
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'شهر الراتب المستهدف للخصم *:' : 'Target Payroll Month *:'}
                      </label>
                      <select
                        value={advancePayrollMonth}
                        onChange={(e) => setAdvancePayrollMonth(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white text-xs focus:ring-2 focus:ring-purple-600 focus:outline-none"
                      >
                        {upcomingMonths.map((m) => (
                          <option key={m.value} value={m.value}>
                            {isAr ? m.labelAr : m.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Amount to Deduct */}
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'المبلغ المخصوم من الراتب (ج.م) *:' : 'Deduction Amount (EGP) *:'}
                      </label>
                      <input
                        type="number"
                        placeholder="0"
                        step="any"
                        min="1"
                        max={advanceOutstandingBalance || undefined}
                        required
                        value={advancePayrollAmount}
                        onChange={(e) => {
                          setAdvancePayrollAmount(e.target.value);
                          setAdvanceSettleError('');
                        }}
                        className="w-full px-3 py-2 text-base font-black font-mono border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-600 focus:outline-none bg-white"
                      />
                    </div>
                  </div>

                  <div className="p-3 bg-white rounded-xl border border-purple-100 flex items-center justify-between text-xs text-slate-600">
                    <span>{isAr ? 'الرصيد المتبقي بعد خصم الراتب:' : 'Remaining Balance After Deduction:'}</span>
                    <strong className="font-mono font-black text-purple-900 text-sm">
                      {Math.max(0, advanceOutstandingBalance - (Number(advancePayrollAmount) || 0)).toLocaleString()} ج.م
                    </strong>
                  </div>

                  {/* Derived Deduction SSOT ID Badge */}
                  <div className="p-3 bg-slate-900 text-white rounded-xl flex items-center justify-between shadow-xs gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-7 w-7 rounded-lg bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0">
                        <Hash className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <span
                          className="text-[10px] text-slate-400 block font-mono"
                          title={isAr ? 'كود سند الخصم الموحد المستهدف (SSOT ID)' : 'Derived Payroll Deduction SSOT ID'}
                        >
                          {isAr ? 'كود الخصم' : 'Deduction ID'}
                        </span>
                        <CopyableCode
                          code={generateAdvanceDeductionId(advanceSettleModal.targetAdvanceId, advancePayrollMonth)}
                          className="text-xs font-black text-purple-300 hover:text-purple-200"
                          iconClassName="text-purple-400"
                          title={isAr ? 'نسخ كود الخصم' : 'Copy Deduction ID'}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ------------------------------------------------------------- */}
              {/* CHANNEL 3: MULTI-MONTH INSTALLMENTS SCHEDULE                  */}
              {/* ------------------------------------------------------------- */}
              {advanceSettleModal.settleType === 'installments' && (
                <div className="space-y-4">
                  {/* Installment Controls Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-purple-50/70 p-3 rounded-2xl border border-purple-200">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-700">{isAr ? 'عدد أشهر التقسيط:' : 'Number of Months:'}</span>
                      <select
                        value={advanceInstallmentCount}
                        onChange={(e) => {
                          const count = parseInt(e.target.value, 10) || 2;
                          setAdvanceInstallmentCount(count);
                          setAdvanceInstallmentRows(generateInstallments(count, advanceOutstandingBalance, advanceSettleModal.targetAdvanceId));
                        }}
                        className="px-2.5 py-1 font-bold border border-slate-300 rounded-xl bg-white text-xs"
                      >
                        <option value="2">2 {isAr ? 'شهران' : 'Months'}</option>
                        <option value="3">3 {isAr ? 'أشهر' : 'Months'}</option>
                        <option value="4">4 {isAr ? 'أشهر' : 'Months'}</option>
                        <option value="6">6 {isAr ? 'أشهر' : 'Months'}</option>
                        <option value="10">10 {isAr ? 'أشهر' : 'Months'}</option>
                        <option value="12">12 {isAr ? 'شهراً (سنة)' : 'Months (1 Year)'}</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setAdvanceInstallmentRows(generateInstallments(advanceInstallmentCount, advanceOutstandingBalance, advanceSettleModal.targetAdvanceId));
                      }}
                      className="flex items-center gap-1 px-3 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition cursor-pointer"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>{isAr ? 'توزيع المبلغ بالتساوي' : 'Distribute Evenly'}</span>
                    </button>
                  </div>

                  {/* Installments Table */}
                  <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                    <table className="w-full text-xs text-start">
                      <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 text-center w-12">{isAr ? 'القسط' : 'Inst #'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'كود القسط الموحد (SSOT ID)' : 'Installment SSOT ID'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'شهر الاستحقاق / الخصم *' : 'Target Month *'}</th>
                          <th className="py-2.5 px-3 text-end">{isAr ? 'قيمة القسط (ج.م) *' : 'Installment Amount (EGP) *'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {advanceInstallmentRows.map((row, idx) => (
                          <tr key={row.id || idx} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 text-center font-bold text-slate-600 font-mono">
                              #{idx + 1}
                            </td>
                            <td className="py-2.5 px-3">
                              <CopyableCode
                                code={row.id}
                                className="text-purple-700 hover:text-purple-950 bg-purple-50 px-2 py-1 rounded border border-purple-200 font-bold"
                                iconClassName="text-purple-500"
                                title={isAr ? 'نسخ كود القسط' : 'Copy Installment ID'}
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <select
                                value={row.month}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setAdvanceInstallmentRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, month: val } : r))
                                  );
                                }}
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs font-bold bg-white focus:ring-1 focus:ring-purple-600 focus:outline-none"
                              >
                                {upcomingMonths.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {isAr ? m.labelAr : m.labelEn}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2.5 px-3 text-end">
                              <input
                                type="number"
                                step="any"
                                min="1"
                                required
                                value={row.amount}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setAdvanceInstallmentRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, amount: val } : r))
                                  );
                                  setAdvanceSettleError('');
                                }}
                                placeholder="0.00"
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs font-mono font-bold text-end focus:ring-1 focus:ring-purple-600 focus:outline-none"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                value={row.notes}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setAdvanceInstallmentRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, notes: val } : r))
                                  );
                                }}
                                placeholder={isAr ? 'اختياري' : 'Optional'}
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs focus:ring-1 focus:ring-purple-600 focus:outline-none"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold">
                        <tr>
                          <td colSpan={3} className="py-3 px-4 text-start font-bold text-slate-700">
                            {isAr ? 'إجمالي الأقساط المجدولة:' : 'Total Scheduled Installments:'}
                          </td>
                          <td className="py-3 px-3 text-end font-mono font-black text-sm text-purple-900">
                            {totalAdvanceInstallmentsSum.toLocaleString()} ج.م
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Installments Reconciliation Bar */}
                  <div className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
                    Math.abs(totalAdvanceInstallmentsSum - advanceOutstandingBalance) < 0.01
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : totalAdvanceInstallmentsSum > advanceOutstandingBalance
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <span>
                      {Math.abs(totalAdvanceInstallmentsSum - advanceOutstandingBalance) < 0.01
                        ? (isAr ? 'الأقساط تطابق السلفة' : 'Installments match balance')
                        : totalAdvanceInstallmentsSum > advanceOutstandingBalance
                        ? (isAr ? `تجاوز بفارق ${(totalAdvanceInstallmentsSum - advanceOutstandingBalance).toLocaleString()} ج.م` : `Exceeds by ${(totalAdvanceInstallmentsSum - advanceOutstandingBalance).toLocaleString()} EGP`)
                        : (isAr ? `غير مجدول: ${(advanceOutstandingBalance - totalAdvanceInstallmentsSum).toLocaleString()} ج.م` : `Unscheduled: ${(advanceOutstandingBalance - totalAdvanceInstallmentsSum).toLocaleString()} EGP`)}
                    </span>
                    <span className="font-mono">
                      {Math.abs(totalAdvanceInstallmentsSum - advanceOutstandingBalance) < 0.01 ? (isAr ? 'متطابق' : 'Matched') : (isAr ? 'فارق' : 'Variance')}
                    </span>
                  </div>
                </div>
              )}

              {/* Notes */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'بيان وتفاصيل التسوية أو السداد:' : 'Repayment Notes & Statement:'}
                </label>
                <input
                  type="text"
                  value={advanceSettleNotes}
                  onChange={(e) => setAdvanceSettleNotes(e.target.value)}
                  placeholder={
                    advanceSettleModal.settleType === 'cash'
                      ? (isAr ? 'مثال: سداد نقدي لكامل السلفة المستحقة' : 'e.g. Cash settlement of salary advance')
                      : advanceSettleModal.settleType === 'payroll_deduction'
                      ? (isAr ? `مثال: خصم معتمد من راتب شهر ${advancePayrollMonth}` : `Payroll deduction for ${advancePayrollMonth}`)
                      : (isAr ? `مثال: اتفاق تقسيط سلفة على ${advanceInstallmentRows.length} أشهر` : 'Multi-month installment agreement')
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
                />
              </div>

              {/* Supporting Attachments */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'المستندات وإيصالات السداد المؤيدة:' : 'Supporting Receipts & Documents:'}
                </label>
                <label className="flex items-center justify-center gap-1.5 p-3 border-2 border-dashed border-slate-300 rounded-xl hover:bg-slate-50 transition cursor-pointer">
                  <Upload className="h-4 w-4 text-slate-400" />
                  <span className="text-slate-600 font-bold">
                    {isAr ? 'إرفاق إيصالات أو مستندات موقعة (PNG, JPG, PDF)' : 'Attach receipts or signed agreement files'}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,application/pdf"
                    onChange={(e) => handleFileUpload(e, setAdvanceSettleAttachments)}
                    className="hidden"
                  />
                </label>
                {advanceSettleAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {advanceSettleAttachments.map((a, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-1.5 px-2.5 py-1 bg-purple-50 text-purple-900 rounded-lg text-[11px] font-bold border border-purple-200"
                      >
                        <Paperclip className="h-3 w-3 text-purple-600 shrink-0" />
                        <span className="truncate max-w-[160px] font-medium">{a.name || `مستند ${i + 1}`}</span>
                        <button
                          type="button"
                          onClick={() => setAdvanceSettleAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-purple-400 hover:text-rose-600 p-0.5 cursor-pointer transition"
                          title={isAr ? 'إزالة الملف' : 'Remove file'}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 p-4 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setAdvanceSettleModal({ isOpen: false, settleType: 'cash', workerId: '' })}
                className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleSubmitAdvanceSettle}
                disabled={
                  isSubmittingAdvanceSettle ||
                  (advanceSettleModal.settleType === 'cash' && !isAdvanceDestBank && !isAdvanceBanknoteBalanced) ||
                  (advanceSettleModal.settleType === 'installments' && totalAdvanceInstallmentsSum > advanceOutstandingBalance)
                }
                className="px-5 py-2 bg-purple-600 hover:bg-purple-500 font-bold rounded-xl text-white shadow-md cursor-pointer disabled:opacity-50"
              >
                {isSubmittingAdvanceSettle
                  ? (isAr ? 'جاري المعالجة...' : 'Processing...')
                  : (isAr ? 'اعتماد التسوية' : 'Confirm Settlement')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* 7. STATEMENT OF CUSTODY HISTORY MODAL                                     */}
      {/* ========================================================================= */}
      {selectedRecord && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            <div className="bg-slate-900 px-6 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3
                  className="text-sm font-extrabold"
                  title={isAr ? 'سجل الحركات التاريخية والتسويات والخصومات المجدولة' : 'Historical transactions, settlements and scheduled deductions'}
                >
                  {isAr ? `كشف حساب: ${selectedRecord.workerName}` : `Statement: ${selectedRecord.workerName}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-2.5">
              {(selectedRecord.history || []).length === 0 ? (
                <p className="text-center text-slate-400 py-12 text-xs">
                  {isAr ? 'لا توجد حركات مسجلة' : 'No recorded transactions'}
                </p>
              ) : (
                selectedRecord.history.map((h, i) => (
                  <div key={i} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-slate-900">{h.notes || (isAr ? 'حركة نقدية' : 'Cash Transaction')}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{h.date ? new Date(h.date).toLocaleString(isAr ? 'ar-EG' : 'en-US') : '—'}</span>
                        {h.voucherId && (
                          <>
                            <span>•</span>
                            <CopyableCode code={h.voucherId} prefix={isAr ? 'سند:' : 'Ref:'} />
                          </>
                        )}
                        {h.payrollMonth ? <span>• {isAr ? 'شهر الراتب:' : 'Month:'} {h.payrollMonth}</span> : null}
                        {h.installmentCount ? <span>• {h.installmentCount} {isAr ? 'أقساط' : 'installments'}</span> : null}
                      </div>

                      {/* Itemized expenses preview if present */}
                      {h.items && h.items.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {h.items.map((it, idx) => (
                            <div key={idx} className="text-[11px] text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200 flex items-center justify-between">
                              <span>{it.title} {it.invoiceNumber ? `(${it.invoiceNumber})` : ''}</span>
                              <span className="font-mono font-bold">{Number(it.amount).toLocaleString()} ج.م</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Attachments preview if present in history record */}
                      {h.attachments && h.attachments.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {h.attachments.map((att, attIdx) => {
                            const attName = typeof att === 'string' ? `مستند ${attIdx + 1}` : (att.name || `مستند ${attIdx + 1}`);
                            return (
                              <button
                                key={attIdx}
                                type="button"
                                onClick={() => setSelectedAttachmentForView(att)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50 text-[10px] text-slate-700 rounded-md font-medium transition cursor-pointer"
                                title={attName}
                              >
                                <Paperclip className="h-3 w-3 text-slate-400" />
                                <span className="truncate max-w-[120px]">{attName}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className={isAr ? 'sm:text-left text-right' : 'sm:text-right text-left'}>
                      <span className={`font-mono font-black text-sm ${
                        h.type?.includes('issue') ? 'text-amber-700' : 'text-emerald-700'
                      }`}>
                        {h.type?.includes('issue') ? `+${h.amount.toLocaleString()}` : `-${h.amount.toLocaleString()}`} {isAr ? 'ج.م' : 'EGP'}
                      </span>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {isAr ? 'الرصيد بعدها:' : 'Balance After:'} {h.custodyBalanceAfter !== undefined ? `${h.custodyBalanceAfter.toLocaleString()} ج.م` : '—'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer text-xs"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Attachment Fullscreen Viewer Modal */}
      {selectedAttachmentForView && (
        <AttachmentViewerModal
          attachment={selectedAttachmentForView}
          isOpen={Boolean(selectedAttachmentForView)}
          onClose={() => setSelectedAttachmentForView(null)}
        />
      )}

      {/* Custody/Advance Acknowledgment Printable Slip Modal */}
      {(isPrintingAck || Boolean(activePrintDocument)) && (
        <CustodyAcknowledgmentPrintSlip
          documentData={activePrintDocument || printDataForAck}
          onClose={() => {
            setIsPrintingAck(false);
            setActivePrintDocument(null);
          }}
          onPrintCompleted={() => {
            setHasPrinted(true);
            setActivePrintDocument(null);
          }}
        />
      )}

      {/* Edit Custody or Advance Modal */}
      {editModal.isOpen && (
        <EditCustodyModal
          item={editModal.item}
          isOpen={editModal.isOpen}
          onClose={() => setEditModal({ isOpen: false, item: null })}
          currentUser={currentUser}
          workersList={workersList}
          onSuccess={() => {
            setActionAlert({
              type: 'success',
              text: isAr
                ? 'تم حفظ التعديلات وتوثيق سجل المراجعة'
                : 'Record updated with audit trail'
            });
          }}
        />
      )}
    </div>
  );
}

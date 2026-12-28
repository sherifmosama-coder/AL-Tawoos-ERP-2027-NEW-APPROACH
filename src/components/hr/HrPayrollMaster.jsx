import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Wallet,
  Calendar,
  Landmark,
  Calculator,
  Save,
  CheckCircle2,
  Banknote,
  RotateCcw,
  Pencil,
  Search,
  Printer,
  Download,
  History,
  ShieldAlert,
  SlidersHorizontal,
  TrendingUp,
  Plus,
  Trash2,
  Check,
  X,
  Link2,
  Eye,
  Layers,
  SplitSquareHorizontal,
  CreditCard,
  ExternalLink,
  User,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import PayrollChipsPickerModal from './PayrollChipsPickerModal';
import PayrollEmployeeDetailsModal from './PayrollEmployeeDetailsModal';
import PayrollSlipPrintModal from './PayrollSlipPrintModal';
import EmployeeProfileModal from './EmployeeProfileModal';
import FilterToggleButton from '../FilterToggleButton';
import { db, functions } from '../../firebase';
import { canAccessAction } from '../../config/appArchitecture';
import { useNotification } from '../../context/NotificationContext';
import {
  createActionRequired,
  completeActionRequired,
  dispatchWorkflowEvent,
} from '../../utils/notificationEngine';
import FolderTabs from '../FolderTabs';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import ResponsiveModal from '../ResponsiveModal';
import SearchableSelect from '../SearchableSelect';
import {
  DEFAULT_HR_CONFIG,
  normalizeHrConfig,
} from '../../utils/hrDrop2And3Helpers';
import {
  HR_EXPENSE_BUCKETS,
  HR_EXPENSE_BUCKETS_MAP,
  normalizeSalaryStructure,
  normalizeContinuousSalaryHistory,
  summarizeAllowanceItems,
  computeMonthlyGrossSalary,
  computeEmployeePayrollLine,
  summarizePayrollLines,
} from '../../utils/hrPayrollHelpers';
import { getTodayIsoDate } from '../../utils/hrHelpers';
import { getAccountDisplayName } from '../../utils/bankEngine';

function getInitialSubTab() {
  if (typeof window === 'undefined') return 'run';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const sp = new URLSearchParams(hash.slice(qIdx + 1));
    const st = sp.get('subTab');
    if (['structures', 'run', 'bank', 'installments'].includes(st)) return st;
  }
  return 'run';
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function HrPayrollMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );
  const dirArrow = isAr ? '←' : '→';
  const canManageSalaries =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canManageSalaries', currentUser);
  const canApproveSalaries =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canApproveSalaries', currentUser);
  const canRunPayroll =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canRunPayroll', currentUser);
  const canApprovePayroll =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canApprovePayroll', currentUser);
  const canDisbursePayroll =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canDisbursePayroll', currentUser);
  const canReversePayroll =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canReversePayroll', currentUser);
  const canExportBankSheet =
    isGeneralAdmin || canAccessAction(permissions, 'hr_payroll', 'canExportBankSheet', currentUser);
  const canViewBankDetails =
    isGeneralAdmin || canAccessAction(permissions, 'employees', 'canViewBankDetails', currentUser);
  const canManageAttendance =
    isGeneralAdmin || canAccessAction(permissions, 'hr_attendance', 'canManageAttendance', currentUser);
  const canManageAdjustments =
    isGeneralAdmin || canAccessAction(permissions, 'hr_attendance', 'canManageAdjustments', currentUser);
  const canViewFinanceCustodies =
    isGeneralAdmin ||
    permissions?.modules?.custodies_advances === true ||
    permissions?.custodies_advances === true;

  // Loans & Installments subtab state (read-only)
  const [ssotAdvances, setSsotAdvances] = useState([]);
  const [instFiltersOpen, setInstFiltersOpen] = useState(false);
  const [instSearch, setInstSearch] = useState('');
  const [instDeptFilter, setInstDeptFilter] = useState('all');
  const [instStatusFilter, setInstStatusFilter] = useState('all'); // 'all' | 'scheduled' | 'deducted'
  const [instMonthFilter, setInstMonthFilter] = useState('');
  const [expandedInstEmpIds, setExpandedInstEmpIds] = useState(() => new Set());
  const [profileEmp, setProfileEmp] = useState(null);

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [monthKey, setMonthKey] = useState(() => getTodayIsoDate().slice(0, 7));
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [collarFilter, setCollarFilter] = useState('all');
  const [bucketFilter, setBucketFilter] = useState('all');
  const [payMethodFilter, setPayMethodFilter] = useState('all');

  // Payroll Run tab filter & grouping state (collapsed by default)
  const [runFiltersOpen, setRunFiltersOpen] = useState(false);
  const [runSearch, setRunSearch] = useState('');
  const [runGroupBy, setRunGroupBy] = useState('payment_channel'); // 'payment_channel' | 'department' | 'expense_bucket' | 'collar' | 'none'
  const [runDeptFilter, setRunDeptFilter] = useState('all');
  const [runBucketFilter, setRunBucketFilter] = useState('all');
  const [runCollarFilter, setRunCollarFilter] = useState('all');
  const [runChannelFilter, setRunChannelFilter] = useState('all');
  const [detailsEmpId, setDetailsEmpId] = useState('');
  const [monthChips, setMonthChips] = useState([]);
  const [inlineConfirm, setInlineConfirm] = useState(null); // { kind: 'approve'|'reverse', scope: 'employee'|'group'|'all', key, employeeIds, label, reason }
  const [departments, setDepartments] = useState([]);
  const [inlineDrafts, setInlineDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [employees, setEmployees] = useState([]);
  const [insuranceRecords, setInsuranceRecords] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [salaryAdjustments, setSalaryAdjustments] = useState([]);
  const [salaryChangeRequests, setSalaryChangeRequests] = useState([]);
  const [custodyLedgers, setCustodyLedgers] = useState({});
  const [payrollRuns, setPayrollRuns] = useState([]);
  const [cashSafes, setCashSafes] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);

  // Draft editing state
  const [draftLines, setDraftLines] = useState([]);
  const [draftOverrides, setDraftOverrides] = useState({});
  const [isTaxOfficial, setIsTaxOfficial] = useState(false);

  // Modals
  const [salaryModal, setSalaryModal] = useState(null);
  const [historyModal, setHistoryModal] = useState(null);
  const [batchAdjModal, setBatchAdjModal] = useState(null);
  const [disburseModal, setDisburseModal] = useState(null);
  const [chipsModal, setChipsModal] = useState(null); // { mode: 'disburse' | 'link_existing', channel: 'cash' | 'bank' }
  const [reverseModal, setReverseModal] = useState(null);
  const [payslipModal, setPayslipModal] = useState(null);

  useEffect(() => {
    const onHash = () => setSubTab(getInitialSubTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const uCfg = onSnapshot(doc(db, 'system_config', 'hr_config'), (s) => {
      setHrConfig(normalizeHrConfig(s.exists() ? s.data() || {} : DEFAULT_HR_CONFIG));
    }, () => {});
    const uEmp = onSnapshot(collection(db, 'employees'), (s) => {
      setEmployees(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
      setLoading(false);
    }, () => setLoading(false));
    const uIns = onSnapshot(collection(db, 'hr_insurance_records'), (s) => {
      setInsuranceRecords(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uAtt = onSnapshot(collection(db, 'hr_attendance_logs'), (s) => {
      setAttendanceLogs(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uLv = onSnapshot(collection(db, 'hr_leave_requests'), (s) => {
      setLeaveRequests(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uAdj = onSnapshot(collection(db, 'hr_salary_adjustments'), (s) => {
      setSalaryAdjustments(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uSalReq = onSnapshot(collection(db, 'hr_salary_change_requests'), (s) => {
      setSalaryChangeRequests(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uCust = onSnapshot(collection(db, 'custody_ledger'), (s) => {
      const map = {};
      s.docs.forEach((d) => {
        map[d.id] = { id: d.id, ...(d.data() || {}) };
      });
      setCustodyLedgers(map);
    }, () => {});
    const uPay = onSnapshot(collection(db, 'hr_payroll_runs'), (s) => {
      setPayrollRuns(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uSafe = onSnapshot(collection(db, 'cash_safes'), (s) => {
      setCashSafes(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uBank = onSnapshot(collection(db, 'corporate_banks'), (s) => {
      setBankAccounts(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uDepts = onSnapshot(collection(db, 'departments'), (s) => {
      setDepartments(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    const uAdvs = onSnapshot(collection(db, 'custodies_and_advances'), (s) => {
      setSsotAdvances(
        s.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((a) => a.type === 'salary_advance' && !String(a.id || '').startsWith('PLAN-') && a.status !== 'reversed')
      );
    }, () => {});

    return () => {
      uCfg(); uEmp(); uIns(); uAtt(); uLv(); uAdj(); uSalReq(); uCust(); uPay(); uSafe(); uBank(); uDepts(); uAdvs();
    };
  }, []);

  const departmentsMap = useMemo(() => {
    const map = {};
    departments.forEach((d) => {
      map[d.id] = d;
    });
    return map;
  }, [departments]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status !== 'inactive' && e.isActive !== false),
    [employees]
  );

  const currentRun = useMemo(
    () => payrollRuns.find((r) => r.id === `PAY-${monthKey}` || r.monthKey === monthKey) || null,
    [payrollRuns, monthKey]
  );

  // Live subscription to employee payroll chips for this month
  useEffect(() => {
    const q = query(collection(db, 'hr_payroll_chips'), where('runId', '==', `PAY-${monthKey}`));
    const unsub = onSnapshot(
      q,
      (s) => setMonthChips(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setMonthChips([])
    );
    return () => unsub();
  }, [monthKey]);

  const paidChipEmpIds = useMemo(() => {
    const set = new Set();
    monthChips.forEach((c) => {
      if (String(c.status || '').toLowerCase() === 'paid' && c.employeeId) {
        set.add(String(c.employeeId));
      }
    });
    return set;
  }, [monthChips]);

  const getLineStatus = (line) => {
    const empId = String(line?.employeeId || '');
    if (paidChipEmpIds.has(empId) || String(line?.lineStatus || '').toLowerCase() === 'paid') {
      return 'paid';
    }
    const ls = String(line?.lineStatus || '').toLowerCase();
    if (ls === 'draft' || ls === 'approved') return ls;
    if (!currentRun) return 'draft';
    const rs = String(currentRun.status || 'draft').toLowerCase();
    if (rs === 'draft' || rs === 'reversed') return 'draft';
    if (rs === 'paid') return 'paid';
    return 'approved';
  };

  // Hydrate draftLines when switching months or when a saved run updates
  useEffect(() => {
    if (currentRun && Array.isArray(currentRun.lines)) {
      setDraftLines(currentRun.lines);
      setIsTaxOfficial(Boolean(currentRun.isTaxOfficial));
      const nextOv = {};
      currentRun.lines.forEach((l) => {
        nextOv[l.employeeId] = {
          bonusAdjustment: l.bonusAdjustment || 0,
          otherDeductions: l.otherDeductions || 0,
          loanDeduction: l.loanDeduction || 0,
          paymentMethod: l.paymentMethod,
          bankPayAmount: l.bankPayAmount,
          cashPayAmount: l.cashPayAmount,
          notes: l.notes || '',
        };
      });
      setDraftOverrides(nextOv);
    } else {
      setDraftLines([]);
      setDraftOverrides({});
    }
  }, [monthKey, currentRun?.id, currentRun?.updatedAt]);

  const runIsLocked = Boolean(currentRun && ['approved', 'partially_paid', 'paid'].includes(currentRun.status));

  // Auto-recalculate ONLY draft lines live (never overwrite already approved/paid lines)
  useEffect(() => {
    if (runIsLocked || draftLines.length === 0 || activeEmployees.length === 0) return;
    setDraftLines((prev) =>
      prev.map((line) => {
        const ls = String(line?.lineStatus || '').toLowerCase();
        if (ls === 'approved' || ls === 'paid') return line;
        const emp = activeEmployees.find((e) => e.id === line.employeeId);
        if (!emp) return line;
        const calc = computeEmployeePayrollLine({
          employee: emp,
          hrConfig,
          socialInsuranceRecords: insuranceRecords,
          attendanceLogs,
          leaveRequests,
          salaryAdjustments,
          custodyLedgerDoc: custodyLedgers[`CUST-${emp.id}`] || null,
          monthKey,
          overrides: draftOverrides[emp.id] || {},
        });
        return { ...calc, lineStatus: 'draft' };
      })
    );
  }, [activeEmployees, attendanceLogs, salaryAdjustments, leaveRequests, insuranceRecords, hrConfig, custodyLedgers, runIsLocked, monthKey]);

  const handleAutoCalculate = () => {
    const lockedByEmp = new Map();
    if (currentRun && currentRun.status === 'partially_approved') {
      (Array.isArray(currentRun.lines) ? currentRun.lines : []).forEach((l) => {
        const ls = String(l?.lineStatus || '').toLowerCase();
        if (ls === 'approved' || ls === 'paid') lockedByEmp.set(String(l.employeeId), l);
      });
    }
    const computed = activeEmployees
      .map((emp) => {
        if (lockedByEmp.has(String(emp.id))) return lockedByEmp.get(String(emp.id));
        const calc = computeEmployeePayrollLine({
          employee: emp,
          hrConfig,
          socialInsuranceRecords: insuranceRecords,
          attendanceLogs,
          leaveRequests,
          salaryAdjustments,
          custodyLedgerDoc: custodyLedgers[`CUST-${emp.id}`] || null,
          monthKey,
          overrides: draftOverrides[emp.id] || {},
        });
        return { ...calc, lineStatus: 'draft' };
      })
      .sort((a, b) => String(a.employeeNameAr).localeCompare(String(b.employeeNameAr)));
    setDraftLines(computed);
    toast.info(
      isAr
        ? `تم احتساب رواتب ${computed.length} موظف لشهر ${monthKey}.`
        : `Calculated payroll for ${computed.length} employees (${monthKey}).`
    );
  };

  const patchLineOverrides = (empId, patch) => {
    const emp = activeEmployees.find((e) => e.id === empId);
    if (!emp) return;
    const existingLine = draftLines.find((l) => l.employeeId === empId);
    if (existingLine && getLineStatus(existingLine) !== 'draft') return;
    const nextOv = {
      ...(draftOverrides[empId] || {}),
      ...patch,
    };
    setDraftOverrides((prev) => ({ ...prev, [empId]: nextOv }));
    const recalc = computeEmployeePayrollLine({
      employee: emp,
      hrConfig,
      socialInsuranceRecords: insuranceRecords,
      attendanceLogs,
      leaveRequests,
      salaryAdjustments,
      custodyLedgerDoc: custodyLedgers[`CUST-${empId}`] || null,
      monthKey,
      overrides: nextOv,
    });
    setDraftLines((prev) => prev.map((l) => (l.employeeId === empId ? { ...recalc, lineStatus: 'draft' } : l)));
  };

  const displayedLines = runIsLocked ? currentRun?.lines || [] : draftLines;
  const runTotals = useMemo(() => summarizePayrollLines(displayedLines), [displayedLines]);
  const draftEmpIdsAll = useMemo(
    () => displayedLines.filter((l) => getLineStatus(l) === 'draft').map((l) => String(l.employeeId)),
    [displayedLines, paidChipEmpIds, currentRun?.status]
  );
  const reversibleEmpIdsAll = useMemo(
    () => displayedLines.filter((l) => getLineStatus(l) === 'approved' && !paidChipEmpIds.has(String(l.employeeId))).map((l) => String(l.employeeId)),
    [displayedLines, paidChipEmpIds, currentRun?.status]
  );

  // ---------- SALARY STRUCTURES ----------
  const filteredStructureEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeEmployees.filter((e) => {
      if (!q) return true;
      return (
        String(e.nameAr || '').toLowerCase().includes(q) ||
        String(e.nameEn || '').toLowerCase().includes(q) ||
        String(e.employeeCode || '').toLowerCase().includes(q)
      );
    });
  }, [activeEmployees, search]);

  const structureKpis = useMemo(() => {
    let configured = 0;
    let totalBase = 0;
    let totalGross = 0;
    activeEmployees.forEach((e) => {
      const s = normalizeSalaryStructure(e?.hrProfile?.salaryStructure);
      const g = computeMonthlyGrossSalary(s);
      if (g > 0) configured += 1;
      totalBase += s.baseSalary;
      totalGross += g;
    });
    return { configured, totalBase, totalGross };
  }, [activeEmployees]);

  const pendingSalaryRequests = useMemo(
    () =>
      salaryChangeRequests
        .filter((r) => r.status === 'pending')
        .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || ''))),
    [salaryChangeRequests]
  );

  const getInlineDraft = (emp) => {
    if (inlineDrafts[emp.id]) return inlineDrafts[emp.id];
    const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
    return {
      baseSalary: s.baseSalary,
      allowanceItems: s.allowanceItems || [],
      expenseBucket: s.expenseBucket,
      paymentMethod: emp?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
      effectiveDate: s.effectiveDate || getTodayIsoDate(),
    };
  };

  const patchInlineDraft = (emp, patch) => {
    const base = getInlineDraft(emp);
    setInlineDrafts((prev) => ({ ...prev, [emp.id]: { ...base, ...patch } }));
  };

  const saveInlineRow = async (emp) => {
    const draft = inlineDrafts[emp.id];
    if (!draft) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveSalaryStructure');
      const res = await fn({
        employeeId: emp.id,
        salaryStructure: {
          baseSalary: Number(draft.baseSalary) || 0,
          allowanceItems: draft.allowanceItems || [],
          expenseBucket: draft.expenseBucket,
          effectiveDate: draft.effectiveDate || getTodayIsoDate(),
        },
        paymentMethod: draft.paymentMethod,
        reason: isAr ? 'تعديل مباشر من جدول هياكل الرواتب' : 'Inline edit from Salary Structures',
        currentUser,
      });
      setInlineDrafts((prev) => {
        const next = { ...prev };
        delete next[emp.id];
        return next;
      });
      if (res?.data?.pendingApproval) {
        toast.info(
          isAr
            ? 'تم إرسال التعديل للمراجعة واعتماد الإدارة العامة.'
            : 'Sent for General Admin approval.'
        );
      } else {
        toast.success(isAr ? 'تم حفظ هيكل الراتب.' : 'Salary structure saved.');
      }
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل الحفظ.' : 'Failed to save.'));
    } finally {
      setBusy(false);
    }
  };

  const openBatchAdjModal = () => {
    setBatchAdjModal({
      employeeIds: [],
      baseMode: 'percent', // 'percent' | 'fixed_add' | 'set'
      baseValue: '',
      alwMode: 'none', // 'none' | 'percent' | 'fixed_add'
      alwValue: '',
      effectiveDate: getTodayIsoDate(),
      reason: '',
    });
  };

  const computeBatchPreviewRows = () => {
    if (!batchAdjModal) return [];
    const bv = Number(batchAdjModal.baseValue) || 0;
    const av = Number(batchAdjModal.alwValue) || 0;
    return batchAdjModal.employeeIds.map((id) => {
      const emp = activeEmployees.find((e) => e.id === id);
      if (!emp) return null;
      const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
      let newBase = s.baseSalary;
      if (batchAdjModal.baseMode === 'percent') newBase = Math.round(s.baseSalary * (1 + bv / 100) * 100) / 100;
      else if (batchAdjModal.baseMode === 'fixed_add') newBase = Math.max(0, Math.round((s.baseSalary + bv) * 100) / 100);
      else if (batchAdjModal.baseMode === 'set') newBase = Math.max(0, Math.round(bv * 100) / 100);

      const newAllowanceItems = (s.allowanceItems || []).map((it) => {
        let amt = Number(it.amount) || 0;
        if (batchAdjModal.alwMode === 'percent') amt = Math.round(amt * (1 + av / 100) * 100) / 100;
        else if (batchAdjModal.alwMode === 'fixed_add') amt = Math.max(0, Math.round((amt + av) * 100) / 100);
        return { ...it, amount: amt };
      });
      const prevAlw = summarizeAllowanceItems(s.allowanceItems);
      const nextAlw = summarizeAllowanceItems(newAllowanceItems);
      return {
        employeeId: emp.id,
        name: isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr,
        code: emp.employeeCode || emp.id,
        expenseBucket: s.expenseBucket,
        paymentMethod: emp?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
        prevBase: s.baseSalary,
        newBase,
        prevAlw,
        nextAlw,
        newAllowanceItems,
      };
    }).filter(Boolean);
  };

  const submitBatchAdj = async () => {
    if (!batchAdjModal || batchAdjModal.employeeIds.length === 0) {
      toast.error(isAr ? 'اختر موظفاً واحداً على الأقل.' : 'Select at least one employee.');
      return;
    }
    if (!batchAdjModal.effectiveDate) {
      toast.error(isAr ? 'تاريخ السريان إلزامي.' : 'Effective date is required.');
      return;
    }
    if (!String(batchAdjModal.reason || '').trim()) {
      toast.error(isAr ? 'سبب التعديل إلزامي.' : 'Reason is mandatory.');
      return;
    }
    const items = computeBatchPreviewRows();
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrBatchAdjustSalaryStructures');
      const res = await fn({
        items,
        effectiveDate: batchAdjModal.effectiveDate,
        reason: String(batchAdjModal.reason).trim(),
        currentUser,
      });
      if (res?.data?.pendingApproval) {
        toast.info(
          isAr
            ? `تم إرسال تعديل جماعي لـ ${res?.data?.count || items.length} موظف لاعتماد الإدارة العامة.`
            : `Batch adjustment for ${res?.data?.count || items.length} employee(s) sent for General Admin approval.`
        );
      } else {
        toast.success(
          isAr
            ? `تم تطبيق التعديل الجماعي على ${res?.data?.count || items.length} موظف.`
            : `Applied batch adjustment to ${res?.data?.count || items.length} employee(s).`
        );
      }
      setBatchAdjModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل التعديل الجماعي.' : 'Batch adjustment failed.'));
    } finally {
      setBusy(false);
    }
  };

  const decideSalaryRequest = async (requestId, decision) => {
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrDecideSalaryChangeRequest');
      await fn({ requestId, decision, currentUser });
      toast.success(
        decision === 'approved'
          ? (isAr ? 'تم اعتماد وتطبيق تعديل الراتب.' : 'Salary change approved & applied.')
          : (isAr ? 'تم رفض طلب التعديل.' : 'Salary change request rejected.')
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل تنفيذ القرار.' : 'Decision failed.'));
    } finally {
      setBusy(false);
    }
  };

  const openSalaryModal = (emp) => {
    const draft = getInlineDraft(emp);
    const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
    setSalaryModal({
      employee: emp,
      baseSalary: draft.baseSalary,
      allowanceItems: (draft.allowanceItems || []).map((it) => ({ ...it })),
      expenseBucket: draft.expenseBucket,
      paymentMethod: draft.paymentMethod,
      contractArticles: s.contractArticles,
      effectiveDate: draft.effectiveDate || getTodayIsoDate(),
      reason: '',
      history: normalizeContinuousSalaryHistory(emp?.hrProfile?.salaryHistory),
    });
  };

  const saveSalaryStructure = async () => {
    if (!salaryModal?.employee) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveSalaryStructure');
      const res = await fn({
        employeeId: salaryModal.employee.id,
        salaryStructure: {
          baseSalary: Number(salaryModal.baseSalary) || 0,
          allowanceItems: (salaryModal.allowanceItems || []).filter((it) => Number(it.amount) > 0 || String(it.label || '').trim()),
          expenseBucket: salaryModal.expenseBucket,
          contractArticles: salaryModal.contractArticles,
          effectiveDate: salaryModal.effectiveDate,
        },
        paymentMethod: salaryModal.paymentMethod,
        reason: salaryModal.reason,
        currentUser,
      });
      if (res?.data?.pendingApproval) {
        toast.info(isAr ? 'تم إرسال التعديل لاعتماد الإدارة العامة.' : 'Sent for General Admin approval.');
      } else {
        toast.success(isAr ? 'تم حفظ هيكل الراتب وتحديث التاريخ المستمر.' : 'Salary structure updated & history closed.');
      }
      setSalaryModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ هيكل الراتب.' : 'Failed to save salary structure.'));
    } finally {
      setBusy(false);
    }
  };

  // ---------- PAYROLL ACTIONS ----------
  const handleSaveDraft = async () => {
    if (draftLines.length === 0) {
      toast.error(isAr ? 'اضغط "احتساب تلقائي" أولاً.' : 'Run Auto-Calculate first.');
      return;
    }
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrSavePayrollDraft');
      const res = await fn({ monthKey, lines: draftLines, isTaxOfficial, currentUser });
      const savedRun = res?.data?.run;
      if (savedRun) {
        await createActionRequired({
          actionType: 'hr_payroll_pending_approval',
          docId: savedRun.id,
          docNumber: savedRun.id,
          title: `مسير رواتب بانتظار الاعتماد (${monthKey})`,
          titleEn: `Payroll Run Pending Approval (${monthKey})`,
          message: `الصافي: ${fmtMoney(savedRun.totals?.totalNetPay)} EGP (${savedRun.totals?.employeeCount} موظف)`,
          messageEn: `Net: ${fmtMoney(savedRun.totals?.totalNetPay)} EGP (${savedRun.totals?.employeeCount} employees)`,
          targetModule: 'hr',
          targetTab: 'hr_payroll',
          subTab: 'run',
          highlightId: savedRun.id,
          targetRoles: ['general_admin'],
          includeGeneralAdmins: true,
          createdBy: currentUser?.id || 'system',
          createdByName: currentUser?.nameAr || currentUser?.name || 'System',
        }).catch(() => {});
      }
      toast.success(isAr ? 'تم حفظ مسودة مسير الرواتب.' : 'Payroll draft saved.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ المسودة.' : 'Failed to save draft.'));
    } finally {
      setBusy(false);
    }
  };

  const executeInlineConfirm = async () => {
    if (!inlineConfirm) return;
    const targetIds = Array.isArray(inlineConfirm.employeeIds) ? inlineConfirm.employeeIds : [];
    if (targetIds.length === 0) return;
    setBusy(true);
    try {
      const runId = `PAY-${monthKey}`;
      if (inlineConfirm.kind === 'approve') {
        // Ensure latest draft lines are persisted before approving
        if (!currentRun || !runIsLocked) {
          const saveFn = httpsCallable(functions, 'hrSavePayrollDraft');
          await saveFn({ monthKey, lines: draftLines, isTaxOfficial, currentUser });
        }
        const fn = httpsCallable(functions, 'hrApprovePayrollRun');
        const res = await fn({ runId, employeeIds: targetIds, currentUser });
        const jeId = res?.data?.journalEntryId || '';
        if (res?.data?.run?.status === 'approved') {
          await completeActionRequired({
            actionType: 'hr_payroll_pending_approval',
            docId: runId,
            completedBy: currentUser?.id || 'system',
            completedByName: currentUser?.nameAr || currentUser?.name || 'System',
            resolutionNote: `Approved & posted ${jeId}`,
          }).catch(() => {});
        }
        toast.success(
          isAr
            ? `تم اعتماد ${targetIds.length} موظف وترحيل ${jeId}`
            : `Approved ${targetIds.length} employee(s) & posted ${jeId}`
        );
      } else {
        const fn = httpsCallable(functions, 'hrReversePayrollRun');
        const res = await fn({
          runId,
          employeeIds: targetIds,
          reason: String(inlineConfirm.reason || '').trim(),
          currentUser,
        });
        toast.success(
          isAr
            ? `تم عكس ${targetIds.length} موظف وترحيل ${res?.data?.reversalJeId || 'القيد العكسي'}`
            : `Reversed ${targetIds.length} employee(s) (${res?.data?.reversalJeId || 'JE'})`
        );
      }
      setInlineConfirm(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل تنفيذ العملية.' : 'Operation failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleApproveRun = async () => {
    if (!currentRun || currentRun.status !== 'draft') {
      toast.error(isAr ? 'احفظ المسودة أولاً قبل الاعتماد.' : 'Save the draft before approving.');
      return;
    }
    const ok = await showConfirm({
      variant: 'primary',
      title: isAr ? 'اعتماد مسير الرواتب' : 'Approve Payroll Run',
      message: isAr
        ? `سيتم ترحيل قيد استحقاق متوازن JE-PAY-${monthKey} وخصم أقساط السلف من العهد. هل تريد المتابعة؟`
        : `This posts balanced accrual entry JE-PAY-${monthKey} and deducts staff loans from custody ledgers. Proceed?`,
      confirmText: isAr ? 'اعتماد وترحيل' : 'Approve & Post GL',
    });
    if (!ok) return;

    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrApprovePayrollRun');
      const res = await fn({ runId: currentRun.id, currentUser });
      await completeActionRequired({
        actionType: 'hr_payroll_pending_approval',
        docId: currentRun.id,
        completedBy: currentUser?.id || 'system',
        completedByName: currentUser?.nameAr || currentUser?.name || 'System',
        resolutionNote: `Approved & posted ${res?.data?.journalEntryId}`,
      }).catch(() => {});
      await dispatchWorkflowEvent({
        eventKey: 'hr_payroll_approved',
        docId: currentRun.id,
        docNumber: currentRun.id,
        titleAr: `تم اعتماد مسير رواتب ${monthKey}`,
        titleEn: `Payroll Approved (${monthKey})`,
        messageAr: `تم ترحيل ${res?.data?.journalEntryId} بقيمة صافية ${fmtMoney(runTotals.totalNetPay)}`,
        messageEn: `Posted ${res?.data?.journalEntryId} (Net ${fmtMoney(runTotals.totalNetPay)})`,
        targetModule: 'hr',
        targetTab: 'hr_payroll',
        highlightId: currentRun.id,
      }).catch(() => {});
      toast.success(isAr ? `تم الاعتماد وترحيل ${res?.data?.journalEntryId}` : `Approved & posted ${res?.data?.journalEntryId}`);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل اعتماد مسير الرواتب.' : 'Failed to approve payroll.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmDisburse = async () => {
    if (!disburseModal || !currentRun) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrDisbursePayrollRun');
      const res = await fn({
        runId: currentRun.id,
        channel: disburseModal.channel,
        safeId: disburseModal.safeId,
        bankAccountId: disburseModal.bankAccountId,
        paymentDate: disburseModal.paymentDate,
        referenceNumber: disburseModal.referenceNumber,
        currentUser,
      });
      toast.success(
        isAr
          ? `تم الصرف بنجاح (${res?.data?.refId})`
          : `Disbursed successfully (${res?.data?.refId})`
      );
      setDisburseModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل الصرف.' : 'Disbursement failed.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmReverse = async () => {
    if (!reverseModal || !currentRun) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrReversePayrollRun');
      const res = await fn({ runId: currentRun.id, reason: reverseModal.reason, currentUser });
      toast.success(
        isAr
          ? `تم عكس المسير وترحيل ${res?.data?.reversalJeId || 'القيد العكسي'}`
          : `Payroll reversed (${res?.data?.reversalJeId || 'JE'})`
      );
      setReverseModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل العكس.' : 'Reversal failed.'));
    } finally {
      setBusy(false);
    }
  };

  // ---------- BANK TRANSFER REVIEW (includes split employees with bankPayAmount > 0) ----------
  const bankTransferRows = useMemo(() => {
    if (displayedLines.length > 0) {
      return displayedLines
        .map((line) => {
          const emp = activeEmployees.find((e) => e.id === line.employeeId) || {};
          const bankAmt =
            line.bankPayAmount !== undefined
              ? Number(line.bankPayAmount || 0)
              : line.paymentMethod === 'bank_transfer'
              ? Number(line.netPay || 0)
              : 0;
          if (bankAmt <= 0) return null;
          return { emp, line, bankAmt };
        })
        .filter(Boolean);
    }
    return activeEmployees
      .filter((e) => e?.hrProfile?.paymentMethod === 'bank_transfer')
      .map((emp) => ({ emp, line: null, bankAmt: 0 }));
  }, [displayedLines, activeEmployees]);

  const bankTransferEmployees = useMemo(() => bankTransferRows.map((r) => r.emp), [bankTransferRows]);

  const runActiveFilterCount =
    (runSearch.trim() ? 1 : 0) +
    (runDeptFilter !== 'all' ? 1 : 0) +
    (runBucketFilter !== 'all' ? 1 : 0) +
    (runCollarFilter !== 'all' ? 1 : 0) +
    (runChannelFilter !== 'all' ? 1 : 0) +
    (runGroupBy !== 'payment_channel' ? 1 : 0);

  const filteredRunLines = useMemo(() => {
    const q = runSearch.trim().toLowerCase();
    return displayedLines.filter((l) => {
      const emp = activeEmployees.find((e) => e.id === l.employeeId) || {};
      const collar = String(emp?.hrProfile?.collar || emp?.collar || (emp?.employeeType === 'worker' || emp?.isWorker ? 'basic' : 'pro')).toLowerCase() === 'basic' ? 'basic' : 'pro';
      const cashAmt = l.cashPayAmount !== undefined ? Number(l.cashPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? 0 : Number(l.netPay || 0));
      const bankAmt = l.bankPayAmount !== undefined ? Number(l.bankPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? Number(l.netPay || 0) : 0);
      const effChannel = cashAmt > 0 && bankAmt > 0 ? 'split' : bankAmt > 0 ? 'bank_transfer' : 'cash';

      if (runDeptFilter !== 'all' && String(l.departmentId || '') !== runDeptFilter) return false;
      if (runBucketFilter !== 'all' && String(l.expenseBucket || '') !== runBucketFilter) return false;
      if (runCollarFilter !== 'all' && collar !== runCollarFilter) return false;
      if (runChannelFilter !== 'all' && effChannel !== runChannelFilter) return false;
      if (!q) return true;
      return [l.employeeNameAr, l.employeeNameEn, l.employeeCode, l.employeeId].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
  }, [displayedLines, activeEmployees, runSearch, runDeptFilter, runBucketFilter, runCollarFilter, runChannelFilter]);

  const groupedRunLines = useMemo(() => {
    if (runGroupBy === 'none') {
      return [
        {
          key: 'all',
          label: isAr ? 'جميع الموظفين' : 'All Employees',
          items: filteredRunLines,
        },
      ];
    }
    const map = new Map();
    const order = runGroupBy === 'payment_channel' ? ['bank_transfer', 'cash', 'split'] : null;
    filteredRunLines.forEach((l) => {
      const emp = activeEmployees.find((e) => e.id === l.employeeId) || {};
      const cashAmt = l.cashPayAmount !== undefined ? Number(l.cashPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? 0 : Number(l.netPay || 0));
      const bankAmt = l.bankPayAmount !== undefined ? Number(l.bankPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? Number(l.netPay || 0) : 0);
      const effChannel = cashAmt > 0 && bankAmt > 0 ? 'split' : bankAmt > 0 ? 'bank_transfer' : 'cash';
      let key = 'other';
      let label = isAr ? 'أخرى' : 'Other';
      if (runGroupBy === 'payment_channel') {
        key = effChannel;
        label =
          effChannel === 'bank_transfer'
            ? (isAr ? 'تحويل بنكي' : 'Bank Transfer')
            : effChannel === 'split'
            ? (isAr ? 'مقسّم (نقدي + بنك)' : 'Split (Cash + Bank)')
            : (isAr ? 'نقدي (خزينة)' : 'Cash (Safe)');
      } else if (runGroupBy === 'department') {
        key = l.departmentId || 'unassigned';
        const d = departmentsMap[key] || {};
        label = isAr ? (d.nameAr || d.name || key || 'غير محدد') : (d.nameEn || d.name || key || 'Unassigned');
      } else if (runGroupBy === 'expense_bucket') {
        key = l.expenseBucket || 'cogs_labor';
        const b = HR_EXPENSE_BUCKETS_MAP[key];
        label = b ? `${isAr ? b.labelAr : b.labelEn}` : key;
      } else if (runGroupBy === 'collar') {
        const collar = String(emp?.hrProfile?.collar || emp?.collar || (emp?.employeeType === 'worker' || emp?.isWorker ? 'basic' : 'pro')).toLowerCase() === 'basic' ? 'basic' : 'pro';
        key = collar;
        label = collar === 'basic' ? (isAr ? 'عمال إنتاج (Basic)' : 'Blue Collar (Basic)') : (isAr ? 'موظفون (Pro)' : 'White Collar (Pro)');
      }
      if (!map.has(key)) map.set(key, { key, label, items: [] });
      map.get(key).items.push(l);
    });
    const arr = Array.from(map.values());
    if (order) {
      arr.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    } else {
      arr.sort((a, b) => a.label.localeCompare(b.label));
    }
    return arr;
  }, [filteredRunLines, runGroupBy, activeEmployees, departmentsMap, isAr]);

  const exportBankCsv = () => {
    const header = ['Employee Code', 'Name (AR)', 'Name (EN)', 'Bank Name', 'Branch', 'Account Number', 'IBAN', 'Customer ID', 'Bank Transfer Amount'];
    const rows = bankTransferRows.map(({ emp: e, line, bankAmt }) => {
      const b = e?.hrProfile?.bankAccount || {};
      return [
        e.employeeCode || e.id,
        e.nameAr || '',
        e.nameEn || '',
        b.bankName || '',
        b.branch || '',
        b.accountNumber || '',
        b.iban || '',
        b.customerId || '',
        line ? bankAmt : '',
      ]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(',');
    });
    const csv = `\uFEFF${header.join(',')}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payroll_bank_transfers_${monthKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="p-10 flex justify-center">
        <PeacockLoader size="md" />
      </div>
    );
  }

  return (
    <div className="w-full p-4 sm:p-6 pb-24 md:pb-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900">
            {isAr ? 'الرواتب والأجور' : 'Salaries & Payroll'}
          </h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'هياكل الرواتب، مسير الرواتب التلقائي، الصرف النقدي والبنكي، والترحيل لدليل الحسابات.'
              : 'Salary structures, auto-calculated payroll run, cash/bank disbursement, and GL accrual.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {subTab !== 'structures' && (
            <>
              <input
                type="month"
                dir="ltr"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
              />
              {currentRun && (
                <span className={`px-2.5 py-1 rounded-xl border text-[11px] font-black uppercase ${
                  currentRun.status === 'paid'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : currentRun.status === 'partially_paid'
                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                    : currentRun.status === 'approved'
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : currentRun.status === 'reversed'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}>
                  {currentRun.status === 'partially_paid'
                    ? (isAr ? 'مدفوع جزئياً' : 'PARTIALLY PAID')
                    : currentRun.status}
                  {Number(currentRun.chipCount || 0) > 0 && (
                    <span className="ms-1.5 font-mono opacity-80">
                      ({Number(currentRun.paidChipCount || 0)}/{Number(currentRun.chipCount || 0)})
                    </span>
                  )}
                </span>
              )}
            </>
          )}
          {subTab === 'structures' && canManageSalaries && (
            <button
              type="button"
              onClick={openBatchAdjModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <TrendingUp className="w-4 h-4" />
              <span>{isAr ? 'وضع التعديل الجماعي' : 'Adjustment Mode'}</span>
            </button>
          )}
        </div>
      </div>

      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام الرواتب' : 'Payroll tabs'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'structures', icon: Wallet, label: isAr ? 'هياكل الرواتب' : 'Salary Structures' },
            { id: 'run', icon: Calendar, label: isAr ? 'مسير الرواتب' : 'Payroll Run' },
            { id: 'bank', icon: Landmark, label: isAr ? 'التحويل البنكي' : 'Bank Transfer' },
            { id: 'installments', icon: CreditCard, label: isAr ? 'السلف والأقساط' : 'Installments' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          {/* SALARY STRUCTURES TAB */}
          {subTab === 'structures' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'موظفون بهيكل راتب' : 'Configured Employees'}</div>
                  <div className="text-xl font-black font-mono text-slate-900 mt-0.5">
                    {structureKpis.configured} / {activeEmployees.length}
                  </div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="text-[11px] font-bold text-indigo-700">{isAr ? 'إجمالي الأساسي الشهري' : 'Total Monthly Base'}</div>
                  <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">{fmtMoney(structureKpis.totalBase)}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'إجمالي الأساسي + البدلات الشهرية' : 'Base + Monthly Allow.'}</div>
                  <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">{fmtMoney(structureKpis.totalGross)}</div>
                </div>
              </div>

              {!isGeneralAdmin && canManageSalaries && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-900">
                  {isAr
                    ? 'أي تعديل على هياكل الرواتب يُرسل تلقائياً كطلب معلق لاعتماد الإدارة العامة.'
                    : 'Edits to salary structures are queued as pending requests for General Admin approval.'}
                </div>
              )}

              {pendingSalaryRequests.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 space-y-2">
                  <div className="text-xs font-black text-amber-900">
                    {isAr
                      ? `طلبات تعديل رواتب معلقة (${pendingSalaryRequests.length})`
                      : `Pending Salary Change Requests (${pendingSalaryRequests.length})`}
                  </div>
                  <div className="space-y-2">
                    {pendingSalaryRequests.map((req) => (
                      <div key={req.id} className="rounded-lg bg-white border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-bold text-slate-900">
                            {req.kind === 'batch'
                              ? (isAr ? `تعديل جماعي (${req.items?.length || 0} موظف)` : `Batch adjustment (${req.items?.length || 0} emp)`)
                              : (isAr ? req.items?.[0]?.employeeNameAr : req.items?.[0]?.employeeNameEn)}
                            <span className="ms-2 font-mono text-[10px] text-slate-400">{req.effectiveDate}</span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {req.reason} — {isAr ? 'بواسطة:' : 'By:'} <strong>{req.requestedByName}</strong>
                          </div>
                        </div>
                        {canApproveSalaries && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => decideSalaryRequest(req.id, 'approved')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{isAr ? 'اعتماد' : 'Approve'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => decideSalaryRequest(req.id, 'rejected')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{isAr ? 'رفض' : 'Reject'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Collapsible Filter Bar */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    filtersOpen || search || collarFilter !== 'all' || bucketFilter !== 'all' || payMethodFilter !== 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تصفية' : 'Filters'}</span>
                  {(search ? 1 : 0) + (collarFilter !== 'all' ? 1 : 0) + (bucketFilter !== 'all' ? 1 : 0) + (payMethodFilter !== 'all' ? 1 : 0) > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-brand-500 text-white text-[10px] font-mono">
                      {(search ? 1 : 0) + (collarFilter !== 'all' ? 1 : 0) + (bucketFilter !== 'all' ? 1 : 0) + (payMethodFilter !== 'all' ? 1 : 0)}
                    </span>
                  )}
                </button>
                {filtersOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search name or code...'}
                        className="w-full ps-8 pe-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                      />
                    </div>
                    <select value={collarFilter} onChange={(e) => setCollarFilter(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white">
                      <option value="all">{isAr ? 'كل الفئات' : 'All Categories'}</option>
                      <option value="pro">{isAr ? 'إداري (EMP)' : 'White Collar (EMP)'}</option>
                      <option value="basic">{isAr ? 'فني / إنتاج (WOR)' : 'Blue Collar (WOR)'}</option>
                    </select>
                    <select value={bucketFilter} onChange={(e) => setBucketFilter(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white">
                      <option value="all">{isAr ? 'كل مراكز المصروف' : 'All Expense Buckets'}</option>
                      {HR_EXPENSE_BUCKETS.map((b) => (
                        <option key={b.value} value={b.value}>{isAr ? b.labelAr : b.labelEn}</option>
                      ))}
                    </select>
                    <select value={payMethodFilter} onChange={(e) => setPayMethodFilter(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white">
                      <option value="all">{isAr ? 'كل طرق الصرف' : 'All Payment Methods'}</option>
                      <option value="cash">{isAr ? 'نقدي' : 'Cash'}</option>
                      <option value="bank_transfer">{isAr ? 'تحويل بنكي' : 'Bank Transfer'}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => { setSearch(''); setCollarFilter('all'); setBucketFilter('all'); setPayMethodFilter('all'); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'مسح التصفية' : 'Clear'}
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2.5 px-2.5 text-start">{isAr ? 'حساب المصروف' : 'Bucket'}</th>
                      <th className="py-2.5 px-2.5 text-start">{isAr ? 'الأساسي' : 'Base Salary'}</th>
                      <th className="py-2.5 px-2.5 text-start">{isAr ? 'البدلات (شهري / يومي)' : 'Allowances (Mo / Day)'}</th>
                      <th className="py-2.5 px-2.5 text-start">{isAr ? 'طريقة الصرف' : 'Pay Method'}</th>
                      <th className="py-2.5 px-2.5 text-start">{isAr ? 'ساري من' : 'Effective'}</th>
                      <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStructureEmployees
                      .filter((emp) => {
                        const cat = emp?.hrProfile?.employeeCategory === 'pro' ? 'pro' : 'basic';
                        const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
                        const pm = emp?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';
                        if (collarFilter !== 'all' && cat !== collarFilter) return false;
                        if (bucketFilter !== 'all' && s.expenseBucket !== bucketFilter) return false;
                        if (payMethodFilter !== 'all' && pm !== payMethodFilter) return false;
                        return true;
                      })
                      .map((emp) => {
                        const d = getInlineDraft(emp);
                        const dirty = Boolean(inlineDrafts[emp.id]);
                        const alw = summarizeAllowanceItems(d.allowanceItems);
                        return (
                          <tr key={emp.id} className={dirty ? 'bg-amber-50/50' : 'hover:bg-slate-50/70'}>
                            <td className="py-2 px-3">
                              <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                              <CopyableCode code={emp.employeeCode || emp.id} />
                            </td>
                            <td className="py-2 px-2.5">
                              <select
                                disabled={!canManageSalaries}
                                value={d.expenseBucket}
                                onChange={(e) => patchInlineDraft(emp, { expenseBucket: e.target.value })}
                                className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px] disabled:bg-slate-100"
                              >
                                {HR_EXPENSE_BUCKETS.map((b) => (
                                  <option key={b.value} value={b.value}>{b.value}</option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-2.5">
                              <input
                                type="number"
                                min="0"
                                disabled={!canManageSalaries}
                                value={d.baseSalary}
                                onChange={(e) => patchInlineDraft(emp, { baseSalary: e.target.value })}
                                className="w-24 px-2 py-1 border border-slate-300 rounded-lg font-mono bg-white disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2 px-2.5">
                              <button
                                type="button"
                                onClick={() => openSalaryModal(emp)}
                                className="inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-mono cursor-pointer"
                              >
                                <span className="text-sky-700 font-bold">{fmtMoney(alw.monthlyTotal)}/mo</span>
                                <span className="text-slate-300">|</span>
                                <span className="text-violet-700 font-bold">{fmtMoney(alw.dailyRateTotal)}/d</span>
                              </button>
                            </td>
                            <td className="py-2 px-2.5">
                              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 gap-0.5">
                                <button
                                  type="button"
                                  disabled={!canManageSalaries}
                                  onClick={() => patchInlineDraft(emp, { paymentMethod: 'cash' })}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold transition cursor-pointer disabled:cursor-default ${
                                    d.paymentMethod === 'cash'
                                      ? 'bg-emerald-600 text-white shadow-xs'
                                      : 'text-slate-500 hover:text-slate-700'
                                  }`}
                                >
                                  <Banknote className="w-3 h-3" />
                                  <span>{isAr ? 'نقدي' : 'Cash'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!canManageSalaries}
                                  onClick={() => patchInlineDraft(emp, { paymentMethod: 'bank_transfer' })}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold transition cursor-pointer disabled:cursor-default ${
                                    d.paymentMethod === 'bank_transfer'
                                      ? 'bg-indigo-600 text-white shadow-xs'
                                      : 'text-slate-500 hover:text-slate-700'
                                  }`}
                                >
                                  <Landmark className="w-3 h-3" />
                                  <span>{isAr ? 'بنك' : 'Bank'}</span>
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-2.5">
                              <input
                                type="date"
                                dir="ltr"
                                disabled={!canManageSalaries}
                                value={d.effectiveDate}
                                onChange={(e) => patchInlineDraft(emp, { effectiveDate: e.target.value })}
                                className="px-2 py-1 border border-slate-300 rounded-lg font-mono text-[11px] bg-white disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2 px-3 text-end">
                              <div className="inline-flex items-center gap-1">
                                {dirty && canManageSalaries && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => saveInlineRow(emp)}
                                    title={isGeneralAdmin ? (isAr ? 'حفظ' : 'Save') : (isAr ? 'إرسال للاعتماد' : 'Submit for approval')}
                                    className="p-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white cursor-pointer disabled:opacity-50"
                                  >
                                    <Save className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openSalaryModal(emp)}
                                  title={isAr ? 'تعديل الراتب والبدلات' : 'Edit Salary & Allowances'}
                                  className="p-1.5 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-700 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setHistoryModal({
                                      employee: emp,
                                      history: normalizeContinuousSalaryHistory(emp?.hrProfile?.salaryHistory),
                                    })
                                  }
                                  title={isAr ? 'سجل التدقيق وتاريخ الراتب' : 'Salary History & Audit Trail'}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* PAYROLL RUN TAB */}
          {subTab === 'run' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {!runIsLocked && canRunPayroll && (
                    <button
                      type="button"
                      onClick={handleAutoCalculate}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <Calculator className="w-4 h-4" />
                      <span>{isAr ? 'احتساب تلقائي' : 'Auto-Calculate'}</span>
                    </button>
                  )}
                  {!runIsLocked && canRunPayroll && draftLines.length > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveDraft}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <Save className="w-4 h-4" />
                      <span>{isAr ? 'حفظ المسودة' : 'Save Draft'}</span>
                    </button>
                  )}
                  {draftEmpIdsAll.length > 0 && canApprovePayroll && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setInlineConfirm((prev) =>
                          prev?.scope === 'all' && prev?.kind === 'approve'
                            ? null
                            : {
                                kind: 'approve',
                                scope: 'all',
                                key: 'all_approve',
                                employeeIds: draftEmpIdsAll,
                                label: isAr ? `اعتماد كافة المتبقين (${draftEmpIdsAll.length})` : `Approve All Remaining (${draftEmpIdsAll.length})`,
                                reason: '',
                              }
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isAr ? `اعتماد الكل (${draftEmpIdsAll.length})` : `Approve All (${draftEmpIdsAll.length})`}</span>
                    </button>
                  )}
                  {['partially_approved', 'approved', 'partially_paid'].includes(currentRun?.status) && canDisbursePayroll && (
                    <>
                      <button
                        type="button"
                        onClick={() => setChipsModal({ mode: 'disburse', channel: 'bank', lockChannel: true })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-semibold cursor-pointer transition"
                      >
                        <Landmark className="w-3.5 h-3.5" />
                        <span>{isAr ? 'صرف رواتب البنك' : 'Disburse Bank'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setChipsModal({ mode: 'link_existing', channel: 'cash', lockChannel: false })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer transition"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>{isAr ? 'ربط سند 2020301' : 'Link 2020301 Voucher'}</span>
                      </button>
                    </>
                  )}
                  {reversibleEmpIdsAll.length > 0 && canReversePayroll && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setInlineConfirm((prev) =>
                          prev?.scope === 'all' && prev?.kind === 'reverse'
                            ? null
                            : {
                                kind: 'reverse',
                                scope: 'all',
                                key: 'all_reverse',
                                employeeIds: reversibleEmpIdsAll,
                                label: isAr ? `عكس كافة غير المدفوعين (${reversibleEmpIdsAll.length})` : `Reverse All Unpaid (${reversibleEmpIdsAll.length})`,
                                reason: '',
                              }
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{isAr ? `عكس غير المدفوعين (${reversibleEmpIdsAll.length})` : `Reverse Unpaid (${reversibleEmpIdsAll.length})`}</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {!runIsLocked && (
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <input
                        type="checkbox"
                        checked={isTaxOfficial}
                        onChange={(e) => setIsTaxOfficial(e.target.checked)}
                      />
                      <span>{isAr ? 'قيد ضريبي رسمي' : 'Tax Official'}</span>
                    </label>
                  )}
                  {displayedLines.length > 0 && (
                    <>
                      <FilterToggleButton
                        isOpen={runFiltersOpen}
                        onClick={() => setRunFiltersOpen((v) => !v)}
                        activeCount={runActiveFilterCount}
                        isAr={isAr}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setPayslipModal({
                            title: `طباعة قسائم مسير ${monthKey} (${filteredRunLines.length})`,
                            lines: filteredRunLines,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
                      >
                        <Printer className="w-4 h-4" />
                        <span>{isAr ? 'قسائم الرواتب' : 'Payslips'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {currentRun?.journalEntryId && (
                <div className="px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs flex flex-wrap items-center gap-3 text-indigo-900">
                  <span className="font-bold">{isAr ? 'قيد الاستحقاق:' : 'Accrual JE:'}</span>
                  <CopyableCode code={currentRun.journalEntryId} />
                  {currentRun.cashSettlementRef && (
                    <span className="inline-flex items-center gap-1">
                      <span className="font-bold">{isAr ? 'نقدي:' : 'Cash:'}</span>
                      <CopyableCode code={currentRun.cashSettlementRef} />
                    </span>
                  )}
                  {currentRun.bankSettlementRef && (
                    <span className="inline-flex items-center gap-1">
                      <span className="font-bold">{isAr ? 'بنكي:' : 'Bank:'}</span>
                      <CopyableCode code={currentRun.bankSettlementRef} />
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[10px] font-bold text-slate-500">{isAr ? 'إجمالي الاستحقاقات' : 'Gross Earnings'}</div>
                  <div className="text-sm font-black font-mono text-slate-900">{fmtMoney(runTotals.totalGrossEarnings)}</div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-2.5">
                  <div className="text-[10px] font-bold text-sky-700">{isAr ? 'تأمينات (2020204)' : 'SI Due (2020204)'}</div>
                  <div className="text-sm font-black font-mono text-sky-900">{fmtMoney(runTotals.totalSiPayable)}</div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5">
                  <div className="text-[10px] font-bold text-amber-700">{isAr ? 'خصم سلف (1020402)' : 'Loans (1020402)'}</div>
                  <div className="text-sm font-black font-mono text-amber-900">{fmtMoney(runTotals.totalLoanDeductions)}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
                  <div className="text-[10px] font-bold text-emerald-700">{isAr ? 'صافي المستحق (2020301)' : 'Net Pay (2020301)'}</div>
                  <div className="text-sm font-black font-mono text-emerald-900">{fmtMoney(runTotals.totalNetPay)}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold text-slate-500">{isAr ? 'صرف نقدي' : 'Cash Split'}</div>
                  <div className="text-sm font-black font-mono text-slate-800">{fmtMoney(runTotals.cashNetTotal)}</div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold text-indigo-700">{isAr ? 'تحويل بنكي' : 'Bank Split'}</div>
                  <div className="text-sm font-black font-mono text-indigo-800">{fmtMoney(runTotals.bankNetTotal)}</div>
                </div>
              </div>

              {displayedLines.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لم يتم إعداد مسير لهذا الشهر' : 'No payroll run calculated for this month'}
                  actionLabel={canRunPayroll ? (isAr ? 'احتساب تلقائي' : 'Auto-Calculate') : ''}
                  onAction={canRunPayroll ? handleAutoCalculate : null}
                />
              ) : (
                <div className="space-y-3">
                  {/* Collapsible Filter & Grouping Bar */}
                  {runFiltersOpen && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
                      <div className="relative lg:col-span-2">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5" />
                        <input
                          type="text"
                          value={runSearch}
                          onChange={(e) => setRunSearch(e.target.value)}
                          placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search name or code...'}
                          className="w-full ps-8 pe-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                        />
                      </div>
                      <select
                        value={runGroupBy}
                        onChange={(e) => setRunGroupBy(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-700"
                      >
                        <option value="payment_channel">{isAr ? 'تجميع: قناة الصرف' : 'Group: Payment Channel'}</option>
                        <option value="department">{isAr ? 'تجميع: القسم' : 'Group: Department'}</option>
                        <option value="expense_bucket">{isAr ? 'تجميع: بند التكلفة' : 'Group: Expense Bucket'}</option>
                        <option value="collar">{isAr ? 'تجميع: الفئة' : 'Group: Category'}</option>
                        <option value="none">{isAr ? 'بدون تجميع' : 'No Grouping'}</option>
                      </select>
                      <select
                        value={runChannelFilter}
                        onChange={(e) => setRunChannelFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="all">{isAr ? 'كل القنوات' : 'All Channels'}</option>
                        <option value="bank_transfer">{isAr ? 'بنك' : 'Bank'}</option>
                        <option value="cash">{isAr ? 'نقدي' : 'Cash'}</option>
                        <option value="split">{isAr ? 'مقسّم' : 'Split'}</option>
                      </select>
                      <select
                        value={runDeptFilter}
                        onChange={(e) => setRunDeptFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {isAr ? (d.nameAr || d.name || d.id) : (d.nameEn || d.name || d.id)}
                          </option>
                        ))}
                      </select>
                      <select
                        value={runBucketFilter}
                        onChange={(e) => setRunBucketFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="all">{isAr ? 'كل البنود' : 'All Buckets'}</option>
                        {HR_EXPENSE_BUCKETS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {isAr ? b.labelAr : b.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Top-bar Inline Expandable Confirmation */}
                  {inlineConfirm?.scope === 'all' && (
                    <div
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                        inlineConfirm.kind === 'approve'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                      }`}
                    >
                      <span className="font-bold">
                        {inlineConfirm.kind === 'approve'
                          ? (isAr
                              ? `تأكيد ${inlineConfirm.label} وترحيل قيد استحقاق متوازن؟`
                              : `Confirm ${inlineConfirm.label} & post balanced accrual JE?`)
                          : (isAr
                              ? `تأكيد ${inlineConfirm.label} وترحيل قيد عكسي وإرجاع أقساط السلف؟`
                              : `Confirm ${inlineConfirm.label} & post reversal JE?`)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {inlineConfirm.kind === 'reverse' && (
                          <input
                            type="text"
                            value={inlineConfirm.reason || ''}
                            onChange={(e) => setInlineConfirm((p) => (p ? { ...p, reason: e.target.value } : null))}
                            placeholder={isAr ? 'السبب (اختياري)...' : 'Reason (optional)...'}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-[11px] w-48"
                          />
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={executeInlineConfirm}
                          className={`p-1.5 rounded-lg text-white cursor-pointer disabled:opacity-50 ${
                            inlineConfirm.kind === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                          }`}
                          title={isAr ? 'تأكيد' : 'Confirm'}
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setInlineConfirm(null)}
                          className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          title={isAr ? 'إلغاء' : 'Cancel'}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Grouped Read-Only Payroll Run Table */}
                  <div className="space-y-3">
                    {groupedRunLines.map((grp) => {
                      const grpNet = grp.items.reduce((s, x) => s + Number(x.netPay || 0), 0);
                      const grpDraftIds = grp.items.filter((x) => getLineStatus(x) === 'draft').map((x) => String(x.employeeId));
                      const grpConfirmOpen = inlineConfirm?.scope === 'group' && inlineConfirm?.key === grp.key;
                      return (
                        <div key={grp.key} className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                          <div className="px-3 py-2 bg-slate-100/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 font-black text-slate-800">
                              <Layers className="w-3.5 h-3.5 text-slate-500" />
                              <span>{grp.label}</span>
                              <span className="px-1.5 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
                                {grp.items.length}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-black text-emerald-800">
                                {fmtMoney(grpNet)} EGP
                              </span>
                              {grpDraftIds.length > 0 && canApprovePayroll && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    setInlineConfirm(
                                      grpConfirmOpen
                                        ? null
                                        : {
                                            kind: 'approve',
                                            scope: 'group',
                                            key: grp.key,
                                            employeeIds: grpDraftIds,
                                            label: `${grp.label} (${grpDraftIds.length})`,
                                            reason: '',
                                          }
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{isAr ? `اعتماد المجموعة (${grpDraftIds.length})` : `Approve Group (${grpDraftIds.length})`}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setPayslipModal({
                                    title: `طباعة قسائم (${grp.label}) — ${monthKey}`,
                                    lines: grp.items,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>{isAr ? 'طباعة المجموعة' : 'Print Group'}</span>
                              </button>
                            </div>
                          </div>
                          {grpConfirmOpen && (
                            <div className="px-3 py-2 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
                              <span className="font-bold">
                                {isAr
                                  ? `تأكيد اعتماد مجموعة ${grp.label} (${grpDraftIds.length} موظف) وترحيل قيد استحقاق مستقل؟`
                                  : `Approve ${grp.label} (${grpDraftIds.length} employee(s)) and post a batch accrual JE?`}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={executeInlineConfirm}
                                  className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                                  title={isAr ? 'تأكيد الاعتماد' : 'Confirm Approve'}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInlineConfirm(null)}
                                  className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                  title={isAr ? 'إلغاء' : 'Cancel'}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}

                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'الأساسي + البدلات' : 'Base + Allow.'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'الأيام المستحقة' : 'Paid Days'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'مكافآت - خصومات' : 'Awards - Ded.'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'وقت إضافي / تأخير صباحي' : 'OT / Late Arrival'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'التأمينات' : 'Social Ins.'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'خصم السلفة' : 'Loan Ded.'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'الصافي' : 'Net Pay'}</th>
                                <th className="py-2 px-2.5 text-start">{isAr ? 'الطريقة' : 'Channel'}</th>
                                <th className="py-2 px-2.5 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {grp.items.map((l) => {
                                const cashAmt = l.cashPayAmount !== undefined ? Number(l.cashPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? 0 : Number(l.netPay || 0));
                                const bankAmt = l.bankPayAmount !== undefined ? Number(l.bankPayAmount || 0) : (l.paymentMethod === 'bank_transfer' ? Number(l.netPay || 0) : 0);
                                const isSplit = cashAmt > 0 && bankAmt > 0;
                                const isBank = !isSplit && bankAmt > 0;

                                const baseSal = Number(l.baseSalary || 0);
                                const monthlyAlw = l.monthlyAllowancePay !== undefined ? Number(l.monthlyAllowancePay || 0) : Number(l.allowances || 0);
                                const dailyAlw = Number(l.dailyAllowancePay || 0);
                                const totalAlw = l.totalAllowancesEarned !== undefined ? Number(l.totalAllowancesEarned || 0) : (monthlyAlw + dailyAlw);
                                const basePlusAlw = baseSal + totalAlw;

                                const paidDays =
                                  l.paidDays !== undefined
                                    ? Number(l.paidDays || 0)
                                    : Math.max(0, 30 - Number(l.unpaidAbsenceDays || 0) - Number(l.unpaidLeaveDays || 0) + Number(l.extraDays || 0));
                                const paidDaysEgp =
                                  l.paidDaysEgp !== undefined
                                    ? Number(l.paidDaysEgp || 0)
                                    : (paidDays * (baseSal / 30)) + totalAlw;

                                const awardsAmt = Number(l.awardsPay || 0) + Number(l.bonusAdjustment || 0);
                                const dedAmt = Number(l.disciplinaryDeductions || 0) + Number(l.otherDeductions || 0);
                                const netAwardsDed = awardsAmt - dedAmt;

                                const otAmt = Number(l.overtimePay || 0);
                                const lateAmt = Number(l.lateDeduction || 0);
                                const netOtLate = otAmt - lateAmt;

                                const lineStatus = getLineStatus(l);
                                const hasPaidChip = paidChipEmpIds.has(String(l.employeeId));
                                const rowConfirmOpen = inlineConfirm?.scope === 'employee' && inlineConfirm?.key === l.employeeId;

                                return (
                                  <React.Fragment key={l.employeeId}>
                                  <tr
                                    onClick={() => setDetailsEmpId(l.employeeId)}
                                    className="hover:bg-blue-50/40 cursor-pointer transition align-top"
                                  >
                                    <td className="py-2 px-2.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-bold text-slate-900">{isAr ? l.employeeNameAr : l.employeeNameEn}</span>
                                        <span
                                          className={`px-1.5 py-0.2 rounded-full text-[9px] font-bold border ${
                                            lineStatus === 'paid'
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              : lineStatus === 'approved'
                                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                                : 'bg-slate-100 text-slate-600 border-slate-200'
                                          }`}
                                        >
                                          {lineStatus === 'paid' ? (isAr ? 'مدفوع' : 'Paid') : lineStatus === 'approved' ? (isAr ? 'معتمد' : 'Approved') : (isAr ? 'مسودة' : 'Draft')}
                                        </span>
                                      </div>
                                      <CopyableCode code={l.employeeCode || l.employeeId} />
                                    </td>

                                    {/* 1. Base + Allowance */}
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className="font-mono font-black text-slate-900">{fmtMoney(basePlusAlw)}</div>
                                      <div className="font-mono text-[10px] text-slate-500">
                                        <strong className="text-slate-800">{fmtMoney(baseSal)}</strong>
                                        <span> + {fmtMoney(totalAlw)}</span>
                                        {Number(l.dailyAllowanceRate || 0) > 0 && (
                                          <span className="text-sky-700 ms-1">
                                            ({Number(l.dailyAllowanceDays || 0)}d×{fmtMoney(l.dailyAllowanceRate)})
                                          </span>
                                        )}
                                      </div>
                                    </td>

                                    {/* 2. Paid Days (count + EGP equivalent) */}
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className="font-mono font-black text-slate-900">
                                        {Number(paidDays.toFixed(2))} {isAr ? 'يوم' : 'd'}
                                      </div>
                                      <div className="font-mono text-[10px] text-slate-500">{fmtMoney(paidDaysEgp)}</div>
                                    </td>

                                    {/* 3. Awards - Deductions */}
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className={`font-mono font-black ${netAwardsDed > 0 ? 'text-emerald-700' : netAwardsDed < 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                                        {netAwardsDed > 0 ? '+' : ''}{fmtMoney(netAwardsDed)}
                                      </div>
                                      <div className="font-mono text-[10px]">
                                        <span className="text-emerald-700 font-semibold">{fmtMoney(awardsAmt)}</span>
                                        <span className="text-slate-400"> - </span>
                                        <span className="text-rose-600 font-semibold">{fmtMoney(dedAmt)}</span>
                                      </div>
                                    </td>

                                    {/* 4. OT / Late Arrival */}
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className={`font-mono font-black ${netOtLate > 0 ? 'text-emerald-700' : netOtLate < 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                                        {netOtLate > 0 ? '+' : ''}{fmtMoney(netOtLate)}
                                      </div>
                                      <div className="font-mono text-[10px]">
                                        <span className="text-emerald-700 font-semibold">{fmtMoney(otAmt)}</span>
                                        <span className="text-slate-400"> - </span>
                                        <span className="text-rose-600 font-semibold">{fmtMoney(lateAmt)}</span>
                                      </div>
                                    </td>

                                    {/* 5. Social Insurance */}
                                    <td className="py-2 px-2.5 font-mono text-sky-700 whitespace-nowrap">
                                      {fmtMoney(l.employeeSiShare)}
                                    </td>

                                    {/* 6. Loan Deductions */}
                                    <td className="py-2 px-2.5 font-mono text-amber-800 whitespace-nowrap">
                                      {fmtMoney(l.loanDeduction)}
                                    </td>

                                    {/* 7. Net Pay */}
                                    <td className="py-2 px-2.5 font-mono font-black text-emerald-800 whitespace-nowrap">
                                      {fmtMoney(l.netPay)}
                                    </td>

                                    <td className="py-2 px-2.5">
                                      {isSplit ? (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border bg-violet-50 text-violet-800 border-violet-200 whitespace-nowrap">
                                          <SplitSquareHorizontal className="w-3 h-3" />
                                          {isAr ? `بنك ${fmtMoney(bankAmt)} / نقدي ${fmtMoney(cashAmt)}` : `B ${fmtMoney(bankAmt)} / C ${fmtMoney(cashAmt)}`}
                                        </span>
                                      ) : isBank ? (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border bg-indigo-50 text-indigo-700 border-indigo-200">
                                          <Landmark className="w-3 h-3" />
                                          {isAr ? 'بنك' : 'Bank'}
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border bg-emerald-50 text-emerald-800 border-emerald-200">
                                          <Banknote className="w-3 h-3" />
                                          {isAr ? 'نقدي' : 'Cash'}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 text-end" onClick={(e) => e.stopPropagation()}>
                                      <div className="inline-flex items-center gap-1">
                                        {lineStatus === 'draft' && canApprovePayroll && (
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              setInlineConfirm(
                                                rowConfirmOpen && inlineConfirm.kind === 'approve'
                                                  ? null
                                                  : {
                                                      kind: 'approve',
                                                      scope: 'employee',
                                                      key: l.employeeId,
                                                      employeeIds: [l.employeeId],
                                                      label: isAr ? l.employeeNameAr || l.employeeNameEn : l.employeeNameEn || l.employeeNameAr,
                                                      reason: '',
                                                    }
                                              )
                                            }
                                            className="p-1.5 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-700 cursor-pointer disabled:opacity-50"
                                            title={isAr ? 'اعتماد راتب الموظف' : 'Approve Employee Payroll'}
                                          >
                                            <Check className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        {lineStatus === 'approved' && !hasPaidChip && canReversePayroll && (
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              setInlineConfirm(
                                                rowConfirmOpen && inlineConfirm.kind === 'reverse'
                                                  ? null
                                                  : {
                                                      kind: 'reverse',
                                                      scope: 'employee',
                                                      key: l.employeeId,
                                                      employeeIds: [l.employeeId],
                                                      label: isAr ? l.employeeNameAr || l.employeeNameEn : l.employeeNameEn || l.employeeNameAr,
                                                      reason: '',
                                                    }
                                              )
                                            }
                                            className="p-1.5 rounded-lg bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 cursor-pointer disabled:opacity-50"
                                            title={isAr ? 'عكس اعتماد راتب الموظف (غير مدفوع)' : 'Reverse Approved Unpaid Salary'}
                                          >
                                            <RotateCcw className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const empObj = activeEmployees.find((e) => e.id === l.employeeId) || { id: l.employeeId, nameAr: l.employeeNameAr, nameEn: l.employeeNameEn, employeeCode: l.employeeCode };
                                            setProfileEmp(empObj);
                                          }}
                                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 text-indigo-700 cursor-pointer"
                                          title={isAr ? 'ملف الموظف' : 'Employee Profile'}
                                        >
                                          <User className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setDetailsEmpId(l.employeeId)}
                                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 text-blue-700 cursor-pointer"
                                          title={isAr ? 'التفاصيل والتعديل' : 'Details & Edit'}
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPayslipModal({
                                              title: `قسيمة راتب — ${l.employeeNameAr || l.employeeNameEn} (${monthKey})`,
                                              lines: [l],
                                            })
                                          }
                                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                          title={isAr ? 'طباعة قسيمة' : 'Print Slip'}
                                        >
                                          <Printer className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                  {rowConfirmOpen && (
                                    <tr className={inlineConfirm.kind === 'approve' ? 'bg-emerald-50/70' : 'bg-rose-50/70'}>
                                      <td colSpan={10} className="px-3 py-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                          <span className={`font-bold ${inlineConfirm.kind === 'approve' ? 'text-emerald-900' : 'text-rose-900'}`}>
                                            {inlineConfirm.kind === 'approve'
                                              ? (isAr
                                                  ? `تأكيد اعتماد راتب ${inlineConfirm.label} (${fmtMoney(l.netPay)} EGP) وترحيل قيد استحقاق؟`
                                                  : `Approve ${inlineConfirm.label} (${fmtMoney(l.netPay)} EGP) & post accrual JE?`)
                                              : (isAr
                                                  ? `تأكيد عكس راتب ${inlineConfirm.label} (${fmtMoney(l.netPay)} EGP) وإرجاعه لمسودة؟`
                                                  : `Reverse ${inlineConfirm.label} (${fmtMoney(l.netPay)} EGP) back to draft?`)}
                                          </span>
                                          <div className="flex items-center gap-1.5">
                                            {inlineConfirm.kind === 'reverse' && (
                                              <input
                                                type="text"
                                                value={inlineConfirm.reason || ''}
                                                onChange={(e) => setInlineConfirm((p) => (p ? { ...p, reason: e.target.value } : null))}
                                                placeholder={isAr ? 'السبب (اختياري)...' : 'Reason (optional)...'}
                                                className="px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-[11px] w-48"
                                              />
                                            )}
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={executeInlineConfirm}
                                              className={`p-1.5 rounded-lg text-white cursor-pointer disabled:opacity-50 ${
                                                inlineConfirm.kind === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                                              }`}
                                              title={isAr ? 'تأكيد' : 'Confirm'}
                                            >
                                              <Check className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setInlineConfirm(null)}
                                              className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                              title={isAr ? 'إلغاء' : 'Cancel'}
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* BANK TRANSFER TAB */}
          {subTab === 'bank' && (
            <>
              {!canViewBankDetails ? (
                <div className="p-6 text-center rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                  <ShieldAlert className="w-6 h-6 mx-auto text-amber-700" />
                  <div className="text-xs font-black">
                    {isAr ? 'بيانات الحسابات البنكية محمية' : 'Bank Account Details Protected'}
                  </div>
                  <div className="text-[11px]">
                    {isAr
                      ? 'يتطلب عرض هذه القائمة صلاحية employees.canViewBankDetails.'
                      : 'Viewing this sheet requires employees.canViewBankDetails permission.'}
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-600">
                      {isAr
                        ? `عدد موظفي التحويل البنكي: ${bankTransferEmployees.length}`
                        : `Bank-transfer employees: ${bankTransferEmployees.length}`}
                    </div>
                    {bankTransferEmployees.length > 0 && (
                      <button
                        type="button"
                        disabled={!canExportBankSheet}
                        onClick={exportBankCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                      </button>
                    )}
                  </div>

                  {bankTransferEmployees.length === 0 ? (
                    <HairlineEmptyState
                      isAr={isAr}
                      title={isAr ? 'لا يوجد موظفون بطريقة صرف تحويل بنكي' : 'No employees set to bank transfer'}
                    />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                          <tr>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'البنك / الفرع' : 'Bank / Branch'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'رقم الحساب' : 'Account #'}</th>
                            <th className="py-2.5 px-3 text-start">IBAN</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'رقم العميل' : 'Customer ID'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'صافي الشهر' : 'Month Net Pay'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {bankTransferRows.map(({ emp: e, line, bankAmt }) => {
                            const b = e?.hrProfile?.bankAccount || {};
                            return (
                              <tr key={e.id} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-900">{isAr ? e.nameAr || e.nameEn : e.nameEn || e.nameAr}</div>
                                  <CopyableCode code={e.employeeCode || e.id} />
                                </td>
                                <td className="py-2.5 px-3">{b.bankName || '—'} {b.branch ? `(${b.branch})` : ''}</td>
                                <td className="py-2.5 px-3 font-mono">{b.accountNumber ? <CopyableCode code={b.accountNumber} /> : '—'}</td>
                                <td className="py-2.5 px-3 font-mono">{b.iban ? <CopyableCode code={b.iban} /> : '—'}</td>
                                <td className="py-2.5 px-3 font-mono">{b.customerId || '—'}</td>
                                <td className="py-2.5 px-3 font-mono font-black text-indigo-800">
                                  {line ? fmtMoney(bankAmt) : '—'}
                                  {line?.paymentMethod === 'split' && (
                                    <span className="ms-1.5 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 text-[9px] font-bold">
                                      {isAr ? 'جزئي' : 'Split'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* READ-ONLY LOANS & INSTALLMENTS TAB (GROUPED BY EMPLOYEE) */}
          {subTab === 'installments' && (() => {
            const empMap = new Map(employees.map((e) => [e.id, e]));
            const q = instSearch.trim().toLowerCase();
            const groupedMap = new Map();
            let totalOpenBalance = 0;
            let totalScheduledAmount = 0;
            let activeAdvanceCount = 0;

            ssotAdvances.forEach((adv) => {
              const empId = String(adv.workerId || '').trim();
              if (!empId) return;
              const emp = empMap.get(empId) || { id: empId, nameAr: adv.workerName || empId, nameEn: adv.workerName || empId };
              const deptId = emp.departmentId || (Array.isArray(emp.departmentIds) ? emp.departmentIds[0] : '') || '';
              if (instDeptFilter !== 'all' && deptId !== instDeptFilter) return;

              const insts = Array.isArray(adv.installments) ? adv.installments : [];
              const matchingInsts = insts.filter((ins) => {
                if (instStatusFilter !== 'all' && String(ins.status || 'scheduled') !== instStatusFilter) return false;
                if (instMonthFilter && String(ins.monthKey || ins.month || '').slice(0, 7) !== instMonthFilter) return false;
                return true;
              });
              const hasFilterOnInst = instStatusFilter !== 'all' || Boolean(instMonthFilter);
              if (hasFilterOnInst && matchingInsts.length === 0) return;

              if (q) {
                const hay = [emp.nameAr, emp.nameEn, emp.employeeCode, empId, adv.id].join(' ').toLowerCase();
                if (!hay.includes(q)) return;
              }

              const rem = Math.max(0, Number(adv.remainingAmount ?? (Number(adv.originalAmount || 0) - Number(adv.settledAmount || 0))));
              if (rem > 0.01) {
                totalOpenBalance += rem;
                activeAdvanceCount += 1;
              }
              matchingInsts.forEach((ins) => {
                if (ins.status === 'scheduled') {
                  totalScheduledAmount += Number(ins.plannedAmount ?? ins.amount ?? 0);
                }
              });

              if (!groupedMap.has(empId)) {
                groupedMap.set(empId, { emp, deptId, advances: [], totalRem: 0, totalInsts: 0, paidInsts: 0, nextDue: null });
              }
              const grp = groupedMap.get(empId);
              grp.advances.push({ ...adv, remainingCalc: rem, matchingInsts });
              grp.totalRem += rem;
              grp.totalInsts += insts.length;
              grp.paidInsts += insts.filter((i) => i.status === 'deducted').length;
              insts
                .filter((i) => i.status === 'scheduled')
                .forEach((i) => {
                  const mk = String(i.monthKey || i.month || '').slice(0, 7);
                  if (!grp.nextDue || (mk && mk < grp.nextDue.monthKey)) {
                    grp.nextDue = { monthKey: mk, amount: Number(i.plannedAmount ?? i.amount ?? 0) };
                  }
                });
            });

            const empGroups = Array.from(groupedMap.values()).sort((a, b) => b.totalRem - a.totalRem);
            const instFilterCount =
              (instSearch.trim() ? 1 : 0) +
              (instDeptFilter !== 'all' ? 1 : 0) +
              (instStatusFilter !== 'all' ? 1 : 0) +
              (instMonthFilter ? 1 : 0);

            return (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3">
                    <div className="text-[11px] font-bold text-purple-700">{isAr ? 'إجمالي السلف المفتوحة' : 'Total Open Advances'}</div>
                    <div className="text-xl font-black font-mono text-purple-900 mt-0.5">{fmtMoney(totalOpenBalance)} EGP</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] font-bold text-slate-600">{isAr ? 'السلف النشطة' : 'Active Advances'}</div>
                    <div className="text-xl font-black font-mono text-slate-900 mt-0.5">{activeAdvanceCount}</div>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                    <div className="text-[11px] font-bold text-amber-700">{isAr ? 'إجمالي الأقساط المجدولة' : 'Scheduled Installments'}</div>
                    <div className="text-xl font-black font-mono text-amber-900 mt-0.5">{fmtMoney(totalScheduledAmount)} EGP</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600">
                      {isAr ? 'عرض للقراءة فقط — الإدارة والتعديل من المالية' : 'Read-only view — manage schedules in Finance'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <FilterToggleButton
                      isOpen={instFiltersOpen}
                      onClick={() => setInstFiltersOpen((v) => !v)}
                      activeCount={instFilterCount}
                      isAr={isAr}
                    />
                    {canViewFinanceCustodies && (
                      <a
                        href="#custodies_advances?tab=installments"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{isAr ? 'فتح في المالية ← الأقساط' : 'Open in Finance → Installments'}</span>
                      </a>
                    )}
                  </div>
                </div>

                {instFiltersOpen && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5" />
                      <input
                        type="text"
                        value={instSearch}
                        onChange={(e) => setInstSearch(e.target.value)}
                        placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search name or code...'}
                        className="w-full ps-8 pe-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                    </div>
                    <select
                      value={instDeptFilter}
                      onChange={(e) => setInstDeptFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{isAr ? (d.nameAr || d.name || d.id) : (d.nameEn || d.name || d.id)}</option>
                      ))}
                    </select>
                    <select
                      value={instStatusFilter}
                      onChange={(e) => setInstStatusFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                      <option value="scheduled">{isAr ? 'مجدول' : 'Scheduled'}</option>
                      <option value="deducted">{isAr ? 'مخصوم' : 'Deducted'}</option>
                    </select>
                    <input
                      type="month"
                      dir="ltr"
                      value={instMonthFilter}
                      onChange={(e) => setInstMonthFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                    />
                  </div>
                )}

                {empGroups.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد سلف أو أقساط مطابقة للبحث' : 'No matching loans or installments found'}
                  />
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                    {empGroups.map((grp) => {
                      const empId = grp.emp.id;
                      const expanded = expandedInstEmpIds.has(empId);
                      const dept = departmentsMap[grp.deptId] || {};
                      const deptName = isAr ? (dept.nameAr || dept.name || '') : (dept.nameEn || dept.name || '');
                      return (
                        <div key={empId} className="bg-white">
                          <div
                            onClick={() =>
                              setExpandedInstEmpIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(empId)) next.delete(empId);
                                else next.add(empId);
                                return next;
                              })
                            }
                            className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {expanded ? (
                                <ChevronDown className="w-4 h-4 text-slate-600 shrink-0" />
                              ) : (
                                <ChevronRight className={`w-4 h-4 text-slate-400 shrink-0 ${isAr ? 'rotate-180' : ''}`} />
                              )}
                              <div>
                                <div className="font-black text-slate-900 text-xs">{isAr ? (grp.emp.nameAr || grp.emp.nameEn) : (grp.emp.nameEn || grp.emp.nameAr)}</div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  {grp.emp.employeeCode || empId}{deptName ? ` · ${deptName}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-xs">
                              {grp.nextDue && (
                                <span className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono text-[11px]">
                                  {isAr ? 'التالي:' : 'Next:'} {grp.nextDue.monthKey} · {fmtMoney(grp.nextDue.amount)}
                                </span>
                              )}
                              {grp.totalInsts > 0 && (
                                <span className="px-2 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-800 font-mono text-[10px] font-bold">
                                  {grp.paidInsts}/{grp.totalInsts}
                                </span>
                              )}
                              <span className="font-mono font-black text-purple-900">
                                {fmtMoney(grp.totalRem)} EGP
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setProfileEmp(grp.emp);
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 text-indigo-700 cursor-pointer"
                                title={isAr ? 'ملف الموظف' : 'Employee Profile'}
                              >
                                <User className="w-3.5 h-3.5" />
                              </button>
                              {canViewFinanceCustodies && (
                                <a
                                  href={`#custodies_advances?tab=installments&q=${encodeURIComponent(grp.emp.employeeCode || grp.emp.nameAr || empId)}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="p-1.5 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-700"
                                  title={isAr ? 'فتح في المالية' : 'Open in Finance'}
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </div>
                          {expanded && (
                            <div className="px-8 pb-3 pt-1 bg-slate-50/70 space-y-2 border-t border-slate-100">
                              {grp.advances.map((adv) => (
                                <div key={adv.id} className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <CopyableCode code={adv.id} />
                                    <span className="font-mono text-slate-700">
                                      {isAr ? 'المتبقي:' : 'Rem:'} <strong className="text-purple-800">{fmtMoney(adv.remainingCalc)}</strong> / {fmtMoney(adv.originalAmount)} EGP
                                    </span>
                                  </div>
                                  {adv.matchingInsts.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                      {adv.matchingInsts.map((ins, iIdx) => (
                                        <span
                                          key={ins.id || iIdx}
                                          className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono inline-flex items-center gap-1.5 ${
                                            ins.status === 'deducted'
                                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                              : 'bg-purple-50 border-purple-200 text-purple-900'
                                          }`}
                                        >
                                          <strong>{ins.monthKey || ins.month}</strong>
                                          <span>{fmtMoney(ins.plannedAmount ?? ins.amount ?? 0)}</span>
                                          <span className="font-sans font-bold">
                                            ({ins.status === 'deducted' ? (isAr ? 'مخصوم' : 'Deducted') : (isAr ? 'مجدول' : 'Scheduled')})
                                          </span>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {/* SALARY STRUCTURE, ALLOWANCES (MONTHLY/DAILY) & CONTINUOUS HISTORY MODAL */}
      {salaryModal && (() => {
        const alwSum = summarizeAllowanceItems(salaryModal.allowanceItems);
        return (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setSalaryModal(null)}
          title={`${isAr ? 'هيكل الراتب والبدلات — ' : 'Salary & Allowances — '}${isAr ? salaryModal.employee.nameAr || salaryModal.employee.nameEn : salaryModal.employee.nameEn || salaryModal.employee.nameAr}`}
          maxWidthClass="sm:max-w-2xl"
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الأساسي (يُحسب منه أجر اليوم ÷ 30)' : 'Base Salary (÷ 30 daily rate)'}</span>
                <input type="number" min="0" value={salaryModal.baseSalary} onChange={(e) => setSalaryModal((p) => ({ ...p, baseSalary: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono font-bold" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'مركز حساب المصروف' : 'GL Expense Bucket'}</span>
                <select value={salaryModal.expenseBucket} onChange={(e) => setSalaryModal((p) => ({ ...p, expenseBucket: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                  {HR_EXPENSE_BUCKETS.map((b) => (
                    <option key={b.value} value={b.value}>{isAr ? b.labelAr : b.labelEn}</option>
                  ))}
                </select>
              </label>
              <div className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'طريقة الصرف الافتراضية' : 'Default Payroll Method'}</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSalaryModal((p) => ({ ...p, paymentMethod: 'cash' }))}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      salaryModal.paymentMethod === 'cash'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>{isAr ? 'نقدي' : 'Cash'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSalaryModal((p) => ({ ...p, paymentMethod: 'bank_transfer' }))}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      salaryModal.paymentMethod === 'bank_transfer'
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>{isAr ? 'بنك' : 'Bank'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Named Allowances (Monthly / Daily) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="font-black text-slate-800">
                  {isAr ? 'البدلات (لا تدخل في حساب أجر اليوم)' : 'Allowances (do not affect daily rate)'}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSalaryModal((p) => ({
                      ...p,
                      allowanceItems: [
                        ...(p.allowanceItems || []),
                        { id: `alw_${Date.now().toString(36)}`, label: '', amount: 0, frequency: 'monthly' },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> {isAr ? 'إضافة بدل' : 'Add Allowance'}
                </button>
              </div>
              {(salaryModal.allowanceItems || []).length === 0 ? (
                <div className="text-[11px] text-slate-400 py-2 text-center">
                  {isAr ? 'لا توجد بدلات مسجلة.' : 'No allowances configured.'}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {(salaryModal.allowanceItems || []).map((it, idx) => (
                    <div key={it.id || idx} className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        placeholder={isAr ? 'اسم البدل (مثال: انتقالات / وجبات)' : 'Label (e.g. Transport / Meal)'}
                        value={it.label}
                        onChange={(e) =>
                          setSalaryModal((p) => ({
                            ...p,
                            allowanceItems: p.allowanceItems.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                          }))
                        }
                        className="col-span-5 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                      <input
                        type="number"
                        min="0"
                        value={it.amount}
                        onChange={(e) =>
                          setSalaryModal((p) => ({
                            ...p,
                            allowanceItems: p.allowanceItems.map((x, i) => (i === idx ? { ...x, amount: Number(e.target.value) || 0 } : x)),
                          }))
                        }
                        className="col-span-3 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                      />
                      <select
                        value={it.frequency}
                        onChange={(e) =>
                          setSalaryModal((p) => ({
                            ...p,
                            allowanceItems: p.allowanceItems.map((x, i) => (i === idx ? { ...x, frequency: e.target.value } : x)),
                          }))
                        }
                        className="col-span-3 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-bold text-[11px]"
                      >
                        <option value="monthly">{isAr ? 'شهري' : 'Monthly'}</option>
                        <option value="daily">{isAr ? 'يومي (حضور)' : 'Daily (present)'}</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setSalaryModal((p) => ({
                            ...p,
                            allowanceItems: p.allowanceItems.filter((_, i) => i !== idx),
                          }))
                        }
                        className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-slate-200 text-[11px] font-mono">
                <span className="text-sky-700 font-bold">{isAr ? 'بدلات شهرية:' : 'Monthly:'} {fmtMoney(alwSum.monthlyTotal)} EGP</span>
                <span className="text-violet-700 font-bold">{isAr ? 'بدلات يومية:' : 'Daily:'} {fmtMoney(alwSum.dailyRateTotal)} EGP/d</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'تاريخ السريان' : 'Effective Date'}</span>
                <input type="date" dir="ltr" value={salaryModal.effectiveDate} onChange={(e) => setSalaryModal((p) => ({ ...p, effectiveDate: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'بنود العقد (اختياري)' : 'Contract Articles (optional)'}</span>
                <input type="text" value={salaryModal.contractArticles} onChange={(e) => setSalaryModal((p) => ({ ...p, contractArticles: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-normal" />
              </label>
            </div>
            <textarea rows={2} placeholder={isAr ? 'سبب التعديل...' : 'Adjustment reason...'} value={salaryModal.reason} onChange={(e) => setSalaryModal((p) => ({ ...p, reason: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />

            {salaryModal.history?.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-black text-slate-700">
                  <History className="w-3.5 h-3.5" />
                  <span>{isAr ? 'سجل الرواتب المستمر' : 'Continuous Salary History'}</span>
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1.5">
                  {salaryModal.history.map((h) => (
                    <div key={h.id} className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div>
                        <span className="font-mono font-bold text-slate-900">
                          {isAr ? 'أساسي:' : 'Base:'} {fmtMoney(h.baseSalary)}
                        </span>
                        {(h.monthlyAllowance > 0 || h.dailyAllowance > 0) && (
                          <span className="font-mono text-[10px] text-slate-600 ms-2">
                            ({fmtMoney(h.monthlyAllowance || 0)}/mo · {fmtMoney(h.dailyAllowance || 0)}/d)
                          </span>
                        )}
                        <div className="text-[10px] text-slate-500">
                          {h.reason} — {h.changedByName || ''}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {h.effectiveDate} {dirArrow} {h.endDate || (isAr ? 'الحالي' : 'Present')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setSalaryModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={busy} onClick={saveSalaryStructure} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isGeneralAdmin ? (isAr ? 'حفظ' : 'Save') : (isAr ? 'إرسال للاعتماد' : 'Submit for Approval')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
        );
      })()}

      {/* BATCH ADJUSTMENT MODE MODAL */}
      {batchAdjModal && (() => {
        const previewRows = computeBatchPreviewRows();
        return (
          <ResponsiveModal
            isOpen
            isAr={isAr}
            onClose={() => setBatchAdjModal(null)}
            title={isAr ? 'وضع التعديل الجماعي للرواتب والزيادات' : 'Batch Salary Adjustment Mode'}
            maxWidthClass="sm:max-w-3xl"
          >
            <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-bold text-slate-700">{isAr ? 'الموظفون المستهدفون' : 'Target Employees'}</label>
                  <div className="flex flex-wrap gap-2 text-[10px] font-bold">
                    <button type="button" onClick={() => setBatchAdjModal((p) => ({ ...p, employeeIds: activeEmployees.map((e) => e.id) }))} className="text-indigo-600 hover:underline cursor-pointer">
                      {isAr ? 'الكل' : 'All'}
                    </button>
                    <button type="button" onClick={() => setBatchAdjModal((p) => ({ ...p, employeeIds: activeEmployees.filter((e) => e?.hrProfile?.employeeCategory === 'pro').map((e) => e.id) }))} className="text-sky-600 hover:underline cursor-pointer">
                      {isAr ? 'إداري (EMP)' : 'White Collar'}
                    </button>
                    <button type="button" onClick={() => setBatchAdjModal((p) => ({ ...p, employeeIds: activeEmployees.filter((e) => e?.hrProfile?.employeeCategory !== 'pro').map((e) => e.id) }))} className="text-amber-700 hover:underline cursor-pointer">
                      {isAr ? 'فني (WOR)' : 'Blue Collar'}
                    </button>
                    <button type="button" onClick={() => setBatchAdjModal((p) => ({ ...p, employeeIds: [] }))} className="text-slate-500 hover:underline cursor-pointer">
                      {isAr ? 'مسح' : 'Clear'}
                    </button>
                  </div>
                </div>
                <SearchableSelect
                  options={activeEmployees
                    .filter((e) => !batchAdjModal.employeeIds.includes(e.id))
                    .map((e) => ({
                      value: e.id,
                      label: `${isAr ? e.nameAr || e.nameEn : e.nameEn || e.nameAr} (${e.employeeCode || e.id})`,
                      searchText: `${e.nameAr || ''} ${e.nameEn || ''} ${e.employeeCode || ''}`,
                    }))}
                  value=""
                  isAr={isAr}
                  placeholder={isAr ? 'ابحث وأضف موظفاً...' : 'Search & add employee...'}
                  onChange={(val) => {
                    if (!val) return;
                    setBatchAdjModal((p) => ({ ...p, employeeIds: p.employeeIds.includes(val) ? p.employeeIds : [...p.employeeIds, val] }));
                  }}
                />
                {batchAdjModal.employeeIds.length > 0 && (
                  <div className="text-[11px] font-bold text-slate-600">
                    {isAr ? `تم اختيار ${batchAdjModal.employeeIds.length} موظف` : `${batchAdjModal.employeeIds.length} employee(s) selected`}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-800">{isAr ? 'تعديل الراتب الأساسي' : 'Base Salary Adjustment'}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={batchAdjModal.baseMode} onChange={(e) => setBatchAdjModal((p) => ({ ...p, baseMode: e.target.value }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                      <option value="percent">{isAr ? 'نسبة % زيادة' : '% Increment'}</option>
                      <option value="fixed_add">{isAr ? 'مبلغ ثابت (+EGP)' : 'Fixed +EGP'}</option>
                      <option value="set">{isAr ? 'تعيين قيمة جديدة' : 'Set New Base'}</option>
                    </select>
                    <input type="number" step="0.5" placeholder={batchAdjModal.baseMode === 'percent' ? '%' : 'EGP'} value={batchAdjModal.baseValue} onChange={(e) => setBatchAdjModal((p) => ({ ...p, baseValue: e.target.value }))} className="px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-800">{isAr ? 'تعديل البدلات (اختياري)' : 'Allowances Adjustment (optional)'}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={batchAdjModal.alwMode} onChange={(e) => setBatchAdjModal((p) => ({ ...p, alwMode: e.target.value }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                      <option value="none">{isAr ? 'بدون تعديل' : 'No change'}</option>
                      <option value="percent">{isAr ? 'نسبة % زيادة' : '% Increment'}</option>
                      <option value="fixed_add">{isAr ? 'مبلغ ثابت (+EGP)' : 'Fixed +EGP'}</option>
                    </select>
                    <input type="number" disabled={batchAdjModal.alwMode === 'none'} step="0.5" placeholder={batchAdjModal.alwMode === 'percent' ? '%' : 'EGP'} value={batchAdjModal.alwValue} onChange={(e) => setBatchAdjModal((p) => ({ ...p, alwValue: e.target.value }))} className="px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white disabled:bg-slate-100" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 font-bold text-slate-700">
                  <span>{isAr ? 'تاريخ السريان (يغلق الهيكل السابق في اليوم الذي يسبقه) *' : 'Effective Date (closes previous on day before) *'}</span>
                  <input type="date" dir="ltr" value={batchAdjModal.effectiveDate} onChange={(e) => setBatchAdjModal((p) => ({ ...p, effectiveDate: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                </label>
                <label className="space-y-1 font-bold text-slate-700">
                  <span>{isAr ? 'سبب التعديل / الزيادة *' : 'Adjustment Reason *'}</span>
                  <input type="text" placeholder={isAr ? 'مثال: زيادة سنوية 2027' : 'e.g. Annual increment 2027'} value={batchAdjModal.reason} onChange={(e) => setBatchAdjModal((p) => ({ ...p, reason: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-normal" />
                </label>
              </div>

              {previewRows.length > 0 && (
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 font-bold border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="py-1.5 px-2.5 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-1.5 px-2.5 text-start">{isAr ? 'الأساسي (قبل ← بعد)' : 'Base (Before → After)'}</th>
                        <th className="py-1.5 px-2.5 text-start">{isAr ? 'البدلات الشهرية' : 'Monthly Alw.'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((r) => (
                        <tr key={r.employeeId}>
                          <td className="py-1.5 px-2.5 font-bold">{r.name} <span className="font-mono text-slate-400">{r.code}</span></td>
                          <td className="py-1.5 px-2.5 font-mono">
                            {fmtMoney(r.prevBase)} {dirArrow} <strong className="text-emerald-700">{fmtMoney(r.newBase)}</strong>
                          </td>
                          <td className="py-1.5 px-2.5 font-mono">
                            {fmtMoney(r.prevAlw.monthlyTotal)} {dirArrow} <strong>{fmtMoney(r.nextAlw.monthlyTotal)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setBatchAdjModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
                <button type="button" disabled={busy || previewRows.length === 0 || !String(batchAdjModal.reason || '').trim()} onClick={submitBatchAdj} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50">
                  {isGeneralAdmin ? (isAr ? 'تطبيق التعديل' : 'Apply Adjustment') : (isAr ? 'إرسال للاعتماد' : 'Submit for Approval')}
                </button>
              </div>
            </div>
          </ResponsiveModal>
        );
      })()}

      {/* DISBURSE MODAL */}
      {disburseModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setDisburseModal(null)}
          title={disburseModal.channel === 'cash' ? (isAr ? 'صرف الرواتب نقداً' : 'Disburse Cash Payroll') : (isAr ? 'تحويل الرواتب بنكياً' : 'Disburse Bank Payroll')}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex justify-between font-bold">
              <span>{isAr ? 'المبلغ:' : 'Amount:'}</span>
              <span className="font-mono text-emerald-700">
                {fmtMoney(disburseModal.channel === 'cash' ? runTotals.cashNetTotal : runTotals.bankNetTotal)} EGP
              </span>
            </div>
            {disburseModal.channel === 'cash' ? (
              <div className="space-y-1">
                <label className="font-bold text-slate-700">{isAr ? 'الخزينة' : 'Cash Safe'}</label>
                <SearchableSelect
                  options={cashSafes.map((s) => ({ value: s.id, label: `${s.nameAr || s.name || s.id} (${fmtMoney(s.currentBalance)})` }))}
                  value={disburseModal.safeId}
                  isAr={isAr}
                  onChange={(val) => setDisburseModal((p) => ({ ...p, safeId: val }))}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label className="font-bold text-slate-700">{isAr ? 'الحساب البنكي' : 'Bank Account'}</label>
                <SearchableSelect
                  options={bankAccounts.map((b) => ({ value: b.id, label: `${getAccountDisplayName(b, isAr)} (${fmtMoney(b.currentBalance ?? b.balance ?? 0)})` }))}
                  value={disburseModal.bankAccountId}
                  isAr={isAr}
                  onChange={(val) => setDisburseModal((p) => ({ ...p, bankAccountId: val }))}
                />
              </div>
            )}
            <label className="block space-y-1 font-bold text-slate-700">
              <span>{isAr ? 'تاريخ الصرف' : 'Payment Date'}</span>
              <input type="date" dir="ltr" value={disburseModal.paymentDate} onChange={(e) => setDisburseModal((p) => ({ ...p, paymentDate: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
            </label>
            <input type="text" placeholder={isAr ? 'رقم المرجع (اختياري)' : 'Reference # (optional)'} value={disburseModal.referenceNumber} onChange={(e) => setDisburseModal((p) => ({ ...p, referenceNumber: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setDisburseModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={busy} onClick={confirmDisburse} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isAr ? 'تأكيد الصرف' : 'Confirm Disbursement'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* REVERSE MODAL */}
      {reverseModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setReverseModal(null)}
          title={isAr ? 'عكس مسير الرواتب' : 'Reverse Payroll Run'}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <p className="text-slate-600">
              {isAr
                ? 'سيتم إنشاء قيد عكسي لإلغاء الاستحقاق وإعادة أرصدة السلف المخصومة إلى حسابات العهد.'
                : 'A reversal journal entry will be posted and deducted staff loans will be restored to custody ledgers.'}
            </p>
            <textarea rows={3} placeholder={isAr ? 'سبب العكس...' : 'Reason for reversal...'} value={reverseModal.reason} onChange={(e) => setReverseModal({ reason: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setReverseModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={busy} onClick={confirmReverse} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isAr ? 'تأكيد العكس' : 'Confirm Reverse'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* EMPLOYEE DETAILS MODAL */}
      {detailsEmpId && (() => {
        const selectedLine = displayedLines.find((l) => l.employeeId === detailsEmpId) || null;
        return (
        <PayrollEmployeeDetailsModal
          isOpen={Boolean(detailsEmpId)}
          onClose={() => setDetailsEmpId('')}
          line={selectedLine}
          employee={activeEmployees.find((e) => e.id === detailsEmpId) || null}
          monthKey={monthKey}
          runIsLocked={selectedLine ? getLineStatus(selectedLine) !== 'draft' : runIsLocked}
          hrConfig={hrConfig}
          attendanceLogs={attendanceLogs}
          leaveRequests={leaveRequests}
          salaryAdjustments={salaryAdjustments}
          canManageAttendance={canManageAttendance}
          canManageAdjustments={canManageAdjustments}
          isGeneralAdmin={isGeneralAdmin}
          currentUser={currentUser}
          onUpdateOverrides={patchLineOverrides}
          onPrintSlip={(line) =>
            setPayslipModal({
              title: `قسيمة راتب — ${line.employeeNameAr || line.employeeNameEn} (${monthKey})`,
              lines: [line],
            })
          }
          isAr={isAr}
        />
        );
      })()}

      {/* PRINTABLE ARABIC A4 2-COPY PAYSLIPS MODAL */}
      {payslipModal && (
        <PayrollSlipPrintModal
          isOpen={Boolean(payslipModal)}
          onClose={() => setPayslipModal(null)}
          title={typeof payslipModal === 'object' ? payslipModal.title : ''}
          lines={typeof payslipModal === 'object' && Array.isArray(payslipModal.lines) ? payslipModal.lines : displayedLines}
          monthKey={monthKey}
          departmentsMap={departmentsMap}
          attendanceLogs={attendanceLogs}
          leaveRequests={leaveRequests}
          salaryAdjustments={salaryAdjustments}
          hrConfig={hrConfig}
        />
      )}

      {/* READ-ONLY SALARY HISTORY & AUDIT TRAIL MODAL */}
      {profileEmp && (
        <EmployeeProfileModal
          isOpen={Boolean(profileEmp)}
          onClose={() => setProfileEmp(null)}
          employee={profileEmp}
          currentUser={currentUser}
          permissions={permissions}
          employeesList={employees}
          departmentsMap={departmentsMap}
        />
      )}

      {historyModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setHistoryModal(null)}
          title={`${isAr ? 'سجل تاريخ الراتب والتدقيق — ' : 'Salary History & Audit Trail — '}${isAr ? historyModal.employee.nameAr || historyModal.employee.nameEn : historyModal.employee.nameEn || historyModal.employee.nameAr}`}
          maxWidthClass="sm:max-w-xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              <span className="font-mono font-bold">{historyModal.employee.employeeCode || historyModal.employee.id}</span>
              <span className="font-bold text-slate-500">
                {isAr ? `${historyModal.history.length} سجل تاريخي` : `${historyModal.history.length} record(s)`}
              </span>
            </div>

            {historyModal.history.length === 0 ? (
              <HairlineEmptyState
                isAr={isAr}
                title={isAr ? 'لا توجد تعديلات سابقة مسجلة لهذا الموظف' : 'No salary history recorded for this employee yet'}
              />
            ) : (
              <div className="relative ps-5 space-y-2.5 max-h-[55vh] overflow-y-auto pe-1">
                <div className="absolute start-2 top-2 bottom-2 w-0.5 bg-slate-200" />
                {historyModal.history.map((h) => (
                  <div key={h.id} className="relative">
                    <span className={`absolute -start-[17px] top-3 w-3 h-3 rounded-full border-2 border-white shadow-xs ${h.endDate ? 'bg-slate-400' : 'bg-emerald-500'}`} />
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 font-bold text-slate-700">
                          {h.effectiveDate} {dirArrow} {h.endDate || (isAr ? 'الحالي' : 'Present')}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                          h.endDate ? 'bg-slate-100 text-slate-500 border-slate-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>
                          {h.endDate ? (isAr ? 'سابق' : 'Closed') : (isAr ? 'ساري' : 'Active')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                        <span>{isAr ? 'الأساسي:' : 'Base:'} <strong>{fmtMoney(h.baseSalary)}</strong></span>
                        <span className="text-sky-700">{isAr ? 'بدلات شهرية:' : 'Mo Alw:'} <strong>{fmtMoney(h.monthlyAllowance ?? h.allowances ?? 0)}</strong></span>
                        <span className="text-violet-700">{isAr ? 'بدلات يومية:' : 'Daily Alw:'} <strong>{fmtMoney(h.dailyAllowance ?? 0)}/d</strong></span>
                        {h.paymentMethod && (
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            h.paymentMethod === 'bank_transfer' ? 'bg-indigo-50 text-indigo-700' : 'bg-emerald-50 text-emerald-700'
                          }`}>
                            {h.paymentMethod === 'bank_transfer' ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'نقدي' : 'Cash')}
                          </span>
                        )}
                      </div>
                      {h.reason && <div className="text-slate-700 font-semibold">{h.reason}</div>}
                      <div className="text-[10px] text-slate-400">
                        {isAr ? 'بواسطة:' : 'By:'} <strong className="text-slate-600">{h.changedByName || h.changedBy || 'System'}</strong>
                        {h.changedAt && <span className="ms-2 font-mono" dir="ltr">{String(h.changedAt).replace('T', ' ').slice(0, 19)}</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {chipsModal && (
        <PayrollChipsPickerModal
          isOpen={Boolean(chipsModal)}
          onClose={() => setChipsModal(null)}
          mode={chipsModal.mode}
          initialChannel={chipsModal.channel}
          lockChannel={Boolean(chipsModal.lockChannel)}
          initialRunId={currentRun?.id || ''}
          initialMonthKey={monthKey}
          cashSafes={cashSafes}
          bankAccounts={bankAccounts}
          onSuccess={() => setChipsModal(null)}
        />
      )}
    </div>
  );
}

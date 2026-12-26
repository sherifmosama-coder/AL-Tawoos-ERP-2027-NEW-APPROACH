import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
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
} from 'lucide-react';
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
  computeMonthlyGrossSalary,
  computeEmployeePayrollLine,
  summarizePayrollLines,
} from '../../utils/hrPayrollHelpers';
import { getTodayIsoDate } from '../../utils/hrHelpers';

function getInitialSubTab() {
  if (typeof window === 'undefined') return 'run';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const sp = new URLSearchParams(hash.slice(qIdx + 1));
    const st = sp.get('subTab');
    if (['structures', 'run', 'bank'].includes(st)) return st;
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

  const canManageSalaries = canAccessAction(permissions, 'hr_payroll', 'canManageSalaries', currentUser);
  const canRunPayroll = canAccessAction(permissions, 'hr_payroll', 'canRunPayroll', currentUser);
  const canViewBankDetails =
    Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') ||
    canAccessAction(permissions, 'employees', 'canViewBankDetails', currentUser);

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [monthKey, setMonthKey] = useState(() => getTodayIsoDate().slice(0, 7));
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [employees, setEmployees] = useState([]);
  const [insuranceRecords, setInsuranceRecords] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [salaryAdjustments, setSalaryAdjustments] = useState([]);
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
  const [disburseModal, setDisburseModal] = useState(null);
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

    return () => {
      uCfg(); uEmp(); uIns(); uAtt(); uLv(); uAdj(); uCust(); uPay(); uSafe(); uBank();
    };
  }, []);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status !== 'inactive' && e.isActive !== false),
    [employees]
  );

  const currentRun = useMemo(
    () => payrollRuns.find((r) => r.id === `PAY-${monthKey}` || r.monthKey === monthKey) || null,
    [payrollRuns, monthKey]
  );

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
          notes: l.notes || '',
        };
      });
      setDraftOverrides(nextOv);
    } else {
      setDraftLines([]);
      setDraftOverrides({});
    }
  }, [monthKey, currentRun?.id, currentRun?.updatedAt]);

  const runIsLocked = Boolean(currentRun && ['approved', 'paid'].includes(currentRun.status));

  const handleAutoCalculate = () => {
    const computed = activeEmployees
      .map((emp) =>
        computeEmployeePayrollLine({
          employee: emp,
          hrConfig,
          socialInsuranceRecords: insuranceRecords,
          attendanceLogs,
          leaveRequests,
          salaryAdjustments,
          custodyLedgerDoc: custodyLedgers[`CUST-${emp.id}`] || null,
          monthKey,
          overrides: draftOverrides[emp.id] || {},
        })
      )
      .sort((a, b) => String(a.employeeNameAr).localeCompare(String(b.employeeNameAr)));
    setDraftLines(computed);
    toast.info(
      isAr
        ? `تم احتساب رواتب ${computed.length} موظف لشهر ${monthKey}.`
        : `Calculated payroll for ${computed.length} employees (${monthKey}).`
    );
  };

  const updateLineOverride = (empId, field, value) => {
    const emp = activeEmployees.find((e) => e.id === empId);
    if (!emp) return;
    const nextOv = {
      ...(draftOverrides[empId] || {}),
      [field]: value,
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
    setDraftLines((prev) => prev.map((l) => (l.employeeId === empId ? recalc : l)));
  };

  const displayedLines = runIsLocked ? currentRun?.lines || [] : draftLines;
  const runTotals = useMemo(() => summarizePayrollLines(displayedLines), [displayedLines]);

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

  const openSalaryModal = (emp) => {
    const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
    setSalaryModal({
      employee: emp,
      baseSalary: s.baseSalary,
      incentives: s.incentives,
      bonuses: s.bonuses,
      allowances: s.allowances,
      expenseBucket: s.expenseBucket,
      contractArticles: s.contractArticles,
      effectiveDate: s.effectiveDate || getTodayIsoDate(),
      reason: '',
      history: Array.isArray(emp?.hrProfile?.salaryHistory) ? emp.hrProfile.salaryHistory : [],
    });
  };

  const saveSalaryStructure = async () => {
    if (!salaryModal?.employee) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveSalaryStructure');
      await fn({
        employeeId: salaryModal.employee.id,
        salaryStructure: {
          baseSalary: Number(salaryModal.baseSalary) || 0,
          incentives: Number(salaryModal.incentives) || 0,
          bonuses: Number(salaryModal.bonuses) || 0,
          allowances: Number(salaryModal.allowances) || 0,
          expenseBucket: salaryModal.expenseBucket,
          contractArticles: salaryModal.contractArticles,
          effectiveDate: salaryModal.effectiveDate,
        },
        reason: salaryModal.reason,
        currentUser,
      });
      toast.success(isAr ? 'تم حفظ هيكل الراتب وتسجيل التاريخ.' : 'Salary structure updated & logged.');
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

  // ---------- BANK TRANSFER REVIEW ----------
  const bankTransferEmployees = useMemo(
    () => activeEmployees.filter((e) => e?.hrProfile?.paymentMethod === 'bank_transfer'),
    [activeEmployees]
  );

  const exportBankCsv = () => {
    const header = ['Employee Code', 'Name (AR)', 'Name (EN)', 'Bank Name', 'Branch', 'Account Number', 'IBAN', 'Customer ID', 'Net Pay'];
    const rows = bankTransferEmployees.map((e) => {
      const b = e?.hrProfile?.bankAccount || {};
      const line = displayedLines.find((l) => l.employeeId === e.id);
      return [
        e.employeeCode || e.id,
        e.nameAr || '',
        e.nameEn || '',
        b.bankName || '',
        b.branch || '',
        b.accountNumber || '',
        b.iban || '',
        b.customerId || '',
        line ? line.netPay : '',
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
                : currentRun.status === 'approved'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : currentRun.status === 'reversed'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              {currentRun.status}
            </span>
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
                  <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'إجمالي الشامل الشهري' : 'Total Monthly Gross'}</div>
                  <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">{fmtMoney(structureKpis.totalGross)}</div>
                </div>
              </div>

              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search name or code...'}
                  className="w-full ps-9 pe-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'حساب المصروف' : 'Expense Bucket'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الأساسي' : 'Base'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'حوافز / بدلات' : 'Inc. / Allow.'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الإجمالي' : 'Gross'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'ساري من' : 'Effective'}</th>
                      <th className="py-2.5 px-3 text-end">{isAr ? 'تعديل' : 'Adjust'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStructureEmployees.map((emp) => {
                      const s = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure);
                      const gross = computeMonthlyGrossSalary(s);
                      const bucketMeta = HR_EXPENSE_BUCKETS_MAP[s.expenseBucket] || HR_EXPENSE_BUCKETS_MAP.admin;
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </td>
                          <td className="py-2.5 px-3 text-[11px] font-semibold text-slate-700">
                            {isAr ? bucketMeta.labelAr : bucketMeta.labelEn}
                          </td>
                          <td className="py-2.5 px-3 font-mono">{fmtMoney(s.baseSalary)}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">{fmtMoney(s.incentives + s.bonuses + s.allowances)}</td>
                          <td className="py-2.5 px-3 font-mono font-black text-emerald-800">{fmtMoney(gross)}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">{s.effectiveDate || '—'}</td>
                          <td className="py-2.5 px-3 text-end">
                            <button
                              type="button"
                              disabled={!canManageSalaries}
                              onClick={() => openSalaryModal(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer disabled:opacity-40"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>{isAr ? 'تعديل الراتب' : 'Adjust'}</span>
                            </button>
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
                  {currentRun?.status === 'draft' && canRunPayroll && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleApproveRun}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isAr ? 'اعتماد وترحيل GL' : 'Approve & Post GL'}</span>
                    </button>
                  )}
                  {currentRun?.status === 'approved' && canRunPayroll && !currentRun.cashPaid && runTotals.cashNetTotal > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDisburseModal({
                          channel: 'cash',
                          safeId: cashSafes[0]?.id || '',
                          bankAccountId: '',
                          paymentDate: getTodayIsoDate(),
                          referenceNumber: '',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Banknote className="w-4 h-4" />
                      <span>{isAr ? `صرف نقدي (${fmtMoney(runTotals.cashNetTotal)})` : `Disburse Cash (${fmtMoney(runTotals.cashNetTotal)})`}</span>
                    </button>
                  )}
                  {currentRun?.status === 'approved' && canRunPayroll && !currentRun.bankPaid && runTotals.bankNetTotal > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDisburseModal({
                          channel: 'bank',
                          safeId: '',
                          bankAccountId: bankAccounts[0]?.id || '',
                          paymentDate: getTodayIsoDate(),
                          referenceNumber: '',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Landmark className="w-4 h-4" />
                      <span>{isAr ? `تحويل بنكي (${fmtMoney(runTotals.bankNetTotal)})` : `Disburse Bank (${fmtMoney(runTotals.bankNetTotal)})`}</span>
                    </button>
                  )}
                  {currentRun?.status === 'approved' && canRunPayroll && !currentRun.cashPaid && !currentRun.bankPaid && (
                    <button
                      type="button"
                      onClick={() => setReverseModal({ reason: '' })}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{isAr ? 'عكس القيد' : 'Reverse'}</span>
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
                    <button
                      type="button"
                      onClick={() => setPayslipModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      <span>{isAr ? 'قسائم الرواتب' : 'Payslips'}</span>
                    </button>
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
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'أساسي+حوافز' : 'Fixed'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'إضافي' : 'OT'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'تسوية +' : 'Bonus ±'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'غياب/تأخير' : 'Abs/Late'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'خصم آخر' : 'Other Ded'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'تأمين موظف' : 'Emp SI'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'سلفة' : 'Loan Ded'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'الصافي' : 'Net Pay'}</th>
                        <th className="py-2 px-2.5 text-start">{isAr ? 'الطريقة' : 'Method'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedLines.map((l) => (
                        <tr key={l.employeeId} className="hover:bg-slate-50/70">
                          <td className="py-2 px-2.5">
                            <div className="font-bold text-slate-900">{isAr ? l.employeeNameAr : l.employeeNameEn}</div>
                            <CopyableCode code={l.employeeCode || l.employeeId} />
                          </td>
                          <td className="py-2 px-2.5 font-mono">{fmtMoney(Number(l.baseSalary || 0) + Number(l.incentives || 0) + Number(l.bonuses || 0) + Number(l.allowances || 0))}</td>
                          <td className="py-2 px-2.5 font-mono text-indigo-700">{fmtMoney(l.overtimePay)}</td>
                          <td className="py-2 px-2.5">
                            {runIsLocked || !canRunPayroll ? (
                              <span className="font-mono">{fmtMoney(l.bonusAdjustment)}</span>
                            ) : (
                              <input
                                type="number"
                                className="w-20 px-1.5 py-1 border border-slate-200 rounded font-mono text-[11px]"
                                value={l.bonusAdjustment ?? 0}
                                onChange={(e) => updateLineOverride(l.employeeId, 'bonusAdjustment', e.target.value)}
                              />
                            )}
                          </td>
                          <td className="py-2 px-2.5 font-mono text-rose-600">{fmtMoney(Number(l.absenceDeduction || 0) + Number(l.lateDeduction || 0) + Number(l.unpaidLeaveDeduction || 0))}</td>
                          <td className="py-2 px-2.5">
                            {runIsLocked || !canRunPayroll ? (
                              <span className="font-mono">{fmtMoney(l.otherDeductions)}</span>
                            ) : (
                              <input
                                type="number"
                                min="0"
                                className="w-20 px-1.5 py-1 border border-slate-200 rounded font-mono text-[11px]"
                                value={l.otherDeductions ?? 0}
                                onChange={(e) => updateLineOverride(l.employeeId, 'otherDeductions', e.target.value)}
                              />
                            )}
                          </td>
                          <td className="py-2 px-2.5 font-mono text-sky-700">{fmtMoney(l.employeeSiShare)}</td>
                          <td className="py-2 px-2.5">
                            {runIsLocked || !canRunPayroll ? (
                              <span className="font-mono">{fmtMoney(l.loanDeduction)}</span>
                            ) : (
                              <div className="space-y-0.5">
                                <input
                                  type="number"
                                  min="0"
                                  max={l.availableAdvanceBalance || 0}
                                  disabled={!(l.availableAdvanceBalance > 0)}
                                  className="w-20 px-1.5 py-1 border border-slate-200 rounded font-mono text-[11px] disabled:bg-slate-100"
                                  value={l.loanDeduction ?? 0}
                                  onChange={(e) => updateLineOverride(l.employeeId, 'loanDeduction', e.target.value)}
                                />
                                {l.availableAdvanceBalance > 0 && (
                                  <div className="text-[9px] text-amber-700 font-mono">max {fmtMoney(l.availableAdvanceBalance)}</div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2.5 font-mono font-black text-emerald-800">{fmtMoney(l.netPay)}</td>
                          <td className="py-2 px-2.5">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              l.paymentMethod === 'bank_transfer'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}>
                              {l.paymentMethod === 'bank_transfer' ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'نقدي' : 'Cash')}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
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
                          {bankTransferEmployees.map((e) => {
                            const b = e?.hrProfile?.bankAccount || {};
                            const line = displayedLines.find((l) => l.employeeId === e.id);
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
                                  {line ? fmtMoney(line.netPay) : '—'}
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
        </div>
      </div>

      {/* SALARY ADJUSTMENT MODAL */}
      {salaryModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setSalaryModal(null)}
          title={`${isAr ? 'تعديل هيكل الراتب — ' : 'Salary Adjustment — '}${isAr ? salaryModal.employee.nameAr || salaryModal.employee.nameEn : salaryModal.employee.nameEn || salaryModal.employee.nameAr}`}
          maxWidthClass="sm:max-w-2xl"
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الأساسي' : 'Base Salary'}</span>
                <input type="number" min="0" value={salaryModal.baseSalary} onChange={(e) => setSalaryModal((p) => ({ ...p, baseSalary: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'حوافز' : 'Incentives'}</span>
                <input type="number" min="0" value={salaryModal.incentives} onChange={(e) => setSalaryModal((p) => ({ ...p, incentives: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'مكافآت ثابتة' : 'Bonuses'}</span>
                <input type="number" min="0" value={salaryModal.bonuses} onChange={(e) => setSalaryModal((p) => ({ ...p, bonuses: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'بدلات' : 'Allowances'}</span>
                <input type="number" min="0" value={salaryModal.allowances} onChange={(e) => setSalaryModal((p) => ({ ...p, allowances: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
            </div>

            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 flex items-center justify-between">
              <span className="font-bold text-emerald-800">{isAr ? 'إجمالي الراتب الشامل:' : 'New Monthly Gross:'}</span>
              <span className="font-mono font-black text-emerald-900 text-sm">
                {fmtMoney((Number(salaryModal.baseSalary) || 0) + (Number(salaryModal.incentives) || 0) + (Number(salaryModal.bonuses) || 0) + (Number(salaryModal.allowances) || 0))} EGP
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'مركز حساب المصروف' : 'GL Expense Bucket'}</span>
                <select value={salaryModal.expenseBucket} onChange={(e) => setSalaryModal((p) => ({ ...p, expenseBucket: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                  {HR_EXPENSE_BUCKETS.map((b) => (
                    <option key={b.value} value={b.value}>{isAr ? b.labelAr : b.labelEn}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'تاريخ السريان' : 'Effective Date'}</span>
                <input type="date" dir="ltr" value={salaryModal.effectiveDate} onChange={(e) => setSalaryModal((p) => ({ ...p, effectiveDate: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
            </div>

            <input type="text" placeholder={isAr ? 'بنود العقد المرجعية (اختياري)' : 'Contract articles reference (optional)'} value={salaryModal.contractArticles} onChange={(e) => setSalaryModal((p) => ({ ...p, contractArticles: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <textarea rows={2} placeholder={isAr ? 'سبب التعديل...' : 'Adjustment reason...'} value={salaryModal.reason} onChange={(e) => setSalaryModal((p) => ({ ...p, reason: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />

            {salaryModal.history?.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-black text-slate-700">
                  <History className="w-3.5 h-3.5" />
                  <span>{isAr ? 'سجل التعديلات التاريخي' : 'Salary Change History'}</span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5">
                  {salaryModal.history.map((h) => (
                    <div key={h.id} className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div>
                        <span className="font-mono font-bold text-slate-800">{fmtMoney(h.prevGross)} → {fmtMoney(h.newGross)}</span>
                        <span className="text-slate-500 ms-2">{h.reason}</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400" dir="ltr">{h.effectiveDate}</span>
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
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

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
                  options={bankAccounts.map((b) => ({ value: b.id, label: `${b.nameAr || b.bankName || b.id} (${fmtMoney(b.currentBalance)})` }))}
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

      {/* PRINTABLE PAYSLIPS MODAL */}
      {payslipModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setPayslipModal(null)}
          title={`${isAr ? 'قسائم الرواتب — ' : 'Payslips — '}${monthKey}`}
          maxWidthClass="sm:max-w-3xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="flex justify-end print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isAr ? 'طباعة' : 'Print'}</span>
              </button>
            </div>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto print:max-h-none">
              {displayedLines.map((l) => (
                <div key={l.employeeId} className="border border-slate-300 rounded-xl p-3 space-y-1.5 break-inside-avoid">
                  <div className="flex justify-between font-black text-slate-900">
                    <span>{isAr ? l.employeeNameAr : l.employeeNameEn} ({l.employeeCode})</span>
                    <span className="font-mono text-emerald-800">{fmtMoney(l.netPay)} EGP</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-600">
                    <span>{isAr ? 'الأساسي:' : 'Base:'} {fmtMoney(l.baseSalary)}</span>
                    <span>{isAr ? 'الإضافي:' : 'OT:'} {fmtMoney(l.overtimePay)}</span>
                    <span>{isAr ? 'تأمين موظف:' : 'Emp SI:'} -{fmtMoney(l.employeeSiShare)}</span>
                    <span>{isAr ? 'سلف:' : 'Loan:'} -{fmtMoney(l.loanDeduction)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </ResponsiveModal>
      )}
    </div>
  );
}

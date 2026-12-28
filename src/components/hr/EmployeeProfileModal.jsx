import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  User,
  Wallet,
  Calendar,
  ShieldCheck,
  CreditCard,
  ExternalLink,
  Pencil,
  Banknote,
  Landmark,
  Clock,
  Lock,
} from 'lucide-react';
import { db } from '../../firebase';
import { canAccessAction } from '../../config/appArchitecture';
import ResponsiveModal from '../ResponsiveModal';
import CopyableCode from '../CopyableCode';
import {
  DEFAULT_HR_CONFIG,
  normalizeHrConfig,
  computeEmployeeLeaveBalances,
  computeSocialInsuranceContribution,
  isEmployeeUnderUmbrella,
  HR_LEAVE_TYPES_MAP,
  HR_ATTENDANCE_TYPES_MAP,
} from '../../utils/hrDrop2And3Helpers';
import {
  HR_EXPENSE_BUCKETS_MAP,
  normalizeSalaryStructure,
  summarizeAllowanceItems,
  normalizeContinuousSalaryHistory,
} from '../../utils/hrPayrollHelpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function hasTabAccess(permissions, tabId, isGeneralAdmin) {
  if (isGeneralAdmin) return true;
  if (!permissions) return false;
  if (permissions.modules && typeof permissions.modules[tabId] === 'boolean') {
    return permissions.modules[tabId];
  }
  if (typeof permissions[tabId] === 'boolean') return permissions[tabId];
  return false;
}

export default function EmployeeProfileModal({
  isOpen,
  onClose,
  employee,
  currentUser,
  permissions,
  employeesList = [],
  departmentsMap = {},
  onEdit,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );

  const empId = String(employee?.id || '').trim();
  const canViewEmployees = hasTabAccess(permissions, 'employees', isGeneralAdmin);
  const canViewBankDetails =
    isGeneralAdmin || canAccessAction(permissions, 'employees', 'canViewBankDetails', currentUser);
  const canEditEmployee =
    isGeneralAdmin ||
    canAccessAction(permissions, 'employees', 'canEditEmployee', currentUser) ||
    canAccessAction(permissions, 'employees', 'canManageEmployees', currentUser);
  const canViewSalary = hasTabAccess(permissions, 'hr_payroll', isGeneralAdmin);
  const canViewInsurance = hasTabAccess(permissions, 'hr_insurance', isGeneralAdmin);
  const canViewFinanceCustodies = hasTabAccess(permissions, 'custodies_advances', isGeneralAdmin);
  const canViewInstallments = canViewFinanceCustodies || canViewSalary;

  const canViewAttendanceTab = hasTabAccess(permissions, 'hr_attendance', isGeneralAdmin);
  const inAttendanceUmbrella = useMemo(() => {
    if (!canViewAttendanceTab || !employee) return false;
    if (isGeneralAdmin) return true;
    const isSelf =
      String(currentUser?.employeeId || '') === empId ||
      String(employee?.userId || '') === String(currentUser?.id || '');
    if (isSelf) return true;
    const actorEmpId = String(
      currentUser?.employeeId ||
        employeesList.find((e) => e.userId === currentUser?.id)?.id ||
        ''
    );
    return isEmployeeUnderUmbrella(actorEmpId, empId, employeesList, isGeneralAdmin);
  }, [canViewAttendanceTab, isGeneralAdmin, currentUser, employee, empId, employeesList]);

  const availableTabs = useMemo(() => {
    const tabs = [];
    if (canViewEmployees) tabs.push({ id: 'overview', labelAr: 'البيانات الأساسية', labelEn: 'Overview', icon: User });
    if (canViewSalary) tabs.push({ id: 'salary', labelAr: 'الراتب والتاريخ', labelEn: 'Salary & History', icon: Wallet });
    if (inAttendanceUmbrella) tabs.push({ id: 'attendance', labelAr: 'الإجازات والحضور', labelEn: 'Leaves & Attendance', icon: Calendar });
    if (canViewInsurance) tabs.push({ id: 'insurance', labelAr: 'التأمينات', labelEn: 'Insurance', icon: ShieldCheck });
    if (canViewInstallments) tabs.push({ id: 'installments', labelAr: 'السلف والأقساط', labelEn: 'Loans & Installments', icon: CreditCard });
    return tabs;
  }, [canViewEmployees, canViewSalary, inAttendanceUmbrella, canViewInsurance, canViewInstallments]);

  const [activeTab, setActiveTab] = useState('');
  useEffect(() => {
    if (!isOpen) return;
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(availableTabs[0].id);
    }
  }, [isOpen, availableTabs, activeTab]);

  // Lazy Firestore subscriptions ONLY for authorized sections
  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [attLogs, setAttLogs] = useState([]);
  const [leaveReqs, setLeaveReqs] = useState([]);
  const [siRecords, setSiRecords] = useState([]);
  const [advances, setAdvances] = useState([]);
  const [ledgerDoc, setLedgerDoc] = useState(null);

  useEffect(() => {
    if (!isOpen || !empId) return undefined;
    const unsubs = [];

    if (inAttendanceUmbrella || canViewSalary || canViewInsurance) {
      unsubs.push(
        onSnapshot(doc(db, 'system_config', 'hr_config'), (s) => {
          setHrConfig(normalizeHrConfig(s.exists() ? s.data() || {} : DEFAULT_HR_CONFIG));
        }, () => {})
      );
    }
    if (inAttendanceUmbrella) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'hr_attendance_logs'), where('employeeId', '==', empId)),
          (s) => {
            const list = s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
            list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
            setAttLogs(list.slice(0, 20));
          },
          () => setAttLogs([])
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'hr_leave_requests'), where('employeeId', '==', empId)),
          (s) => {
            const list = s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
            list.sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
            setLeaveReqs(list);
          },
          () => setLeaveReqs([])
        )
      );
    }
    if (canViewInsurance) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'hr_insurance_records'), where('employeeId', '==', empId)),
          (s) => {
            const list = s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
            list.sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
            setSiRecords(list);
          },
          () => setSiRecords([])
        )
      );
    }
    if (canViewInstallments) {
      unsubs.push(
        onSnapshot(doc(db, 'custody_ledger', `CUST-${empId}`), (s) => {
          setLedgerDoc(s.exists() ? s.data() || null : null);
        }, () => setLedgerDoc(null))
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'custodies_and_advances'), where('workerId', '==', empId)),
          (s) => {
            const list = s.docs
              .map((d) => ({ id: d.id, ...(d.data() || {}) }))
              .filter((a) => a.type === 'salary_advance' && !String(a.id || '').startsWith('PLAN-'));
            list.sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));
            setAdvances(list);
          },
          () => setAdvances([])
        )
      );
    }

    return () => unsubs.forEach((u) => u && u());
  }, [isOpen, empId, inAttendanceUmbrella, canViewSalary, canViewInsurance, canViewInstallments]);

  if (!isOpen || !employee) return null;

  const deptId = employee.departmentId || (Array.isArray(employee.departmentIds) ? employee.departmentIds[0] : '') || '';
  const dept = departmentsMap[deptId] || {};
  const deptName = isAr ? (dept.nameAr || dept.name || deptId || '—') : (dept.nameEn || dept.name || deptId || '—');
  const manager = employeesList.find((e) => e.id === employee.managerEmployeeId || e.id === employee.hrProfile?.managerId);
  const collar = String(employee?.hrProfile?.collar || employee?.collar || (employee?.employeeType === 'worker' || employee?.isWorker ? 'basic' : 'pro')).toLowerCase() === 'basic' ? 'basic' : 'pro';
  const struct = normalizeSalaryStructure(employee?.hrProfile?.salaryStructure);
  const alwSum = summarizeAllowanceItems(struct.allowanceItems);
  const salaryHistory = normalizeContinuousSalaryHistory(employee?.hrProfile?.salaryHistory);
  const payMethod = employee?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';
  const bankAcc = employee?.hrProfile?.bankAccount || {};
  const liveEmployee = employeesList.find((e) => e.id === empId) || employee;
  const currentYear = new Date().getFullYear();
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonthKey = todayIso.slice(0, 7);

  const leaveBalances =
    inAttendanceUmbrella
      ? computeEmployeeLeaveBalances(empId, leaveReqs, hrConfig?.workPolicies || {}, currentYear, liveEmployee)
      : null;

  const siRows = canViewInsurance
    ? siRecords.map((rec) => {
        const isClosed = Boolean(rec.endDate && rec.endDate < todayIso);
        const isCancelled = String(rec.status || '').toLowerCase() === 'cancelled';
        const targetMonthKey = isClosed ? rec.endDate.slice(0, 7) : currentMonthKey;
        const calc = computeSocialInsuranceContribution(rec, hrConfig, targetMonthKey);
        return { rec, calc, isClosed, isCancelled, targetMonthKey };
      })
    : [];
  const activeSiRow = siRows.find((r) => !r.isCancelled && r.calc.activeInMonth && !r.isClosed) || null;

  const openAdvanceBalance = Math.max(0, Number(ledgerDoc?.currentAdvanceBalance || 0));

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      isAr={isAr}
      maxWidthClass="sm:max-w-3xl"
      title={isAr ? (employee.nameAr || employee.nameEn || empId) : (employee.nameEn || employee.nameAr || empId)}
      subtitle={`${employee.employeeCode || empId} · ${deptName}`}
    >
      <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <CopyableCode code={employee.employeeCode || empId} />
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${collar === 'basic' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-indigo-50 text-indigo-800 border-indigo-200'}`}>
              {collar === 'basic' ? (isAr ? 'عامل (WOR)' : 'Blue Collar (WOR)') : (isAr ? 'موظف (EMP)' : 'White Collar (EMP)')}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
              {employee.status === 'inactive' ? (isAr ? 'غير نشط' : 'Inactive') : (isAr ? 'نشط' : 'Active')}
            </span>
          </div>
          {canEditEmployee && onEdit && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(employee);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isAr ? 'تعديل الملف' : 'Edit Profile'}</span>
            </button>
          )}
        </div>

        {availableTabs.length === 0 ? (
          <div className="p-8 text-center text-slate-500 flex flex-col items-center gap-2">
            <Lock className="w-6 h-6 text-slate-400" />
            <span className="font-bold">{isAr ? 'ليس لديك صلاحية عرض أقسام هذا الملف.' : 'You do not have permission to view sections of this profile.'}</span>
          </div>
        ) : (
          <>
            {/* RBAC-Filtered Tabs */}
            <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
              {availableTabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{isAr ? t.labelAr : t.labelEn}</span>
                  </button>
                );
              })}
            </div>

            {/* 1. OVERVIEW */}
            {activeTab === 'overview' && canViewEmployees && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'القسم' : 'Department'}</div>
                    <div className="font-bold text-slate-900 mt-0.5">{deptName}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'المدير المباشر' : 'Direct Manager'}</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {manager ? (isAr ? manager.nameAr || manager.nameEn : manager.nameEn || manager.nameAr) : '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'تاريخ التعيين' : 'Hire Date'}</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">{employee.hrProfile?.hireDate || employee.hireDate || '—'}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'مواعيد العمل' : 'Shift Hours'}</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        {employee.hrProfile?.workStartTime || hrConfig?.workPolicies?.workStartTime || '08:00'} — {employee.hrProfile?.workEndTime || hrConfig?.workPolicies?.workEndTime || '17:00'}
                      </span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'طريقة الصرف الافتراضية' : 'Default Payment Method'}</div>
                    <div className="mt-1">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${payMethod === 'bank_transfer' ? 'bg-indigo-50 text-indigo-800 border-indigo-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`}>
                        {payMethod === 'bank_transfer' ? <Landmark className="w-3 h-3" /> : <Banknote className="w-3 h-3" />}
                        {payMethod === 'bank_transfer' ? (isAr ? 'تحويل بنكي' : 'Bank Transfer') : (isAr ? 'نقدي' : 'Cash')}
                      </span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'الهاتف' : 'Phone'}</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">{employee.phone || employee.mobile || '—'}</div>
                  </div>
                </div>

                {canViewBankDetails && payMethod === 'bank_transfer' && (
                  <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-1.5">
                    <div className="text-[11px] font-black text-indigo-900">{isAr ? 'بيانات الحساب البنكي' : 'Bank Account Details'}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div><span className="text-slate-500">{isAr ? 'البنك: ' : 'Bank: '}</span><strong>{bankAcc.bankName || '—'}</strong></div>
                      <div><span className="text-slate-500">{isAr ? 'الفرع: ' : 'Branch: '}</span><strong>{bankAcc.branch || '—'}</strong></div>
                      <div><span className="text-slate-500">{isAr ? 'رقم الحساب: ' : 'Account #: '}</span><strong className="font-mono">{bankAcc.accountNumber || '—'}</strong></div>
                      <div><span className="text-slate-500">IBAN: </span><strong className="font-mono">{bankAcc.iban || '—'}</strong></div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. SALARY & HISTORY */}
            {activeTab === 'salary' && canViewSalary && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'الراتب الأساسي' : 'Base Salary'}</div>
                    <div className="font-mono font-black text-slate-900 mt-0.5">{fmtMoney(struct.baseSalary)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-sky-50/60 border border-sky-200">
                    <div className="text-[10px] font-bold text-sky-700">{isAr ? 'بدلات شهرية' : 'Monthly Allow.'}</div>
                    <div className="font-mono font-black text-sky-900 mt-0.5">{fmtMoney(alwSum.monthlyTotal)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200">
                    <div className="text-[10px] font-bold text-indigo-700">{isAr ? 'بدل يومي / يوم' : 'Daily Allow./d'}</div>
                    <div className="font-mono font-black text-indigo-900 mt-0.5">{fmtMoney(alwSum.dailyRateTotal)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'بند التكلفة' : 'Expense Bucket'}</div>
                    <div className="font-bold text-slate-800 mt-0.5">
                      {HR_EXPENSE_BUCKETS_MAP[struct.expenseBucket]
                        ? (isAr ? HR_EXPENSE_BUCKETS_MAP[struct.expenseBucket].labelAr : HR_EXPENSE_BUCKETS_MAP[struct.expenseBucket].labelEn)
                        : struct.expenseBucket}
                    </div>
                  </div>
                </div>

                {struct.allowanceItems.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 font-black text-slate-700 text-[11px]">
                      {isAr ? 'تفاصيل البدلات' : 'Allowance Breakdown'}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {struct.allowanceItems.map((it) => (
                        <div key={it.id} className="px-3 py-2 flex items-center justify-between">
                          <span className="font-bold text-slate-800">{it.label || '—'}</span>
                          <span className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${it.frequency === 'daily' ? 'bg-indigo-100 text-indigo-800' : 'bg-sky-100 text-sky-800'}`}>
                              {it.frequency === 'daily' ? (isAr ? 'يومي' : 'Daily') : (isAr ? 'شهري' : 'Monthly')}
                            </span>
                            <span className="font-mono font-bold text-slate-900">{fmtMoney(it.amount)}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 font-black text-slate-700 text-[11px]">
                    {isAr ? `سجل التعديلات (${salaryHistory.length})` : `Salary History (${salaryHistory.length})`}
                  </div>
                  {salaryHistory.length === 0 ? (
                    <div className="p-4 text-center text-slate-400">{isAr ? 'لا توجد تعديلات سابقة.' : 'No prior salary adjustments.'}</div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {salaryHistory.map((h, i) => (
                        <div key={h.id || i} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-800" dir="ltr">
                                {h.effectiveDate || '—'} → {h.endDate || (isAr ? 'مستمر' : 'Present')}
                              </span>
                              {!h.endDate && (
                                <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                                  {isAr ? 'حالي' : 'Active'}
                                </span>
                              )}
                              {h.paymentMethod && (
                                <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${h.paymentMethod === 'bank_transfer' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                                  {h.paymentMethod === 'bank_transfer' ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'نقدي' : 'Cash')}
                                </span>
                              )}
                            </div>
                            {h.reason && <div className="text-slate-500">{h.reason}</div>}
                          </div>
                          <div className="text-end font-mono space-y-0.5">
                            <div className="font-black text-slate-900">{fmtMoney(h.baseSalary)} EGP</div>
                            <div className="text-[10px] text-slate-500">
                              <span className="text-sky-700">{isAr ? 'شهري:' : 'Mo:'} {fmtMoney(h.monthlyAllowance ?? h.allowances ?? 0)}</span>
                              {Number(h.dailyAllowance || 0) > 0 && (
                                <span className="ms-2 text-indigo-700">{isAr ? 'يومي:' : 'Day:'} {fmtMoney(h.dailyAllowance)}</span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. LEAVES & ATTENDANCE */}
            {activeTab === 'attendance' && inAttendanceUmbrella && (
              <div className="space-y-3">
                {leaveBalances && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600 px-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{isAr ? `أرصدة الإجازات (${currentYear})` : `Leave Balances (${currentYear})`}</span>
                        {leaveBalances.period && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200" dir="ltr">
                            {leaveBalances.period.startDate} → {leaveBalances.period.endDate}
                          </span>
                        )}
                        {leaveBalances.openingCarryover?.days > 0 && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200 font-bold">
                            {isAr
                              ? `مرحّل (للتعويض): ${leaveBalances.openingCarryover.remainingDays}/${leaveBalances.openingCarryover.days}d`
                              : `Carryover (Encash-only): ${leaveBalances.openingCarryover.remainingDays}/${leaveBalances.openingCarryover.days}d`}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {Number(leaveBalances.unpaid?.approvedDays || 0) > 0 && (
                          <span className="font-mono text-rose-700 text-[10px]">
                            {isAr ? `بدون أجر: ${leaveBalances.unpaid.approvedDays} يوم` : `Unpaid: ${leaveBalances.unpaid.approvedDays}d`}
                          </span>
                        )}
                        <a
                          href={`#hr_attendance?subtab=leaves&view=balances&emp=${encodeURIComponent(empId)}`}
                          onClick={() => onClose()}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-bold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{isAr ? 'فتح في سجل الإجازات' : 'Open in HR → Leave Balances'}</span>
                        </a>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { key: 'annual', cls: 'bg-sky-50/60 border-sky-200 text-sky-900', labelCls: 'text-sky-700' },
                        { key: 'casual', cls: 'bg-indigo-50/60 border-indigo-200 text-indigo-900', labelCls: 'text-indigo-700' },
                        { key: 'sick', cls: 'bg-amber-50/60 border-amber-200 text-amber-900', labelCls: 'text-amber-700' },
                      ].map(({ key: lt, cls, labelCls }) => {
                        const b = leaveBalances[lt] || {};
                        const meta = HR_LEAVE_TYPES_MAP[lt];
                        const remaining = Number(b.remainingDays ?? 0);
                        const approved = Number(b.approvedDays ?? 0);
                        const pending = Number(b.pendingDays ?? 0);
                        const entitlement = Number(b.entitlement ?? 0);
                        return (
                          <div key={lt} className={`p-2.5 rounded-xl border text-center ${cls}`}>
                            <div className={`text-[10px] font-bold ${labelCls}`}>{isAr ? meta?.labelAr : meta?.labelEn}</div>
                            <div className="font-mono font-black text-base mt-0.5">{remaining}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {isAr ? `${approved} مستخدم / ${entitlement}` : `${approved} used / ${entitlement}`}
                            </div>
                            {pending > 0 && (
                              <div className="text-[9px] text-amber-700 font-bold mt-0.5 font-mono">
                                {isAr ? `${pending} معلق` : `${pending} pending`}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 font-black text-slate-700 text-[11px]">
                    {isAr ? `أحدث استثناءات الحضور (${attLogs.length})` : `Recent Attendance Exceptions (${attLogs.length})`}
                  </div>
                  {attLogs.length === 0 ? (
                    <div className="p-3 text-center text-slate-400">{isAr ? 'لا توجد استثناءات مسجلة.' : 'No attendance exceptions logged.'}</div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {attLogs.map((l) => {
                        const meta = HR_ATTENDANCE_TYPES_MAP[l.type];
                        return (
                          <div key={l.id} className="px-3 py-1.5 flex items-center justify-between text-[11px]">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-700">{l.date}</span>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta?.badgeCls || 'bg-slate-100 text-slate-700'}`}>
                                {isAr ? meta?.labelAr || l.type : meta?.labelEn || l.type}
                              </span>
                            </div>
                            <span className="text-slate-500 truncate max-w-[200px]">{l.notes || (l.lateMinutes ? `${l.lateMinutes}m` : l.overtimeMinutes ? `${l.overtimeMinutes}m` : '')}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. SOCIAL INSURANCE */}
            {activeTab === 'insurance' && canViewInsurance && (
              <div className="space-y-3">
                {activeSiRow && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[10px] font-bold text-slate-500">{isAr ? 'الأجر التأميني' : 'Insurable Wage'}</div>
                      <div className="font-mono font-black text-slate-900 mt-0.5">{fmtMoney(activeSiRow.calc.clampedWage)}</div>
                      {activeSiRow.calc.isClamped && (
                        <div className="text-[9px] text-amber-700 font-bold mt-0.5">
                          {activeSiRow.calc.clampedReason === 'below_min' ? (isAr ? 'حد أدنى قانوني' : 'Law min cap') : (isAr ? 'حد أقصى قانوني' : 'Law max cap')}
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-sky-50/60 border border-sky-200">
                      <div className="text-[10px] font-bold text-sky-700">
                        {isAr ? `حصة الموظف (${activeSiRow.calc.employeeRatePct}%)` : `Employee Share (${activeSiRow.calc.employeeRatePct}%)`}
                      </div>
                      <div className="font-mono font-black text-sky-900 mt-0.5">{fmtMoney(activeSiRow.calc.employeeShare)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200">
                      <div className="text-[10px] font-bold text-indigo-700">
                        {isAr ? `حصة الشركة (${activeSiRow.calc.companyRatePct}%)` : `Company Share (${activeSiRow.calc.companyRatePct}%)`}
                      </div>
                      <div className="font-mono font-black text-indigo-900 mt-0.5">{fmtMoney(activeSiRow.calc.companyShare)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
                      <div className="text-[10px] font-bold text-emerald-700">{isAr ? 'الإجمالي الشهري' : 'Total Monthly'}</div>
                      <div className="font-mono font-black text-emerald-900 mt-0.5">{fmtMoney(activeSiRow.calc.totalDue)}</div>
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 font-black text-slate-700 text-[11px]">
                    {isAr ? `فترات التأمينات الاجتماعية (${siRows.length})` : `Social Insurance Periods (${siRows.length})`}
                  </div>
                  {siRows.length === 0 ? (
                    <div className="p-6 text-center text-slate-400">{isAr ? 'لا توجد فترات تأمينية مسجلة.' : 'No social insurance periods recorded.'}</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {siRows.map(({ rec, calc, isClosed, isCancelled }) => (
                        <div key={rec.id} className="px-3 py-2.5 space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-slate-900" dir="ltr">
                                {rec.startDate || '—'} → {rec.endDate || (isAr ? 'مستمر' : 'Active')}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${
                                isCancelled
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : isClosed
                                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}>
                                {isCancelled ? (isAr ? 'ملغي' : 'Cancelled') : isClosed ? (isAr ? 'منتهي' : 'Ended') : (isAr ? 'ساري' : 'Active')}
                              </span>
                              {rec.insuranceNumber && (
                                <span className="text-slate-500 font-mono text-[10px]">#{rec.insuranceNumber}</span>
                              )}
                            </div>
                            <div className="font-mono font-bold text-slate-800">
                              {fmtMoney(rec.insurableWage)} EGP
                              {calc.isClamped && (
                                <span className="ms-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-sans font-bold">
                                  {calc.clampedReason === 'below_min' ? (isAr ? 'حد أدنى' : 'Min cap') : (isAr ? 'حد أقصى' : 'Max cap')}
                                </span>
                              )}
                            </div>
                          </div>
                          {!isCancelled && (
                            <div className="grid grid-cols-3 gap-2 pt-1 text-[10px]">
                              <div className="px-2 py-1 rounded-lg bg-sky-50 border border-sky-100 flex items-center justify-between">
                                <span className="text-sky-700 font-bold">{isAr ? `الموظف (${calc.employeeRatePct}%)` : `Emp (${calc.employeeRatePct}%)`}</span>
                                <span className="font-mono font-black text-sky-900">{fmtMoney(calc.employeeShare)}</span>
                              </div>
                              <div className="px-2 py-1 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-between">
                                <span className="text-indigo-700 font-bold">{isAr ? `الشركة (${calc.companyRatePct}%)` : `Comp (${calc.companyRatePct}%)`}</span>
                                <span className="font-mono font-black text-indigo-900">{fmtMoney(calc.companyShare)}</span>
                              </div>
                              <div className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-between">
                                <span className="text-emerald-700 font-bold">{isAr ? 'الإجمالي' : 'Total'}</span>
                                <span className="font-mono font-black text-emerald-900">{fmtMoney(calc.totalDue)}</span>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. LOANS & INSTALLMENTS */}
            {activeTab === 'installments' && canViewInstallments && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-purple-50 border border-purple-200">
                  <div>
                    <div className="text-[10px] font-bold text-purple-700">{isAr ? 'إجمالي رصيد السلف المفتوحة' : 'Total Open Advance Balance'}</div>
                    <div className="text-base font-mono font-black text-purple-900">{fmtMoney(openAdvanceBalance)} EGP</div>
                  </div>
                  {canViewFinanceCustodies && (
                    <a
                      href={`#custodies_advances?tab=installments&q=${encodeURIComponent(employee.employeeCode || employee.nameAr || empId)}`}
                      onClick={() => onClose()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{isAr ? 'فتح في المالية ← الأقساط' : 'Open in Finance → Installments'}</span>
                    </a>
                  )}
                </div>

                {advances.length === 0 ? (
                  <div className="p-6 text-center text-slate-400 border border-slate-200 rounded-xl">
                    {isAr ? 'لا توجد سلف أو أقساط مسجلة لهذا الموظف.' : 'No advances or installments recorded for this employee.'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {advances.map((adv) => {
                      const insts = Array.isArray(adv.installments) ? adv.installments : [];
                      const paidCount = insts.filter((x) => x && x.status === 'deducted').length;
                      return (
                        <div key={adv.id} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                          <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-2">
                              <CopyableCode code={adv.id} />
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                adv.status === 'reversed' ? 'bg-rose-100 text-rose-800'
                                : adv.status === 'settled' ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                              }`}>
                                {adv.status === 'reversed' ? (isAr ? 'معكوس' : 'Reversed') : adv.status === 'settled' ? (isAr ? 'مسواة' : 'Settled') : (isAr ? 'مفتوحة' : 'Open')}
                              </span>
                            </div>
                            <span className="font-mono font-bold text-slate-800">
                              {isAr ? 'المتبقي:' : 'Rem:'} <strong className="text-purple-800">{fmtMoney(adv.remainingAmount)}</strong> / {fmtMoney(adv.originalAmount)}
                            </span>
                          </div>
                          {insts.length > 0 && (
                            <div className="p-2.5 flex flex-wrap gap-1.5">
                              {insts.map((ins, idx) => (
                                <span
                                  key={ins.id || idx}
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
                              <span className="text-[10px] text-slate-400 self-center ms-auto font-mono">{paidCount}/{insts.length}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </ResponsiveModal>
  );
}

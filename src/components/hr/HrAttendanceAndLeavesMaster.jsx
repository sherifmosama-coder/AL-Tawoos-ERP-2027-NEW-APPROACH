import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Clock,
  Calendar,
  BarChart3,
  Plus,
  Trash2,
  Check,
  X,
  Pencil,
  CalendarDays,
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
import SearchableSelect from '../SearchableSelect';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import ResponsiveModal from '../ResponsiveModal';
import {
  DEFAULT_HR_CONFIG,
  HR_ATTENDANCE_TYPES,
  HR_ATTENDANCE_TYPES_MAP,
  HR_LEAVE_TYPES,
  HR_LEAVE_TYPES_MAP,
  normalizeHrConfig,
  computeAttendanceEntryMetrics,
  summarizeEmployeeMonthlyAttendance,
  countWorkingDaysBetween,
  computeEmployeeLeaveBalances,
  computeKpiWeightedScore,
  getKpiRatingTier,
} from '../../utils/hrDrop2And3Helpers';
import { getTodayIsoDate, getEmployeeManagerIds } from '../../utils/hrHelpers';

function getInitialSubTab() {
  if (typeof window === 'undefined') return 'attendance';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const sp = new URLSearchParams(hash.slice(qIdx + 1));
    const st = sp.get('subTab');
    if (['attendance', 'leaves', 'kpis'].includes(st)) return st;
  }
  return 'attendance';
}

export default function HrAttendanceAndLeavesMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const canManageAttendance = canAccessAction(permissions, 'hr_attendance', 'canManageAttendance', currentUser);
  const canManageLeaves = canAccessAction(permissions, 'hr_attendance', 'canManageLeaves', currentUser);
  const canManageKpis = canAccessAction(permissions, 'hr_attendance', 'canManageKpis', currentUser);

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [monthKey, setMonthKey] = useState(() => getTodayIsoDate().slice(0, 7));
  const [year, setYear] = useState(() => Number(getTodayIsoDate().slice(0, 4)));
  const [leaveView, setLeaveView] = useState('pending'); // 'pending' | 'all' | 'balances'
  const [kpiScopeFilter, setKpiScopeFilter] = useState('all');
  const [kpiPeriodFilter, setKpiPeriodFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');

  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [kpiRecords, setKpiRecords] = useState([]);
  const [loading, setLoading] = useState(true);

  const [attModal, setAttModal] = useState(null);
  const [leaveModal, setLeaveModal] = useState(null);
  const [leaveDecisionModal, setLeaveDecisionModal] = useState(null);
  const [kpiModal, setKpiModal] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onHash = () => setSubTab(getInitialSubTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const uCfg = onSnapshot(
      doc(db, 'system_config', 'hr_config'),
      (snap) => setHrConfig(normalizeHrConfig(snap.exists() ? snap.data() || {} : DEFAULT_HR_CONFIG)),
      () => {}
    );
    const uEmp = onSnapshot(
      collection(db, 'employees'),
      (snap) => setEmployees(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    const uDept = onSnapshot(
      collection(db, 'departments'),
      (snap) => setDepartments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    const uAtt = onSnapshot(
      collection(db, 'hr_attendance_logs'),
      (snap) => {
        setAttendanceLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
        setLoading(false);
      },
      () => setLoading(false)
    );
    const uLv = onSnapshot(
      collection(db, 'hr_leave_requests'),
      (snap) => setLeaveRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    const uKpi = onSnapshot(
      collection(db, 'hr_kpi_records'),
      (snap) => setKpiRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    return () => {
      uCfg();
      uEmp();
      uDept();
      uAtt();
      uLv();
      uKpi();
    };
  }, []);

  const employeeOptions = useMemo(
    () =>
      employees.map((e) => ({
        value: e.id,
        label: `${isAr ? e.nameAr || e.nameEn : e.nameEn || e.nameAr} (${e.employeeCode || e.id})`,
        searchText: `${e.nameAr || ''} ${e.nameEn || ''} ${e.employeeCode || ''} ${e.id}`,
      })),
    [employees, isAr]
  );

  const deptOptions = useMemo(
    () =>
      departments.map((d) => ({
        value: d.id,
        label: isAr ? d.nameAr || d.nameEn || d.id : d.nameEn || d.nameAr || d.id,
        searchText: `${d.nameAr || ''} ${d.nameEn || ''} ${d.code || ''}`,
      })),
    [departments, isAr]
  );

  const myEmployee = useMemo(
    () =>
      employees.find(
        (e) => e.id === currentUser?.id || String(e.linkedUserId || '') === String(currentUser?.id || '')
      ) || null,
    [employees, currentUser]
  );

  // ---------- ATTENDANCE ----------
  const monthLogs = useMemo(
    () =>
      attendanceLogs
        .filter((l) => {
          if (String(l.date || '').slice(0, 7) !== monthKey) return false;
          if (deptFilter !== 'all' && l.departmentId !== deptFilter) return false;
          return true;
        })
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    [attendanceLogs, monthKey, deptFilter]
  );

  const attSummary = useMemo(
    () => summarizeEmployeeMonthlyAttendance(monthLogs, hrConfig.workPolicies, monthKey),
    [monthLogs, hrConfig.workPolicies, monthKey]
  );

  const attPreview = useMemo(() => {
    if (!attModal) return null;
    return computeAttendanceEntryMetrics(attModal, hrConfig.workPolicies);
  }, [attModal, hrConfig.workPolicies]);

  const saveAttendance = async () => {
    if (!attModal?.employeeId || !attModal?.date) {
      toast.error(isAr ? 'اختر الموظف والتاريخ.' : 'Select employee and date.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpsertAttendanceLog');
      await fn({ logId: attModal.id || '', log: attModal, currentUser });
      toast.success(isAr ? 'تم تسجيل الحضور.' : 'Attendance saved.');
      setAttModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ السجل.' : 'Failed to save log.'));
    } finally {
      setSaving(false);
    }
  };

  const deleteAttendance = async (logId) => {
    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف سجل الحضور' : 'Delete Attendance Log',
      message: isAr ? 'حذف سجل الحضور؟' : 'Delete attendance log?',
      confirmText: isAr ? 'حذف' : 'Delete',
    });
    if (!ok) return;
    try {
      const fn = httpsCallable(functions, 'hrDeleteAttendanceLog');
      await fn({ logId, currentUser });
      toast.success(isAr ? 'تم الحذف.' : 'Deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحذف.' : 'Failed to delete.'));
    }
  };

  // ---------- LEAVES ----------
  const pendingLeaves = useMemo(
    () =>
      leaveRequests
        .filter((r) => r.status === 'pending')
        .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || ''))),
    [leaveRequests]
  );

  const yearLeaves = useMemo(
    () =>
      leaveRequests
        .filter((r) => String(r.startDate || '').slice(0, 4) === String(year))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [leaveRequests, year]
  );

  const leaveDaysPreview = useMemo(() => {
    if (!leaveModal?.startDate) return 0;
    return countWorkingDaysBetween(
      leaveModal.startDate,
      leaveModal.endDate || leaveModal.startDate,
      hrConfig.workPolicies
    );
  }, [leaveModal, hrConfig.workPolicies]);

  const modalEmpBalance = useMemo(() => {
    if (!leaveModal?.employeeId) return null;
    const yr = Number(String(leaveModal.startDate || year).slice(0, 4)) || year;
    return computeEmployeeLeaveBalances(leaveModal.employeeId, leaveRequests, hrConfig.workPolicies, yr);
  }, [leaveModal, leaveRequests, hrConfig.workPolicies, year]);

  const submitLeave = async () => {
    if (!leaveModal?.employeeId || !leaveModal?.startDate) {
      toast.error(isAr ? 'اختر الموظف وتاريخ البداية.' : 'Select employee and start date.');
      return;
    }
    if (leaveDaysPreview <= 0) {
      toast.error(isAr ? 'الفترة المختارة لا تحتوي على أيام عمل.' : 'No working days in selected range.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrSubmitLeaveRequest');
      const res = await fn({ request: leaveModal, currentUser });
      const created = res?.data?.request;
      if (created && created.status === 'pending') {
        await createActionRequired({
          actionType: 'hr_leave_pending_approval',
          docId: created.id,
          docNumber: created.id,
          title: `طلب إجازة بانتظار الاعتماد — ${created.employeeNameAr} (${created.daysCount} يوم)`,
          titleEn: `Leave Request Pending Approval — ${created.employeeNameEn} (${created.daysCount}d)`,
          message: `${created.startDate} → ${created.endDate}`,
          messageEn: `${created.startDate} → ${created.endDate}`,
          targetModule: 'hr',
          targetTab: 'hr_attendance',
          subTab: 'leaves',
          highlightId: created.id,
          targetRoles: ['general_admin'],
          includeGeneralAdmins: true,
          createdBy: currentUser?.id || 'system',
          createdByName: currentUser?.nameAr || currentUser?.name || 'System',
        }).catch(() => {});
      }
      toast.success(isAr ? 'تم إرسال طلب الإجازة.' : 'Leave request submitted.');
      setLeaveModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر إرسال الطلب.' : 'Failed to submit leave request.'));
    } finally {
      setSaving(false);
    }
  };

  const decideLeave = (req, decision) => {
    setLeaveDecisionModal({ req, decision, decisionNote: '' });
  };

  const confirmLeaveDecision = async () => {
    if (!leaveDecisionModal?.req) return;
    const { req, decision, decisionNote } = leaveDecisionModal;
    const trimmedNote = String(decisionNote || '').trim();
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrDecideLeaveRequest');
      await fn({ requestId: req.id, decision, decisionNote: trimmedNote, currentUser });
      await completeActionRequired({
        actionType: 'hr_leave_pending_approval',
        docId: req.id,
        completedBy: currentUser?.id || 'system',
        completedByName: currentUser?.nameAr || currentUser?.name || 'System',
        resolutionNote: `${decision}${trimmedNote ? `: ${trimmedNote}` : ''}`,
      }).catch(() => {});
      if (req.linkedUserId) {
        await dispatchWorkflowEvent({
          eventKey: 'hr_leave_decision',
          docId: req.id,
          docNumber: req.id,
          titleAr: `تم ${decision === 'approved' ? 'اعتماد' : 'رفض'} طلب إجازتك`,
          titleEn: `Your leave request was ${decision}`,
          messageAr: `${req.startDate} → ${req.endDate}${trimmedNote ? ` (${trimmedNote})` : ''}`,
          messageEn: `${req.startDate} → ${req.endDate}${trimmedNote ? ` (${trimmedNote})` : ''}`,
          targetModule: 'hr',
          targetTab: 'hr_attendance',
          highlightId: req.id,
          extraUserIds: [req.linkedUserId],
          onlyExplicitUsers: true,
        }).catch(() => {});
      }
      toast.success(isAr ? 'تم تسجيل القرار.' : 'Decision recorded.');
      setLeaveDecisionModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر تنفيذ القرار.' : 'Failed to decide request.'));
    } finally {
      setSaving(false);
    }
  };

  const canDecideReq = (req) => {
    if (canManageLeaves) return true;
    const emp = employees.find((e) => e.id === req.employeeId);
    const mgrs = emp ? getEmployeeManagerIds(emp) : [];
    return mgrs.includes(currentUser?.id);
  };

  const balanceRows = useMemo(
    () =>
      employees
        .filter((e) => e.status !== 'inactive' && e.isActive !== false)
        .map((e) => ({
          emp: e,
          balances: computeEmployeeLeaveBalances(e.id, leaveRequests, hrConfig.workPolicies, year),
        })),
    [employees, leaveRequests, hrConfig.workPolicies, year]
  );

  // ---------- KPIs ----------
  const filteredKpis = useMemo(
    () =>
      kpiRecords
        .filter((k) => {
          if (kpiScopeFilter !== 'all' && k.scope !== kpiScopeFilter) return false;
          if (kpiPeriodFilter && !String(k.periodKey || '').includes(kpiPeriodFilter.trim())) return false;
          return true;
        })
        .sort((a, b) => String(b.periodKey || '').localeCompare(String(a.periodKey || ''))),
    [kpiRecords, kpiScopeFilter, kpiPeriodFilter]
  );

  const kpiModalScore = useMemo(() => {
    if (!kpiModal) return null;
    return computeKpiWeightedScore(kpiModal.items || []);
  }, [kpiModal]);

  const openNewKpi = () => {
    setKpiModal({
      id: '',
      scope: 'employee',
      employeeId: '',
      departmentId: '',
      periodKey: `${year}-Q${Math.ceil((new Date().getMonth() + 1) / 3)}`,
      status: 'draft',
      notes: '',
      items: [
        { id: 'item_1', titleAr: 'جودة التنفيذ', titleEn: 'Execution Quality', target: 100, actual: 90, weight: 50, unit: '%', direction: 'higher_better' },
        { id: 'item_2', titleAr: 'الالتزام بالمواعيد', titleEn: 'On-time Delivery', target: 100, actual: 95, weight: 50, unit: '%', direction: 'higher_better' },
      ],
    });
  };

  const saveKpi = async () => {
    if (!kpiModal?.periodKey || (kpiModal.scope === 'employee' && !kpiModal.employeeId) || (kpiModal.scope === 'department' && !kpiModal.departmentId)) {
      toast.error(isAr ? 'اختر الفترة والهدف (موظف أو قسم).' : 'Select period and target.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpsertKpiRecord');
      const res = await fn({ kpiId: kpiModal.id || '', record: kpiModal, currentUser });
      const saved = res?.data?.record;
      if (saved && saved.status === 'published' && saved.linkedUserId) {
        await dispatchWorkflowEvent({
          eventKey: 'hr_kpi_published',
          docId: saved.id,
          docNumber: saved.id,
          titleAr: `تم نشر تقييم الأداء (${saved.periodKey})`,
          titleEn: `KPI Scorecard Published (${saved.periodKey})`,
          messageAr: `النتيجة الإجمالية: ${saved.overallScore}%`,
          messageEn: `Overall Score: ${saved.overallScore}%`,
          targetModule: 'hr',
          targetTab: 'hr_attendance',
          highlightId: saved.id,
          extraUserIds: [saved.linkedUserId],
          onlyExplicitUsers: true,
        }).catch(() => {});
      }
      toast.success(isAr ? 'تم حفظ تقييم الأداء.' : 'KPI scorecard saved.');
      setKpiModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحفظ.' : 'Failed to save KPI scorecard.'));
    } finally {
      setSaving(false);
    }
  };

  const deleteKpi = async (kpiId) => {
    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف تقييم الأداء' : 'Delete KPI Scorecard',
      message: isAr ? 'حذف تقييم الأداء؟' : 'Delete KPI scorecard?',
      confirmText: isAr ? 'حذف' : 'Delete',
    });
    if (!ok) return;
    try {
      const fn = httpsCallable(functions, 'hrDeleteKpiRecord');
      await fn({ kpiId, currentUser });
      toast.success(isAr ? 'تم الحذف.' : 'Deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحذف.' : 'Failed to delete.'));
    }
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
            {isAr ? 'الحضور والإجازات والأداء' : 'Attendance, Leaves & KPIs'}
          </h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'تسجيل الغياب والإضافي، اعتماد الإجازات، ومؤشرات الأداء.'
              : 'Attendance & overtime logs, leave approvals, and performance KPIs.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {subTab === 'attendance' && (
            <>
              <input
                type="month"
                dir="ltr"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
              />
              {canManageAttendance && (
                <button
                  type="button"
                  onClick={() =>
                    setAttModal({
                      id: '',
                      employeeId: '',
                      date: getTodayIsoDate(),
                      type: 'present',
                      checkIn: '',
                      checkOut: '',
                      lateMinutes: 0,
                      overtimeHours: 0,
                      notes: '',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isAr ? 'تسجيل حضور' : 'Log Entry'}</span>
                </button>
              )}
            </>
          )}
          {subTab === 'leaves' && (
            <>
              <input
                type="number"
                value={year}
                onChange={(e) => setYear(Number(e.target.value) || new Date().getFullYear())}
                className="w-24 px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
              />
              <button
                type="button"
                onClick={() =>
                  setLeaveModal({
                    employeeId: canManageLeaves ? '' : myEmployee?.id || currentUser?.id || '',
                    leaveType: 'annual',
                    startDate: getTodayIsoDate(),
                    endDate: getTodayIsoDate(),
                    reason: '',
                    autoApprove: false,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'طلب إجازة' : 'New Leave'}</span>
              </button>
            </>
          )}
          {subTab === 'kpis' && canManageKpis && (
            <button
              type="button"
              onClick={openNewKpi}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'تقييم جديد' : 'New Scorecard'}</span>
            </button>
          )}
        </div>
      </div>

      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام الحضور والإجازات والأداء' : 'Attendance, leaves and KPIs'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'attendance', icon: Clock, label: isAr ? 'الحضور والإضافي' : 'Attendance' },
            { id: 'leaves', icon: Calendar, label: isAr ? `الإجازات${pendingLeaves.length ? ` (${pendingLeaves.length})` : ''}` : `Leaves${pendingLeaves.length ? ` (${pendingLeaves.length})` : ''}` },
            { id: 'kpis', icon: BarChart3, label: isAr ? 'مؤشرات الأداء' : 'KPIs' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          {/* ATTENDANCE TAB */}
          {subTab === 'attendance' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'السجلات' : 'Entries'}</div>
                  <div className="text-xl font-black font-mono text-slate-900 mt-0.5">{attSummary.totals.logsCount}</div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                  <div className="text-[11px] font-bold text-rose-700">{isAr ? 'أيام غياب بدون أجر' : 'Unpaid Absence (d)'}</div>
                  <div className="text-xl font-black font-mono text-rose-900 mt-0.5">{attSummary.totals.unpaidAbsenceDays}</div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                  <div className="text-[11px] font-bold text-amber-700">{isAr ? 'صافي التأخير (دقيقة)' : 'Net Late (min)'}</div>
                  <div className="text-xl font-black font-mono text-amber-900 mt-0.5">{attSummary.totals.lateMinutesNet}</div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="text-[11px] font-bold text-indigo-700">{isAr ? 'ساعات الإضافي الفعلي' : 'Effective OT (h)'}</div>
                  <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">{attSummary.totals.effectiveOvertimeHours}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{isAr ? d.nameAr || d.nameEn : d.nameEn || d.nameAr}</option>
                  ))}
                </select>
              </div>

              {monthLogs.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لا توجد سجلات حضور لهذا الشهر' : 'No attendance entries for this month'}
                />
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Type'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'التأخير (صافي)' : 'Late (net)'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الإضافي (مضاعف)' : 'Overtime (eff.)'}</th>
                        {canManageAttendance && <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {monthLogs.map((l) => {
                        const meta = HR_ATTENDANCE_TYPES_MAP[l.type] || HR_ATTENDANCE_TYPES_MAP.present;
                        return (
                          <tr key={l.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{isAr ? l.employeeNameAr : l.employeeNameEn}</div>
                              <CopyableCode code={l.employeeCode || l.employeeId} />
                            </td>
                            <td className="py-2.5 px-3 font-mono" dir="ltr">{l.date}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.badgeCls}`}>
                                {isAr ? meta.labelAr : meta.labelEn}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono">{l.lateMinutesNet || 0} {isAr ? 'د' : 'm'}</td>
                            <td className="py-2.5 px-3 font-mono">
                              {l.overtimeHours || 0}h → <span className="font-bold text-indigo-700">{l.effectiveOvertimeHours || 0}h</span>
                            </td>
                            {canManageAttendance && (
                              <td className="py-2.5 px-3 text-end">
                                <button
                                  type="button"
                                  onClick={() => deleteAttendance(l.id)}
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* LEAVES TAB */}
          {subTab === 'leaves' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'pending', label: isAr ? `معلقة (${pendingLeaves.length})` : `Pending (${pendingLeaves.length})` },
                    { id: 'all', label: isAr ? `كل الطلبات (${yearLeaves.length})` : `All (${yearLeaves.length})` },
                    { id: 'balances', label: isAr ? 'أرصدة الموظفين' : 'Balances' },
                  ].map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setLeaveView(b.id)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        leaveView === b.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              {(leaveView === 'pending' || leaveView === 'all') && (
                (() => {
                  const list = leaveView === 'pending' ? pendingLeaves : yearLeaves;
                  if (list.length === 0) {
                    return (
                      <HairlineEmptyState
                        isAr={isAr}
                        title={leaveView === 'pending' ? (isAr ? 'لا توجد طلبات معلقة' : 'No pending leave requests') : (isAr ? 'لا توجد طلبات إجازة' : 'No leave requests')}
                      />
                    );
                  }
                  return (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                          <tr>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'النوع' : 'Type'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'الفترة' : 'Dates'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'أيام العمل' : 'Days'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                            <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {list.map((r) => {
                            const lt = HR_LEAVE_TYPES_MAP[r.leaveType] || HR_LEAVE_TYPES_MAP.annual;
                            const stCls =
                              r.status === 'approved'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : r.status === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : r.status === 'cancelled'
                                ? 'bg-slate-100 text-slate-500 border-slate-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200';
                            return (
                              <tr key={r.id} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-900">{isAr ? r.employeeNameAr : r.employeeNameEn}</div>
                                  <CopyableCode code={r.id} />
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${lt.badgeCls}`}>
                                    {isAr ? lt.labelAr : lt.labelEn}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                                  {r.startDate} → {r.endDate}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold">{r.daysCount}</td>
                                <td className="py-2.5 px-3">
                                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${stCls}`}>
                                    {r.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-end">
                                  {r.status === 'pending' && canDecideReq(r) && (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => decideLeave(r, 'approved')}
                                        title={isAr ? 'اعتماد' : 'Approve'}
                                        className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => decideLeave(r, 'rejected')}
                                        title={isAr ? 'رفض' : 'Reject'}
                                        className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()
              )}

              {leaveView === 'balances' && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'سنوية (متبقي/إجمالي)' : 'Annual (rem/tot)'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'عارضة (متبقي/إجمالي)' : 'Casual (rem/tot)'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'مرضية (متبقي/إجمالي)' : 'Sick (rem/tot)'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'بدون أجر' : 'Unpaid Used'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {balanceRows.map(({ emp, balances }) => (
                        <tr key={emp.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-sky-700">
                            {balances.annual.remainingDays} / {balances.annual.entitlement}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-indigo-700">
                            {balances.casual.remainingDays} / {balances.casual.entitlement}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-amber-700">
                            {balances.sick.remainingDays} / {balances.sick.entitlement}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-rose-700">{balances.unpaid.approvedDays}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Official Holidays Strip */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-black text-slate-700">
                  <CalendarDays className="w-3.5 h-3.5 text-brand-600" />
                  <span>{isAr ? 'العطلات الرسمية القادمة' : 'Configured Official Holidays'}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {hrConfig.workPolicies.officialHolidays.slice(0, 8).map((h) => (
                    <span
                      key={h.id}
                      className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-semibold text-slate-700"
                    >
                      <span className="font-mono text-slate-500 me-1" dir="ltr">{h.date}</span>
                      {isAr ? h.nameAr : h.nameEn}
                    </span>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* KPIs TAB */}
          {subTab === 'kpis' && (
            <>
              <div className="flex flex-wrap gap-2">
                <select
                  value={kpiScopeFilter}
                  onChange={(e) => setKpiScopeFilter(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="all">{isAr ? 'الكل (أفراد وأقسام)' : 'All Scopes'}</option>
                  <option value="employee">{isAr ? 'موظفون' : 'Employees'}</option>
                  <option value="department">{isAr ? 'أقسام' : 'Departments'}</option>
                </select>
                <input
                  type="text"
                  value={kpiPeriodFilter}
                  onChange={(e) => setKpiPeriodFilter(e.target.value)}
                  placeholder={isAr ? 'تصفية الفترة (مثال: 2026-Q4)...' : 'Filter period (e.g. 2026-Q4)...'}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                />
              </div>

              {filteredKpis.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لا توجد تقييمات أداء بعد' : 'No KPI scorecards yet'}
                  actionLabel={canManageKpis ? (isAr ? 'تقييم جديد' : 'New Scorecard') : ''}
                  onAction={canManageKpis ? openNewKpi : null}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredKpis.map((k) => {
                    const tier = getKpiRatingTier(k.overallScore);
                    return (
                      <div key={k.id} className="border border-slate-200 rounded-2xl p-3.5 space-y-2.5 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-black text-sm text-slate-900 truncate">
                              {k.scope === 'department'
                                ? (isAr ? k.departmentNameAr : k.departmentNameEn)
                                : (isAr ? k.employeeNameAr : k.employeeNameEn)}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold font-mono">{k.periodKey}</span>
                              <span className="text-[10px] text-slate-400 uppercase font-bold">{k.status}</span>
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-black shrink-0 ${tier.badgeCls}`}>
                            {k.overallScore}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${tier.barCls}`}
                            style={{ width: `${Math.min(100, Math.max(0, k.overallScore))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-600">{isAr ? tier.labelAr : tier.labelEn}</span>
                          {canManageKpis && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setKpiModal({ ...k, items: Array.isArray(k.items) ? k.items : [] })}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteKpi(k.id)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ATTENDANCE MODAL */}
      {attModal && (
        <ResponsiveModal
          isOpen
          onClose={() => setAttModal(null)}
          title={isAr ? 'تسجيل حضور / إضافي' : 'Log Attendance / Overtime'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">{isAr ? 'الموظف' : 'Employee'}</label>
              <SearchableSelect
                options={employeeOptions}
                value={attModal.employeeId}
                isAr={isAr}
                onChange={(val) => setAttModal((p) => ({ ...p, employeeId: val }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'التاريخ' : 'Date'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={attModal.date}
                  onChange={(e) => setAttModal((p) => ({ ...p, date: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الحالة' : 'Type'}</span>
                <select
                  value={attModal.type}
                  onChange={(e) => setAttModal((p) => ({ ...p, type: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  {HR_ATTENDANCE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{isAr ? t.labelAr : t.labelEn}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'دقائق التأخير' : 'Late Minutes'}</span>
                <input
                  type="number"
                  min="0"
                  value={attModal.lateMinutes}
                  onChange={(e) => setAttModal((p) => ({ ...p, lateMinutes: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'ساعات الإضافي' : 'Overtime Hours'}</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={attModal.overtimeHours}
                  onChange={(e) => setAttModal((p) => ({ ...p, overtimeHours: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
            </div>
            {attPreview && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2 text-[11px]">
                <span>{isAr ? 'صافي التأخير:' : 'Net late:'} <strong className="font-mono">{attPreview.lateMinutesNet}m</strong></span>
                <span>{isAr ? 'معامل الإضافي:' : 'OT mult:'} <strong className="font-mono">×{attPreview.overtimeMultiplier}</strong></span>
                <span>{isAr ? 'الإضافي الفعلي:' : 'Eff. OT:'} <strong className="font-mono text-indigo-700">{attPreview.effectiveOvertimeHours}h</strong></span>
              </div>
            )}
            <textarea
              rows={2}
              placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
              value={attModal.notes}
              onChange={(e) => setAttModal((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setAttModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={saving} onClick={saveAttendance} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* LEAVE REQUEST MODAL */}
      {leaveModal && (
        <ResponsiveModal
          isOpen
          onClose={() => setLeaveModal(null)}
          title={isAr ? 'طلب إجازة جديد' : 'New Leave Request'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">{isAr ? 'الموظف' : 'Employee'}</label>
              <SearchableSelect
                options={employeeOptions}
                value={leaveModal.employeeId}
                disabled={!canManageLeaves}
                isAr={isAr}
                onChange={(val) => setLeaveModal((p) => ({ ...p, employeeId: val }))}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'نوع الإجازة' : 'Leave Type'}</span>
                <select
                  value={leaveModal.leaveType}
                  onChange={(e) => setLeaveModal((p) => ({ ...p, leaveType: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  {HR_LEAVE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{isAr ? t.labelAr : t.labelEn}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'من' : 'Start'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={leaveModal.startDate}
                  onChange={(e) => setLeaveModal((p) => ({ ...p, startDate: e.target.value, endDate: p.endDate < e.target.value ? e.target.value : p.endDate }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'إلى' : 'End'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={leaveModal.endDate}
                  onChange={(e) => setLeaveModal((p) => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2 text-[11px]">
              <span>{isAr ? 'أيام العمل الفعلية:' : 'Working days:'} <strong className="font-mono text-brand-700">{leaveDaysPreview}</strong></span>
              {modalEmpBalance && modalEmpBalance[leaveModal.leaveType] && ['annual', 'casual', 'sick'].includes(leaveModal.leaveType) && (
                <span>
                  {isAr ? 'الرصيد المتبقي:' : 'Remaining:'}{' '}
                  <strong className="font-mono text-emerald-700">{modalEmpBalance[leaveModal.leaveType].remainingDays}d</strong>
                </span>
              )}
            </div>
            {canManageLeaves && (
              <label className="flex items-center gap-2 font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={leaveModal.autoApprove}
                  onChange={(e) => setLeaveModal((p) => ({ ...p, autoApprove: e.target.checked }))}
                />
                <span>{isAr ? 'اعتماد فوري بواسطة الموارد البشرية' : 'Auto-approve immediately'}</span>
              </label>
            )}
            <textarea
              rows={2}
              placeholder={isAr ? 'السبب / ملاحظات...' : 'Reason / notes...'}
              value={leaveModal.reason}
              onChange={(e) => setLeaveModal((p) => ({ ...p, reason: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setLeaveModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={saving} onClick={submitLeave} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isAr ? 'إرسال الطلب' : 'Submit'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* LEAVE DECISION MODAL */}
      {leaveDecisionModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setLeaveDecisionModal(null)}
          title={
            leaveDecisionModal.decision === 'approved'
              ? (isAr ? 'اعتماد طلب الإجازة' : 'Approve Leave Request')
              : (isAr ? 'رفض طلب الإجازة' : 'Reject Leave Request')
          }
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
              <div className="font-bold text-slate-900">
                {isAr ? leaveDecisionModal.req.employeeNameAr : leaveDecisionModal.req.employeeNameEn}
              </div>
              <div className="font-mono text-[11px] text-slate-600" dir="ltr">
                {leaveDecisionModal.req.startDate} → {leaveDecisionModal.req.endDate} ({leaveDecisionModal.req.daysCount}d)
              </div>
            </div>
            <label className="block space-y-1 font-bold text-slate-700">
              <span>{isAr ? 'ملاحظة القرار (اختياري)' : 'Decision Note (optional)'}</span>
              <textarea
                rows={3}
                value={leaveDecisionModal.decisionNote}
                onChange={(e) => setLeaveDecisionModal((p) => ({ ...p, decisionNote: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-normal"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setLeaveDecisionModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={confirmLeaveDecision}
                className={`px-4 py-2 rounded-xl text-white font-bold cursor-pointer disabled:opacity-60 ${
                  leaveDecisionModal.decision === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {leaveDecisionModal.decision === 'approved' ? (isAr ? 'اعتماد' : 'Approve') : (isAr ? 'رفض' : 'Reject')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* KPI SCORECARD MODAL */}
      {kpiModal && (
        <ResponsiveModal
          isOpen
          onClose={() => setKpiModal(null)}
          title={isAr ? 'تقييم مؤشرات الأداء (KPI)' : 'KPI Scorecard'}
          maxWidthClass="max-w-2xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'النطاق' : 'Scope'}</span>
                <select
                  value={kpiModal.scope}
                  onChange={(e) => setKpiModal((p) => ({ ...p, scope: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="employee">{isAr ? 'موظف' : 'Employee'}</option>
                  <option value="department">{isAr ? 'قسم' : 'Department'}</option>
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الفترة' : 'Period'}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={kpiModal.periodKey}
                  onChange={(e) => setKpiModal((p) => ({ ...p, periodKey: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الحالة' : 'Status'}</span>
                <select
                  value={kpiModal.status}
                  onChange={(e) => setKpiModal((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="draft">{isAr ? 'مسودة' : 'Draft'}</option>
                  <option value="published">{isAr ? 'منشور' : 'Published'}</option>
                  <option value="acknowledged">{isAr ? 'تم الاطلاع' : 'Acknowledged'}</option>
                </select>
              </label>
            </div>

            {kpiModal.scope === 'employee' ? (
              <SearchableSelect
                options={employeeOptions}
                value={kpiModal.employeeId}
                isAr={isAr}
                onChange={(val) => setKpiModal((p) => ({ ...p, employeeId: val }))}
                placeholder={isAr ? 'اختر الموظف...' : 'Select employee...'}
              />
            ) : (
              <SearchableSelect
                options={deptOptions}
                value={kpiModal.departmentId}
                isAr={isAr}
                onChange={(val) => setKpiModal((p) => ({ ...p, departmentId: val }))}
                placeholder={isAr ? 'اختر القسم...' : 'Select department...'}
              />
            )}

            <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/50">
              <div className="flex items-center justify-between">
                <span className="font-black text-slate-800">{isAr ? 'بنود التقييم' : 'KPI Items'}</span>
                <button
                  type="button"
                  onClick={() =>
                    setKpiModal((p) => ({
                      ...p,
                      items: [
                        ...(p.items || []),
                        { id: `item_${Date.now().toString(36)}`, titleAr: '', titleEn: '', target: 100, actual: 0, weight: 20, unit: '%', direction: 'higher_better' },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> {isAr ? 'إضافة بند' : 'Add Item'}
                </button>
              </div>
              {(kpiModal.items || []).map((it, idx) => (
                <div key={it.id || idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    type="text"
                    placeholder={isAr ? 'المؤشر' : 'Metric'}
                    value={isAr ? it.titleAr : it.titleEn}
                    onChange={(e) => {
                      const val = e.target.value;
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.map((x, i) => (i === idx ? { ...x, titleAr: val, titleEn: val } : x)),
                      }));
                    }}
                    className="col-span-4 px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    placeholder={isAr ? 'الهدف' : 'Target'}
                    value={it.target}
                    onChange={(e) =>
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.map((x, i) => (i === idx ? { ...x, target: Number(e.target.value) } : x)),
                      }))
                    }
                    className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                  />
                  <input
                    type="number"
                    placeholder={isAr ? 'الفعلي' : 'Actual'}
                    value={it.actual}
                    onChange={(e) =>
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.map((x, i) => (i === idx ? { ...x, actual: Number(e.target.value) } : x)),
                      }))
                    }
                    className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                  />
                  <input
                    type="number"
                    placeholder={isAr ? 'الوزن' : 'Wt'}
                    value={it.weight}
                    onChange={(e) =>
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.map((x, i) => (i === idx ? { ...x, weight: Number(e.target.value) } : x)),
                      }))
                    }
                    className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                  />
                  <select
                    value={it.direction}
                    onChange={(e) =>
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.map((x, i) => (i === idx ? { ...x, direction: e.target.value } : x)),
                      }))
                    }
                    className="col-span-1 px-1 py-1.5 border border-slate-300 rounded-lg bg-white text-[10px]"
                    title={isAr ? 'الاتجاه' : 'Direction'}
                  >
                    <option value="higher_better">↑</option>
                    <option value="lower_better">↓</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setKpiModal((p) => ({
                        ...p,
                        items: p.items.filter((_, i) => i !== idx),
                      }))
                    }
                    className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {kpiModalScore && (
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs font-bold">
                  <span>{isAr ? `مجموع الأوزان: ${kpiModalScore.totalWeight}` : `Total Weight: ${kpiModalScore.totalWeight}`}</span>
                  <span className="text-brand-700 font-mono">{kpiModalScore.overallScore}%</span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setKpiModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={saving} onClick={saveKpi} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}
    </div>
  );
}

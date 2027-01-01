import React, { useState, useEffect, useMemo } from 'react';
import HrNumberInput from './HrNumberInput';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot, query, where, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Clock,
  Calendar,
  CalendarDays,
  BarChart3,
  Award,
  Plus,
  Trash2,
  Check,
  X,
  Pencil,
  Users,
  Lock,
  Ban,
  History,
  Printer,
  Paperclip,
  FileCheck2,
  Upload,
  SlidersHorizontal,
  User,
  RotateCcw,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Banknote,
  ShieldCheck,
} from 'lucide-react';
import EmployeeProfileModal from './EmployeeProfileModal';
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
  PAYROLL_DAILY_RATE_DIVISOR,
  HR_ATTENDANCE_TYPES,
  HR_ATTENDANCE_TYPES_MAP,
  HR_LEAVE_TYPES,
  HR_LEAVE_TYPES_MAP,
  HR_WEEKDAYS,
  normalizeHrConfig,
  resolveEmployeeCategory,
  resolveEventAppearance,
  getMonthBounds,
  computeAttendanceEntryMetrics,
  checkAttendanceConflict,
  isDateRestOrHoliday,
  summarizeEmployeeMonthlyAttendance,
  countWorkingDaysBetween,
  countMonthlyWorkingDays,
  computeEmployeeLeaveBalances,
  normalizeLeaveEntitlementPeriods,
  computeLeaveEncashmentAmount,
  computeKpiWeightedScore,
  getKpiRatingTier,
  getSubordinateEmployeeIds,
  getAncestorManagerIds,
  computeSalaryAdjustmentValue,
} from '../../utils/hrDrop2And3Helpers';
import {
  HrEventIcon,
  HrEventBadge,
  HrEventToggleButton,
} from './HrEventAppearance';
import { normalizeSalaryStructure } from '../../utils/hrPayrollHelpers';
import { getTodayIsoDate } from '../../utils/hrHelpers';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc } from '../../utils/brandLogos';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';

function parseHrAttendanceHash() {
  const sp = getScopedHashParams(['hr_attendance']);
  const st = sp.get('subTab') || sp.get('subtab') || '';
  const lv = sp.get('view') || '';
  const emp = sp.get('emp') || sp.get('empId') || '';
  const month = sp.get('month') || '';
  const yearStr = sp.get('year') || '';
  const yr = Number(yearStr);
  return {
    subTab: ['attendance', 'calendar', 'leaves', 'kpis', 'adjustments'].includes(st) ? st : 'attendance',
    leaveView: ['pending', 'awaiting_signature', 'all', 'balances', 'encashments'].includes(lv) ? lv : '',
    expandEmp: emp,
    month: /^\d{4}-\d{2}$/.test(month) ? month : '',
    year: /^\d{4}$/.test(yearStr) && yr >= 2000 && yr <= 2100 ? yr : 0,
  };
}

function getInitialSubTab() {
  return parseHrAttendanceHash().subTab;
}

const BATCH_EVENT_OPTIONS = ['late', 'overtime', 'absent', 'approved_leave', 'half_day', 'extra_day'];

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function HrAttendanceAndLeavesMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const dirArrow = isAr ? '←' : '→';
  const { companyProfile } = useCompanyProfile();
  const { toast, showConfirm } = useNotification();
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );

  const canManageAttendance = canAccessAction(permissions, 'hr_attendance', 'canManageAttendance', currentUser);
  const canManageLeaves = canAccessAction(permissions, 'hr_attendance', 'canManageLeaves', currentUser);
  const canManageKpis = canAccessAction(permissions, 'hr_attendance', 'canManageKpis', currentUser);
  const canManageAdjustments =
    isGeneralAdmin ||
    canAccessAction(permissions, 'hr_attendance', 'canManageAdjustments', currentUser) ||
    canManageAttendance;
  const canRequestEncashment =
    isGeneralAdmin ||
    canManageLeaves ||
    canAccessAction(permissions, 'hr_config', 'canConfigureHr', currentUser) ||
    canAccessAction(permissions, 'hr_config', 'canManageLeaveEntitlements', currentUser) ||
    canAccessAction(permissions, 'hr_payroll', 'canManageSalaries', currentUser);

  const todayIso = getTodayIsoDate();

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [monthKey, setMonthKey] = useState(() => parseHrAttendanceHash().month || todayIso.slice(0, 7));
  const [year, setYear] = useState(() => parseHrAttendanceHash().year || Number(todayIso.slice(0, 4)));
  const [leaveView, setLeaveView] = useState(() => parseHrAttendanceHash().leaveView || 'pending');
  const [expandedBalanceEmpIds, setExpandedBalanceEmpIds] = useState(() => {
    const initEmp = parseHrAttendanceHash().expandEmp;
    return initEmp ? new Set([initEmp]) : new Set();
  });
  const [balanceHistoryScope, setBalanceHistoryScope] = useState('all'); // 'all' | 'year'
  const [encashments, setEncashments] = useState([]);
  const [encashModal, setEncashModal] = useState(null);
  const [encashDecisionModal, setEncashDecisionModal] = useState(null);
  const [encashReverseInline, setEncashReverseInline] = useState(null); // { id, reason }
  const [kpiScopeFilter, setKpiScopeFilter] = useState('all');
  const [kpiPeriodFilter, setKpiPeriodFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [calendarEmpId, setCalendarEmpId] = useState('');

  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [profileEmp, setProfileEmp] = useState(null);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [kpiRecords, setKpiRecords] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [loading, setLoading] = useState(true);

  const [attModal, setAttModal] = useState(null);
  const [batchModal, setBatchModal] = useState(null); // { date, bulkType, bulkLate, bulkOt, bulkNotes, rows: [...] }
  const [leaveModal, setLeaveModal] = useState(null);
  const [leaveDecisionModal, setLeaveDecisionModal] = useState(null);
  const [kpiModal, setKpiModal] = useState(null);
  const [adjModal, setAdjModal] = useState(null);
  const [adjRejectModal, setAdjRejectModal] = useState(null);
  const [adjEditModal, setAdjEditModal] = useState(null);
  const [auditModal, setAuditModal] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [attSearch, setAttSearch] = useState('');
  const [attTypeFilter, setAttTypeFilter] = useState('all');
  const [adjSearch, setAdjSearch] = useState('');
  const [adjKindFilter, setAdjKindFilter] = useState('all');
  const [adjStatusFilter, setAdjStatusFilter] = useState('all');
  const [leaveSearch, setLeaveSearch] = useState('');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('all');
  const [kpiSearch, setKpiSearch] = useState('');
  const [calEventModal, setCalEventModal] = useState(null);

  const openAuditTrail = async ({ collectionName, docId, title }) => {
    setAuditModal({ collectionName, docId, title, loading: true, entries: [] });
    try {
      const q = query(
        collection(db, 'audit_logs'),
        where('collection', '==', collectionName),
        where('docId', '==', docId)
      );
      const snap = await getDocs(q);
      const entries = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
      setAuditModal({ collectionName, docId, title, loading: false, entries });
    } catch {
      setAuditModal((prev) => (prev ? { ...prev, loading: false, entries: [] } : null));
    }
  };

  const saveEditAdjustment = async () => {
    if (!adjEditModal?.id) return;
    const val = Number(adjEditModal.value);
    if (!Number.isFinite(val) || val <= 0) {
      toast.error(isAr ? 'أدخل قيمة أكبر من صفر.' : 'Enter a value greater than zero.');
      return;
    }
    if (!String(adjEditModal.reason || '').trim()) {
      toast.error(isAr ? 'السبب إلزامي للخصومات والمكافآت.' : 'Reason is mandatory for deductions and awards.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpdateSalaryAdjustment');
      await fn({
        adjustmentId: adjEditModal.id,
        kind: adjEditModal.kind,
        valueMode: adjEditModal.valueMode,
        value: val,
        reason: String(adjEditModal.reason).trim(),
        attachments: Array.isArray(adjEditModal.attachments) ? adjEditModal.attachments : [],
        monthKey: adjEditModal.monthKey || monthKey,
        currentUser,
      });
      toast.success(isAr ? 'تم تعديل البند.' : 'Adjustment updated.');
      setAdjEditModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر التعديل.' : 'Failed to update adjustment.'));
    } finally {
      setSaving(false);
    }
  };
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onHash = () => {
      const parsed = parseHrAttendanceHash();
      setSubTab(parsed.subTab);
      if (parsed.leaveView) setLeaveView(parsed.leaveView);
      if (parsed.month) setMonthKey(parsed.month);
      if (parsed.year) setYear(parsed.year);
      if (parsed.expandEmp) {
        setExpandedBalanceEmpIds((prev) => {
          const next = new Set(prev);
          next.add(parsed.expandEmp);
          return next;
        });
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    syncTabHashParams(['hr_attendance'], 'hr', (params) => {
      params.set('subTab', subTab);
      if (subTab === 'leaves') {
        params.set('view', leaveView);
        params.set('year', String(year));
        params.delete('month');
      } else {
        params.delete('view');
        params.delete('year');
        if (subTab === 'attendance' || subTab === 'calendar' || subTab === 'adjustments') {
          params.set('month', monthKey);
        } else {
          params.delete('month');
        }
      }
    });
  }, [subTab, leaveView, monthKey, year]);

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
    const uEnc = onSnapshot(
      collection(db, 'hr_leave_encashments'),
      (snap) => setEncashments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    const uKpi = onSnapshot(
      collection(db, 'hr_kpi_records'),
      (snap) => setKpiRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    const uAdj = onSnapshot(
      collection(db, 'hr_salary_adjustments'),
      (snap) => setAdjustments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );
    return () => {
      uCfg(); uEmp(); uDept(); uAtt(); uLv(); uEnc(); uKpi(); uAdj();
    };
  }, []);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status !== 'inactive' && e.isActive !== false),
    [employees]
  );

  const myEmployee = useMemo(
    () =>
      employees.find(
        (e) => e.id === currentUser?.id || String(e.linkedUserId || '') === String(currentUser?.id || '')
      ) || null,
    [employees, currentUser]
  );

  // Strict #hr_org umbrella resolution
  const subordinateIds = useMemo(() => {
    if (isGeneralAdmin) return activeEmployees.map((e) => e.id);
    if (!myEmployee?.id) return [];
    return getSubordinateEmployeeIds(myEmployee.id, employees);
  }, [isGeneralAdmin, activeEmployees, myEmployee, employees]);

  const umbrellaIdSet = useMemo(() => new Set(subordinateIds), [subordinateIds]);

  const umbrellaEmployees = useMemo(
    () => activeEmployees.filter((e) => umbrellaIdSet.has(e.id)),
    [activeEmployees, umbrellaIdSet]
  );

  const umbrellaEmpOptions = useMemo(
    () =>
      umbrellaEmployees.map((e) => ({
        value: e.id,
        label: `${isAr ? e.nameAr || e.nameEn : e.nameEn || e.nameAr} (${e.employeeCode || e.id})`,
        searchText: `${e.nameAr || ''} ${e.nameEn || ''} ${e.employeeCode || ''} ${e.id}`,
      })),
    [umbrellaEmployees, isAr]
  );

  const leaveSubmitOptions = useMemo(() => {
    const map = new Map();
    if (myEmployee) map.set(myEmployee.id, myEmployee);
    umbrellaEmployees.forEach((e) => map.set(e.id, e));
    return Array.from(map.values()).map((e) => ({
      value: e.id,
      label: `${isAr ? e.nameAr || e.nameEn : e.nameEn || e.nameAr} (${e.employeeCode || e.id})`,
      searchText: `${e.nameAr || ''} ${e.nameEn || ''} ${e.employeeCode || ''} ${e.id}`,
    }));
  }, [myEmployee, umbrellaEmployees, isAr]);

  useEffect(() => {
    if (!calendarEmpId && umbrellaEmployees.length > 0) {
      setCalendarEmpId(umbrellaEmployees[0].id);
    }
  }, [calendarEmpId, umbrellaEmployees]);

  const deptOptions = useMemo(
    () =>
      departments.map((d) => ({
        value: d.id,
        label: isAr ? d.nameAr || d.nameEn || d.id : d.nameEn || d.nameAr || d.id,
        searchText: `${d.nameAr || ''} ${d.nameEn || ''} ${d.code || ''}`,
      })),
    [departments, isAr]
  );

  const approvedLeavesOnDateSet = (targetDate) => {
    const set = new Set();
    for (const req of leaveRequests) {
      if (req.status !== 'approved') continue;
      if (String(req.startDate || '') <= targetDate && targetDate <= String(req.endDate || req.startDate || '')) {
        set.add(req.employeeId);
      }
    }
    return set;
  };

  // ---------- ATTENDANCE ----------
  const monthLogs = useMemo(
    () => {
      const q = attSearch.trim().toLowerCase();
      return attendanceLogs
        .filter((l) => {
          if (String(l.date || '').slice(0, 7) !== monthKey) return false;
          if (!isGeneralAdmin && !umbrellaIdSet.has(l.employeeId)) return false;
          if (deptFilter !== 'all' && l.departmentId !== deptFilter) return false;
          if (attTypeFilter !== 'all' && l.type !== attTypeFilter) return false;
          if (q) {
            const hay = `${l.employeeNameAr || ''} ${l.employeeNameEn || ''} ${l.employeeCode || ''} ${l.notes || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    },
    [attendanceLogs, monthKey, isGeneralAdmin, umbrellaIdSet, deptFilter, attTypeFilter, attSearch]
  );

  const attSummary = useMemo(
    () => summarizeEmployeeMonthlyAttendance(monthLogs, hrConfig.workPolicies, monthKey),
    [monthLogs, hrConfig.workPolicies, monthKey]
  );

  const monthWorkingDays = useMemo(
    () => countMonthlyWorkingDays(monthKey, hrConfig.workPolicies),
    [monthKey, hrConfig.workPolicies]
  );

  const getEmployeeShiftLabel = (emp) => {
    const start = emp?.hrProfile?.workStartTime || hrConfig.workPolicies.workStartTime || '09:00';
    const end = emp?.hrProfile?.workEndTime || hrConfig.workPolicies.workEndTime || '17:00';
    const isCustom = Boolean(emp?.hrProfile?.workStartTime || emp?.hrProfile?.workEndTime);
    return { start, end, isCustom };
  };

  const getEmployeeDailyRate = (emp) => {
    const base = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure).baseSalary;
    return base / PAYROLL_DAILY_RATE_DIVISOR;
  };

  const attPreview = useMemo(() => {
    if (!attModal || !attModal.type) return null;
    const emp = employees.find((e) => e.id === attModal.employeeId);
    const cat = resolveEmployeeCategory(emp);
    const shift = getEmployeeShiftLabel(emp);
    const dailyRate = getEmployeeDailyRate(emp);
    return {
      ...computeAttendanceEntryMetrics(attModal, hrConfig.workPolicies, cat),
      shift,
      dailyRate,
    };
  }, [attModal, employees, hrConfig.workPolicies]);

  const attModalDateMeta = useMemo(
    () => isDateRestOrHoliday(attModal?.date || '', hrConfig.workPolicies),
    [attModal?.date, hrConfig.workPolicies]
  );

  const attModalHasApprovedLeave = useMemo(() => {
    if (!attModal?.employeeId || !attModal?.date) return false;
    return approvedLeavesOnDateSet(attModal.date).has(attModal.employeeId);
  }, [attModal?.employeeId, attModal?.date, leaveRequests]);

  const attModalExistingSameDayTypes = useMemo(() => {
    if (!attModal?.employeeId || !attModal?.date) return [];
    return attendanceLogs
      .filter(
        (l) =>
          l.employeeId === attModal.employeeId &&
          l.date === attModal.date &&
          (!attModal.id || l.id !== attModal.id)
      )
      .map((l) => String(l.type || '').toLowerCase())
      .filter(Boolean);
  }, [attModal?.employeeId, attModal?.date, attModal?.id, attendanceLogs]);

  const saveAttendance = async () => {
    if (!attModal?.employeeId || !attModal?.date || !attModal?.type) {
      toast.error(isAr ? 'اختر الموظف والتاريخ والنوع.' : 'Select employee, date, and type.');
      return;
    }
    if (attModal.date > todayIso) {
      toast.error(isAr ? 'لا يمكن تسجيل حضور لتاريخ مستقبلي.' : 'Cannot log future dates.');
      return;
    }
    if (attModal.type === 'approved_leave' && !attModalHasApprovedLeave) {
      toast.error(isAr ? 'لا توجد إجازة معتمدة للموظف في هذا اليوم.' : 'No approved leave for this employee on that date.');
      return;
    }
    if (attModal.type === 'extra_day' && !attModalDateMeta.isExtraDayAllowed) {
      toast.error(isAr ? 'اليوم الإضافي متاح فقط في أيام الراحة الأسبوعية أو العطلات الرسمية.' : 'Extra Day is only available on weekly off days or official holidays.');
      return;
    }
    const conflict = checkAttendanceConflict(attModal.type, attModalExistingSameDayTypes);
    if (conflict.conflict) {
      toast.error(isAr ? conflict.reasonAr : conflict.reasonEn);
      return;
    }
    if (attModal.type === 'late' && (!attModal.lateMinutes || Number(attModal.lateMinutes) <= 0)) {
      toast.error(isAr ? 'أدخل دقائق التأخير.' : 'Enter late minutes.');
      return;
    }
    if (attModal.type === 'overtime' && (!attModal.overtimeMinutes || Number(attModal.overtimeMinutes) <= 0)) {
      toast.error(isAr ? 'أدخل دقائق العمل الإضافي.' : 'Enter overtime minutes.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpsertAttendanceLog');
      await fn({
        previousLogId: attModal.id || '',
        log: {
          ...attModal,
          lateMinutes: attModal.type === 'late' ? Number(attModal.lateMinutes) : 0,
          overtimeMinutes: attModal.type === 'overtime' ? Number(attModal.overtimeMinutes) : 0,
        },
        currentUser,
      });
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

  // ---------- BATCH ATTENDANCE MODAL (NO PREFILLS, 6 TYPES, MINUTES UNIT) ----------
  const buildBatchRowsForDate = (targetDate) => {
    if (!targetDate) return [];
    const leaveSet = approvedLeavesOnDateSet(targetDate);
    return umbrellaEmployees.map((emp) => {
      const onLeave = leaveSet.has(emp.id);
      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode || emp.id,
        employeeNameAr: emp.nameAr || emp.nameEn || emp.id,
        employeeNameEn: emp.nameEn || emp.nameAr || emp.id,
        onApprovedLeave: onLeave,
        selected: false,
        type: onLeave ? 'approved_leave' : '',
        lateMinutes: '',
        overtimeMinutes: '',
        notes: '',
      };
    });
  };

  const openBatchModal = () => {
    setBatchModal({
      date: '',
      bulkType: '',
      bulkMinutes: '',
      bulkNotes: '',
      rows: [],
    });
  };

  const handleBatchDateChange = (nextDate) => {
    if (nextDate && nextDate > todayIso) {
      toast.error(isAr ? 'لا يمكن اختيار تاريخ في المستقبل.' : 'Future dates are not allowed.');
      return;
    }
    setBatchModal((prev) => ({
      ...prev,
      date: nextDate,
      bulkType: '',
      bulkMinutes: '',
      rows: buildBatchRowsForDate(nextDate),
    }));
  };

  const batchDateMeta = useMemo(
    () => isDateRestOrHoliday(batchModal?.date || '', hrConfig.workPolicies),
    [batchModal?.date, hrConfig.workPolicies]
  );

  const applyBulkToSelected = () => {
    if (!batchModal || !batchModal.bulkType) return;
    if (batchModal.bulkType === 'extra_day' && !batchDateMeta.isExtraDayAllowed) {
      toast.error(isAr ? 'اليوم الإضافي متاح فقط في أيام الراحة أو العطلات الرسمية.' : 'Extra Day is only allowed on weekly off days or official holidays.');
      return;
    }
    setBatchModal((prev) => ({
      ...prev,
      rows: prev.rows.map((r) =>
        r.onApprovedLeave || !r.selected
          ? r
          : {
              ...r,
              type: prev.bulkType,
              lateMinutes: prev.bulkType === 'late' ? prev.bulkMinutes : '',
              overtimeMinutes: prev.bulkType === 'overtime' ? prev.bulkMinutes : '',
              notes: prev.bulkNotes || r.notes,
            }
      ),
    }));
  };

  const saveBatchAttendance = async () => {
    if (!batchModal?.date) {
      toast.error(isAr ? 'اختر التاريخ أولاً.' : 'Select a date first.');
      return;
    }
    if (batchModal.date > todayIso) {
      toast.error(isAr ? 'لا يمكن تسجيل تواريخ مستقبلية.' : 'Future dates are not allowed.');
      return;
    }
    const selectedRows = batchModal.rows.filter((r) => !r.onApprovedLeave && r.selected && r.type);
    const entries = selectedRows.map((r) => ({
      employeeId: r.employeeId,
      type: r.type,
      lateMinutes: r.type === 'late' ? Number(r.lateMinutes || 0) : 0,
      overtimeMinutes: r.type === 'overtime' ? Number(r.overtimeMinutes || 0) : 0,
      notes: r.notes || '',
    }));
    if (entries.length === 0) {
      toast.error(isAr ? 'حدد موظفاً ونوع حدث واحداً على الأقل.' : 'Select at least one employee with an event type.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrBatchUpsertAttendanceLogs');
      const res = await fn({ date: batchModal.date, entries, currentUser });
      toast.success(
        isAr
          ? `تم حفظ ${res?.data?.savedCount || 0} سجل (${batchModal.date}).`
          : `Saved ${res?.data?.savedCount || 0} entries for ${batchModal.date}.`
      );
      setBatchModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ الدفعة.' : 'Batch save failed.'));
    } finally {
      setSaving(false);
    }
  };

  // ---------- VISUAL CALENDAR ----------
  const calendarData = useMemo(() => {
    const { monthStart, lastDay } = getMonthBounds(monthKey);
    const firstDow = new Date(`${monthStart}T00:00:00Z`).getUTCDay();
    const offDays = new Set(hrConfig.workPolicies.weeklyOffDays || [5]);
    const holidayMap = new Map(
      (hrConfig.workPolicies.officialHolidays || []).map((h) => [h.date, h])
    );

    const empLogsByDate = new Map();
    attendanceLogs.forEach((l) => {
      if (l.employeeId === calendarEmpId && String(l.date || '').slice(0, 7) === monthKey) {
        const list = empLogsByDate.get(l.date) || [];
        list.push(l);
        empLogsByDate.set(l.date, list);
      }
    });

    const empLeaves = leaveRequests.filter(
      (r) => r.employeeId === calendarEmpId && r.status === 'approved'
    );

    const cells = [];
    for (let i = 0; i < firstDow; i += 1) cells.push(null);
    for (let d = 1; d <= lastDay; d += 1) {
      const iso = `${monthKey}-${String(d).padStart(2, '0')}`;
      const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
      const holiday = holidayMap.get(iso) || null;
      const isWeekend = offDays.has(dow);
      const leave = empLeaves.find((l) => l.startDate <= iso && iso <= (l.endDate || l.startDate)) || null;
      const logs = empLogsByDate.get(iso) || [];
      const isFuture = iso > todayIso;

      cells.push({ day: d, iso, holiday, isWeekend, leave, logs, isFuture });
    }
    return cells;
  }, [monthKey, calendarEmpId, attendanceLogs, leaveRequests, hrConfig.workPolicies, todayIso]);

  // ---------- LEAVES ----------
  const visibleLeaves = useMemo(
    () =>
      leaveRequests.filter((r) => {
        if (isGeneralAdmin) return true;
        if (myEmployee && r.employeeId === myEmployee.id) return true;
        if (umbrellaIdSet.has(r.employeeId)) return true;
        return false;
      }),
    [leaveRequests, isGeneralAdmin, myEmployee, umbrellaIdSet]
  );

  const pendingLeaves = useMemo(
    () =>
      visibleLeaves
        .filter((r) => r.status === 'pending')
        .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || ''))),
    [visibleLeaves]
  );

  const yearLeaves = useMemo(
    () =>
      visibleLeaves
        .filter((r) => String(r.startDate || '').slice(0, 4) === String(year))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [visibleLeaves, year]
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
    const emp = employees.find((e) => e.id === leaveModal.employeeId);
    return computeEmployeeLeaveBalances(leaveModal.employeeId, leaveRequests, hrConfig.workPolicies, yr, emp);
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
    if (
      ['annual', 'casual', 'sick'].includes(leaveModal.leaveType) &&
      modalEmpBalance?.[leaveModal.leaveType] &&
      leaveDaysPreview > modalEmpBalance[leaveModal.leaveType].remainingDays
    ) {
      const rem = modalEmpBalance[leaveModal.leaveType].remainingDays;
      toast.error(
        isAr
          ? `الرصيد المتاح غير كافٍ: المطلوب ${leaveDaysPreview} يوم والمتبقي ${rem} يوم.`
          : `Insufficient balance: requested ${leaveDaysPreview}d, remaining ${rem}d.`
      );
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrSubmitLeaveRequest');
      const res = await fn({ request: leaveModal, currentUser });
      const created = res?.data?.request;
      if (created && created.status === 'pending') {
        const approverUserIds = (created.approverChain || [])
          .map((c) => c.linkedUserId)
          .filter(Boolean);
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
          targetUserIds: approverUserIds,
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

  const canDecideReq = (req) => {
    if (isGeneralAdmin) return true;
    const isSelf =
      req.employeeId === currentUser?.id ||
      String(req.linkedUserId || '') === String(currentUser?.id || '') ||
      (myEmployee?.id && req.employeeId === myEmployee.id);
    if (isSelf) return false;
    if (!myEmployee?.id) return false;
    const chain = getAncestorManagerIds(req.employeeId, employees);
    return chain.some((c) => c.employeeId === myEmployee.id);
  };

  const approvedYearLeaves = useMemo(
    () => yearLeaves.filter((r) => r.status === 'approved'),
    [yearLeaves]
  );
  const signedApprovedLeaves = useMemo(
    () => approvedYearLeaves.filter((r) => Boolean(r.signedApproval?.dataUrl)),
    [approvedYearLeaves]
  );
  const awaitingSignatureLeaves = useMemo(
    () => approvedYearLeaves.filter((r) => !r.signedApproval?.dataUrl),
    [approvedYearLeaves]
  );

  const readFileAsDataUrl = async (file) => {
    if (!file) throw new Error('No file');
    const MAX_BYTES = 750 * 1024;
    const MAX_DATAURL_LEN = 980 * 1024; // ~735 KB binary in base64

    const readRaw = (f) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(f);
      });

    if (file.size <= MAX_BYTES) {
      return readRaw(file);
    }

    if (!String(file.type || '').startsWith('image/')) {
      throw new Error(
        isAr
          ? 'ملف PDF يتجاوز 750 كيلوبايت ولا يمكن ضغطه تلقائياً. يرجى اختيار ملف أصغر أو رفعه كصورة.'
          : 'PDF exceeds 750 KB and cannot be auto-compressed. Please upload a smaller PDF or an image.'
      );
    }

    const rawUrl = await readRaw(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image for compression'));
      el.src = rawUrl;
    });

    const attempts = [
      { maxDim: 1600, q: 0.8 },
      { maxDim: 1280, q: 0.72 },
      { maxDim: 1024, q: 0.62 },
      { maxDim: 800, q: 0.5 },
      { maxDim: 640, q: 0.42 },
    ];
    for (const { maxDim, q } of attempts) {
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const out = canvas.toDataURL('image/jpeg', q);
      if (out.length <= MAX_DATAURL_LEN) {
        const origKb = Math.round(file.size / 1024);
        const newKb = Math.round((out.length * 0.75) / 1024);
        toast.info(
          isAr
            ? `تم ضغط الصورة تلقائياً (${origKb} KB ← ${newKb} KB)`
            : `Image auto-compressed (${origKb} KB → ${newKb} KB)`
        );
        return out;
      }
    }

    throw new Error(
      isAr
        ? 'تعذر ضغط الصورة تحت الحد المسموح (750 كيلوبايت). يرجى اختيار صورة أصغر.'
        : 'Could not compress image under 750 KB. Please choose a smaller image.'
    );
  };

  const handleLeaveModalFilePick = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      const added = [];
      for (const f of files.slice(0, 5)) {
        const dataUrl = await readFileAsDataUrl(f);
        added.push({
          id: `ATT_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: f.name || 'attachment',
          mimeType: f.type || 'application/octet-stream',
          dataUrl,
        });
      }
      setLeaveModal((prev) =>
        prev
          ? { ...prev, attachments: [...(prev.attachments || []), ...added].slice(0, 5) }
          : prev
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر إرفاق الملف.' : 'Failed to attach file.'));
    }
  };

  const handleUploadSignedApproval = async (req, file) => {
    if (!file || !req?.id) return;
    setSaving(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const fn = httpsCallable(functions, 'hrUpdateLeaveAttachments');
      await fn({
        requestId: req.id,
        signedApproval: {
          name: file.name || 'signed_approval',
          mimeType: file.type || 'application/octet-stream',
          dataUrl,
        },
        currentUser,
      });
      toast.success(isAr ? 'تم رفع نموذج الإجازة الموقّع.' : 'Signed approval uploaded.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر رفع النموذج الموقّع.' : 'Failed to upload signed approval.'));
    } finally {
      setSaving(false);
    }
  };

  const printLeaveApproval = (req) => {
    if (!req) return;
    const lt = HR_LEAVE_TYPES_MAP[req.leaveType] || HR_LEAVE_TYPES_MAP.annual;
    const emp = employees.find((e) => e.id === req.employeeId);
    const dept = departments.find((d) => d.id === req.departmentId);
    const empName = isAr ? req.employeeNameAr || req.employeeNameEn : req.employeeNameEn || req.employeeNameAr;
    const deptName = dept ? (isAr ? dept.nameAr || dept.nameEn : dept.nameEn || dept.nameAr) : '—';
    const typeLabel = isAr ? lt.labelAr : lt.labelEn;
    const dir = isAr ? 'rtl' : 'ltr';
    const companyName = isAr
      ? companyProfile?.tradeNameAr || companyProfile?.legalName || 'شركة الطاووس'
      : companyProfile?.tradeNameEn || companyProfile?.tradeNameAr || 'Al-Tawoos';
    const logoSrc = getCompanyLogoSrc(isAr ? 'ar' : 'en');
    const reqYear = Number(String(req.startDate || year).slice(0, 4)) || year;
    const otherLeaves = leaveRequests.filter((x) => x.id !== req.id);
    const balancesBefore = computeEmployeeLeaveBalances(req.employeeId, otherLeaves, hrConfig.workPolicies, reqYear, emp);
    const balanceRowsHtml = ['annual', 'casual', 'sick']
      .map((k) => {
        const meta = HR_LEAVE_TYPES_MAP[k] || { labelAr: k, labelEn: k };
        const b = balancesBefore[k] || { entitlement: 0, approvedDays: 0, remainingDays: 0 };
        const isTarget = req.leaveType === k;
        const delta = isTarget ? Number(req.daysCount || 0) : 0;
        const after = Math.max(0, b.remainingDays - delta);
        return `<tr class="${isTarget ? 'hi' : ''}">
          <td><strong>${isAr ? meta.labelAr : meta.labelEn}</strong></td>
          <td class="num">${b.entitlement}</td>
          <td class="num">${b.approvedDays}</td>
          <td class="num">${b.remainingDays}</td>
          <td class="num">${delta > 0 ? `-${delta}` : '0'}</td>
          <td class="num"><strong>${after}</strong></td>
        </tr>`;
      })
      .join('');
    const decisions = Object.values(req.managerDecisions || {})
      .map((d) => `${d.byName} (${d.decision}) — ${String(d.at || '').slice(0, 10)}`)
      .join('<br/>');
    const win = window.open('', '_blank', 'width=840,height=760');
    if (!win) {
      toast.error(isAr ? 'يرجى السماح بالنوافذ المنبثقة للطباعة.' : 'Please allow pop-ups to print.');
      return;
    }
    win.document.write(`<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${isAr ? 'إقرار اعتماد إجازة' : 'Leave Approval Slip'} — ${req.id}</title>
<style>
  body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 24px; color: #0f172a; }
  .card { border: 1.5px solid #cbd5e1; border-radius: 12px; padding: 24px; max-width: 740px; margin: 0 auto; }
  .hdr { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand img { height: 46px; width: auto; object-fit: contain; }
  .hdr h1 { margin: 0; font-size: 18px; }
  .sub { font-size: 12px; color: #475569; margin-top: 2px; }
  .meta { font-family: monospace; font-size: 11px; color: #475569; text-align: ${isAr ? 'left' : 'right'}; }
  h2 { font-size: 13px; margin: 16px 0 6px; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: ${isAr ? 'right' : 'left'}; }
  th { background: #f8fafc; color: #334155; }
  .kv th { width: 32%; }
  .num { font-family: monospace; text-align: center; }
  .hi { background: #f0f9ff; }
  .ack { background: #f8fafc; border: 1px dashed #64748b; border-radius: 8px; padding: 11px 14px; font-size: 12px; line-height: 1.7; margin-top: 14px; margin-bottom: 24px; }
  .sigs { display: flex; justify-content: space-between; gap: 36px; margin-top: 28px; }
  .sig-box { flex: 1; text-align: center; font-size: 12px; }
  .sig-line { border-top: 1px solid #0f172a; margin-top: 44px; padding-top: 6px; font-weight: 700; }
  @media print { body { margin: 10px; } }
</style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <div class="brand">
        <img src="${logoSrc}" alt="${companyName}" onerror="this.style.display='none'" />
        <div>
          <h1>${companyName}</h1>
          <div class="sub">${isAr ? 'نموذج اعتماد إجازة وإقرار خصم الرصيد' : 'Leave Approval Form & Balance Deduction Acknowledgment'}</div>
        </div>
      </div>
      <div class="meta">
        <div>${req.id}</div>
        <div>${new Date().toISOString().slice(0, 10)}</div>
      </div>
    </div>
    <table class="kv">
      <tr><th>${isAr ? 'اسم الموظف' : 'Employee Name'}</th><td><strong>${empName}</strong></td></tr>
      <tr><th>${isAr ? 'كود الموظف' : 'Employee Code'}</th><td style="font-family:monospace">${req.employeeCode || emp?.employeeCode || req.employeeId}</td></tr>
      <tr><th>${isAr ? 'القسم' : 'Department'}</th><td>${deptName}</td></tr>
      <tr><th>${isAr ? 'نوع الإجازة' : 'Leave Type'}</th><td>${typeLabel}</td></tr>
      <tr><th>${isAr ? 'الفترة' : 'Period'}</th><td style="font-family:monospace">${req.startDate} ${dirArrow} ${req.endDate}</td></tr>
      <tr><th>${isAr ? 'عدد أيام العمل' : 'Working Days'}</th><td><strong>${req.daysCount}</strong></td></tr>
      <tr><th>${isAr ? 'السبب / ملاحظات' : 'Reason / Notes'}</th><td>${req.reason || '—'}</td></tr>
      <tr><th>${isAr ? 'اعتمادات الإدارة' : 'Manager Approvals'}</th><td>${decisions || (isAr ? 'معتمد' : 'Approved')}</td></tr>
    </table>
    <h2>${isAr ? `أرصدة الإجازات (${reqYear}) — قبل وبعد هذه الإجازة` : `Leave Balances (${reqYear}) — Before & After`}</h2>
    <table>
      <thead>
        <tr>
          <th>${isAr ? 'نوع الإجازة' : 'Leave Type'}</th>
          <th class="num">${isAr ? 'الرصيد الكلي' : 'Entitlement'}</th>
          <th class="num">${isAr ? 'المستخدم قبلها' : 'Used Before'}</th>
          <th class="num">${isAr ? 'المتبقي قبلها' : 'Before'}</th>
          <th class="num">${isAr ? 'هذه الإجازة' : 'This Leave'}</th>
          <th class="num">${isAr ? 'المتبقي بعدها' : 'After'}</th>
        </tr>
      </thead>
      <tbody>${balanceRowsHtml}</tbody>
    </table>
    <div class="ack">
      ${isAr
        ? `أقرّ أنا الموظف المذكور أعلاه (<strong>${empName}</strong>) باستلام الموافقة على الإجازة الموضحة بعاليه، وبالموافقة على خصم عدد (<strong>${req.daysCount}</strong>) يوم عمل من رصيد إجازاتي المستحق.`
        : `I, the undersigned employee (<strong>${empName}</strong>), acknowledge claiming the approved leave stated above and consent to deducting <strong>${req.daysCount}</strong> working day(s) from my leave balance.`}
    </div>
    <div class="sigs">
      <div class="sig-box"><div class="sig-line">${isAr ? 'توقيع الموظف وتاريخه' : 'Employee Signature & Date'}</div></div>
      <div class="sig-box"><div class="sig-line">${isAr ? 'اعتماد الموارد البشرية / المدير' : 'HR / Manager Signature'}</div></div>
    </div>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
  };

  const confirmLeaveDecision = async () => {
    if (!leaveDecisionModal?.req) return;
    const { req, decision, decisionNote } = leaveDecisionModal;
    const trimmedNote = String(decisionNote || '').trim();
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrDecideLeaveRequest');
      const res = await fn({ requestId: req.id, decision, decisionNote: trimmedNote, currentUser });
      const finalStatus = res?.data?.request?.status || decision;
      if (finalStatus === 'rejected' || finalStatus === 'approved') {
        await completeActionRequired({
          actionType: 'hr_leave_pending_approval',
          docId: req.id,
          completedBy: currentUser?.id || 'system',
          completedByName: currentUser?.nameAr || currentUser?.name || 'System',
          resolutionNote: `${finalStatus}${trimmedNote ? `: ${trimmedNote}` : ''}`,
        }).catch(() => {});
      }
      if (req.linkedUserId) {
        await dispatchWorkflowEvent({
          eventKey: 'hr_leave_decision',
          docId: req.id,
          docNumber: req.id,
          titleAr: `تحديث حالة طلب إجازتك: ${finalStatus === 'approved' ? 'معتمد' : 'مرفوض'}`,
          titleEn: `Leave request updated: ${finalStatus}`,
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

  const balanceRows = useMemo(
    () =>
      umbrellaEmployees.map((e) => ({
        emp: e,
        balances: computeEmployeeLeaveBalances(e.id, leaveRequests, hrConfig.workPolicies, year, e),
        periods: normalizeLeaveEntitlementPeriods(e, year),
      })),
    [umbrellaEmployees, leaveRequests, hrConfig.workPolicies, year]
  );

  const visibleEncashments = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase();
    return encashments
      .filter((enc) => {
        if (!isGeneralAdmin && !umbrellaIdSet.has(String(enc.employeeId || ''))) return false;
        if (!q) return true;
        const hay = `${enc.employeeNameAr || ''} ${enc.employeeNameEn || ''} ${enc.employeeCode || ''} ${enc.sourceLabelAr || ''} ${enc.sourceLabelEn || ''} ${enc.paymentMonthKey || ''} ${enc.note || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => String(b.requestedAt || b.createdAt || '').localeCompare(String(a.requestedAt || a.createdAt || '')));
  }, [encashments, isGeneralAdmin, umbrellaIdSet, leaveSearch]);

  const toggleBalanceExpand = (empId) => {
    setExpandedBalanceEmpIds((prev) => {
      const next = new Set(prev);
      if (next.has(empId)) next.delete(empId);
      else next.add(empId);
      return next;
    });
  };

  const openEncashModal = ({ emp, sourceType, period = null, maxDays = 0 }) => {
    const baseSalary = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure).baseSalary;
    if (baseSalary <= 0) {
      toast.error(isAr ? 'يجب تحديد الراتب الأساسي للموظف أولاً.' : 'Employee must have a Base Salary > 0 first.');
      return;
    }
    setEncashModal({
      emp,
      employeeId: emp.id,
      baseSalary,
      sourceType,
      periodId: period?.id || '',
      sourceLabel:
        sourceType === 'opening_carryover'
          ? (isAr ? `رصيد افتتاحي مرحّل (${emp?.hrProfile?.openingLeaveCarryover?.year || year - 1})` : `Opening Carryover (${emp?.hrProfile?.openingLeaveCarryover?.year || year - 1})`)
          : (isAr ? `فترة ${period?.startDate} ← ${period?.endDate}` : `Period ${period?.startDate} → ${period?.endDate}`),
      maxDays: Number(maxDays || 0),
      days: String(maxDays || ''),
      paymentMonthKey: monthKey || todayIso.slice(0, 7),
      note: '',
    });
  };

  const submitEncashRequest = async () => {
    if (!encashModal) return;
    const d = Number(encashModal.days);
    if (!Number.isFinite(d) || d <= 0 || d > encashModal.maxDays + 0.001) {
      toast.error(isAr ? `عدد الأيام يجب أن يكون بين 0.5 و ${encashModal.maxDays}.` : `Days must be between 0 and ${encashModal.maxDays}.`);
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(String(encashModal.paymentMonthKey || ''))) {
      toast.error(isAr ? 'اختر شهر صرف صحيح.' : 'Select a valid payment month.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrRequestLeaveEncashment');
      const res = await fn({
        employeeId: encashModal.employeeId,
        sourceType: encashModal.sourceType,
        periodId: encashModal.periodId,
        days: d,
        paymentMonthKey: encashModal.paymentMonthKey,
        note: String(encashModal.note || '').trim(),
        currentUser,
      });
      const st = res?.data?.status;
      toast.success(
        st === 'approved'
          ? (isAr ? `تم اعتماد التعويض (${fmtMoney(res?.data?.amountEgp)} ج.م) وإضافته للمكافآت.` : `Encashment auto-approved (${fmtMoney(res?.data?.amountEgp)} EGP) and posted to Awards.`)
          : (isAr ? 'تم إرسال طلب التعويض بانتظار موافقة الإدارة العامة.' : 'Encashment request submitted — awaiting General Admin approval.')
      );
      setEncashModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر إرسال الطلب.' : 'Failed to request encashment.'));
    } finally {
      setSaving(false);
    }
  };

  const submitEncashDecision = async () => {
    if (!encashDecisionModal?.enc) return;
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrDecideLeaveEncashment');
      await fn({
        encashmentId: encashDecisionModal.enc.id,
        decision: encashDecisionModal.decision,
        decisionNote: String(encashDecisionModal.decisionNote || '').trim(),
        currentUser,
      });
      toast.success(
        encashDecisionModal.decision === 'approved'
          ? (isAr ? 'تم اعتماد تعويض الإجازات وإضافته لمسير الشهر المحدد.' : 'Encashment approved & posted to payroll Awards.')
          : (isAr ? 'تم رفض طلب التعويض وإرجاع الأيام للرصيد.' : 'Encashment rejected & days restored.')
      );
      setEncashDecisionModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر تسجيل القرار.' : 'Failed to decide encashment.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmReverseEncashment = async () => {
    if (!encashReverseInline?.id) return;
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrReverseLeaveEncashment');
      await fn({
        encashmentId: encashReverseInline.id,
        reason: String(encashReverseInline.reason || '').trim(),
        currentUser,
      });
      toast.success(isAr ? 'تم عكس تعويض الإجازات وإعادة الأيام للرصيد.' : 'Encashment reversed & days restored.');
      setEncashReverseInline(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر عكس التعويض.' : 'Failed to reverse encashment.'));
    } finally {
      setSaving(false);
    }
  };

  const handleUploadEncashSignedReceipt = async (enc, file) => {
    if (!enc?.id || !file) return;
    setSaving(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const fn = httpsCallable(functions, 'hrUploadEncashmentSignedReceipt');
      await fn({
        encashmentId: enc.id,
        file: { name: file.name, mimeType: file.type || 'application/octet-stream', dataUrl },
        currentUser,
      });
      toast.success(isAr ? 'تم رفع إقرار الاستلام الموقّع.' : 'Signed acknowledgment receipt uploaded.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر رفع الإقرار الموقّع.' : 'Failed to upload signed receipt.'));
    } finally {
      setSaving(false);
    }
  };

  const printEncashmentReceipt = (enc) => {
    if (!enc || enc.paymentStatus !== 'paid') return;
    const companyName = companyProfile?.nameAr || companyProfile?.companyNameAr || 'الشركة';
    const logoSrc = getCompanyLogoSrc('ar');
    const emp = employees.find((e) => e.id === enc.employeeId);
    const dept = departments.find((d) => d.id === (enc.departmentId || emp?.departmentId));
    const deptName = dept?.nameAr || dept?.name || '—';
    const safeHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>إقرار استلام تعويض رصيد إجازات سنوية — ${enc.employeeNameAr || enc.employeeId}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: 'Cairo', 'Tajawal', Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; direction: rtl; font-size: 13px; line-height: 1.7; }
  .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 22px; }
  .header img { height: 58px; width: 58px; object-fit: contain; }
  .title { text-align: center; font-size: 19px; font-weight: 800; margin: 10px 0 18px; background: #f1f5f9; padding: 10px; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  th, td { border: 1px solid #cbd5e1; padding: 9px 12px; text-align: right; }
  th { background: #f8fafc; font-weight: 700; width: 35%; }
  .total-row td { background: #f1f5f9; font-weight: 800; font-size: 15px; }
  .ack { margin: 22px 0; padding: 14px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc; }
  .sigs { display: flex; justify-content: space-between; margin-top: 56px; }
  .sig-box { width: 42%; text-align: center; border-top: 1px solid #0f172a; padding-top: 8px; font-weight: 700; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div style="font-size:18px;font-weight:800;">${companyName}</div>
      <div style="font-size:11px;color:#475569;">إدارة الموارد البشرية والشؤون الإدارية</div>
    </div>
    ${logoSrc ? `<img src="${logoSrc}" alt="Logo" />` : ''}
  </div>
  <div class="title">إقرار استلام تعويض نقدي عن رصيد إجازات سنوية</div>
  <table>
    <tr><th>اسم الموظف</th><td>${enc.employeeNameAr || enc.employeeNameEn || enc.employeeId}</td></tr>
    <tr><th>الكود الوظيفي</th><td>${enc.employeeCode || enc.employeeId}</td></tr>
    <tr><th>القسم</th><td>${deptName}</td></tr>
    <tr><th>المصدر</th><td>${enc.sourceLabelAr || enc.sourceLabelEn || '—'}</td></tr>
    <tr><th>عدد الأيام المعوَّضة</th><td>${enc.days} يوم</td></tr>
    <tr><th>الراتب الأساسي المعتمد</th><td>${fmtMoney(enc.baseSalaryUsed)} ج.م</td></tr>
    <tr><th>معادلة الاحتساب</th><td>الراتب الأساسي (${fmtMoney(enc.baseSalaryUsed)}) ÷ 30 × ${enc.days} يوم</td></tr>
    <tr><th>شهر الصرف (الرواتب)</th><td>${enc.paymentMonthKey}</td></tr>
    <tr><th>تاريخ السداد</th><td>${String(enc.paidAt || '').slice(0, 10) || '—'}</td></tr>
    <tr class="total-row"><th>صافي مبلغ التعويض المستحق</th><td>${fmtMoney(enc.amountEgp)} جنيه مصري</td></tr>
  </table>
  <div class="ack">
    أقر أنا الموقع أدناه / <strong>${enc.employeeNameAr || enc.employeeNameEn}</strong> بأنني قد استلمت مبلغ <strong>${fmtMoney(enc.amountEgp)} ج.م</strong> كاملةً كتعويض نقدي نهائي عن عدد <strong>${enc.days} يوم</strong> من رصيد إجازاتي السنوية غير المستخدمة عن (${enc.sourceLabelAr || enc.sourceLabelEn})، وذلك ضمن مستحقات شهر <strong>${enc.paymentMonthKey}</strong>، وليس لي أي مطالبة أخرى بشأن هذه الأيام.
  </div>
  <div class="sigs">
    <div class="sig-box">توقيع الموظف المستلم</div>
    <div class="sig-box">اعتماد الموارد البشرية / الإدارة</div>
  </div>
</body>
</html>`;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const idoc = iframe.contentWindow?.document;
    if (idoc) {
      idoc.open();
      idoc.write(safeHtml);
      idoc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => document.body.removeChild(iframe), 1500);
      }, 250);
    }
  };

  // ---------- KPIs ----------
  const filteredKpis = useMemo(
    () => {
      const q = kpiSearch.trim().toLowerCase();
      return kpiRecords
        .filter((k) => {
          if (kpiScopeFilter !== 'all' && k.scope !== kpiScopeFilter) return false;
          if (kpiPeriodFilter && !String(k.periodKey || '').includes(kpiPeriodFilter.trim())) return false;
          if (!isGeneralAdmin && k.scope === 'employee' && !umbrellaIdSet.has(k.employeeId)) return false;
          if (q) {
            const hay = `${k.employeeNameAr || ''} ${k.employeeNameEn || ''} ${k.departmentNameAr || ''} ${k.departmentNameEn || ''} ${k.periodKey || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.periodKey || '').localeCompare(String(a.periodKey || '')));
    },
    [kpiRecords, kpiScopeFilter, kpiPeriodFilter, kpiSearch, isGeneralAdmin, umbrellaIdSet]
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

  // ---------- DEDUCTIONS & AWARDS ----------
  const monthAdjustments = useMemo(
    () =>
      adjustments
        .filter((a) => {
          if (String(a.monthKey || '').slice(0, 7) !== monthKey) return false;
          if (!isGeneralAdmin && !umbrellaIdSet.has(a.employeeId) && a.createdBy !== currentUser?.id) return false;
          return true;
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [adjustments, monthKey, isGeneralAdmin, umbrellaIdSet, currentUser]
  );

  const adjTotals = useMemo(() => {
    let awards = 0;
    let deductions = 0;
    let rejectedCount = 0;
    monthAdjustments.forEach((a) => {
      if (a.status === 'rejected') {
        rejectedCount += 1;
        return;
      }
      const emp = employees.find((e) => e.id === a.employeeId);
      const base = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure).baseSalary;
      const amt = computeSalaryAdjustmentValue(a, base / PAYROLL_DAILY_RATE_DIVISOR);
      if (a.kind === 'award') awards += amt;
      else deductions += amt;
    });
    return { awards, deductions, rejectedCount };
  }, [monthAdjustments, employees]);

  const canRejectAdj = (adj) => {
    if (adj.status !== 'active') return false;
    if (isGeneralAdmin) return true;
    if (!myEmployee?.id || myEmployee.id === adj.createdByEmpId) return false;
    const creatorAncestors = adj.createdByEmpId
      ? getAncestorManagerIds(adj.createdByEmpId, employees).map((c) => c.employeeId)
      : [];
    return (
      creatorAncestors.includes(myEmployee.id) ||
      (Array.isArray(adj.approverChain) && adj.approverChain.includes(myEmployee.id))
    );
  };

  const openAdjModal = () => {
    setAdjModal({
      employeeIds: [],
      kind: 'deduction',
      valueMode: 'days',
      value: 1,
      monthKey,
      effectiveDate: todayIso,
      reason: '',
      notes: '',
    });
  };

  const handleAdjFilePick = async (e, target = 'create') => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      const added = [];
      for (const f of files.slice(0, 5)) {
        const dataUrl = await readFileAsDataUrl(f);
        added.push({
          id: `ATT_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: f.name || 'attachment',
          mimeType: f.type || 'application/octet-stream',
          dataUrl,
        });
      }
      if (target === 'edit') {
        setAdjEditModal((prev) =>
          prev ? { ...prev, attachments: [...(prev.attachments || []), ...added].slice(0, 5) } : prev
        );
      } else {
        setAdjModal((prev) =>
          prev ? { ...prev, attachments: [...(prev.attachments || []), ...added].slice(0, 5) } : prev
        );
      }
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر إرفاق الملف.' : 'Failed to attach file.'));
    }
  };

  const saveBatchAdjustments = async () => {
    if (!adjModal || adjModal.employeeIds.length === 0) {
      toast.error(isAr ? 'اختر موظفاً واحداً على الأقل.' : 'Select at least one employee.');
      return;
    }
    if (!Number(adjModal.value) || Number(adjModal.value) <= 0) {
      toast.error(isAr ? 'أدخل قيمة أكبر من الصفر.' : 'Enter a value greater than zero.');
      return;
    }
    if (!String(adjModal.reason || '').trim()) {
      toast.error(isAr ? 'السبب إلزامي للخصومات والمكافآت.' : 'Reason is mandatory for deductions and awards.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrBatchCreateSalaryAdjustments');
      const res = await fn({
        ...adjModal,
        reason: String(adjModal.reason).trim(),
        attachments: Array.isArray(adjModal.attachments) ? adjModal.attachments : [],
        value: Number(adjModal.value),
        currentUser,
      });
      toast.success(
        isAr
          ? `تم إضافة ${res?.data?.count || 0} بند (${adjModal.monthKey}).`
          : `Added ${res?.data?.count || 0} adjustment(s).`
      );
      setAdjModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحفظ.' : 'Failed to save adjustments.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmRejectAdj = async () => {
    if (!adjRejectModal?.adj) return;
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrRejectSalaryAdjustment');
      await fn({
        adjustmentId: adjRejectModal.adj.id,
        rejectionNote: adjRejectModal.note,
        currentUser,
      });
      toast.success(isAr ? 'تم رفض البند وإلغاء أثره.' : 'Entry rejected.');
      setAdjRejectModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الرفض.' : 'Reject failed.'));
    } finally {
      setSaving(false);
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
            {isAr ? 'الحضور والإجازات والأداء والمكافآت' : 'Attendance, Leaves, KPIs & Adjustments'}
          </h2>
          <p className="text-xs text-slate-500">
            {isGeneralAdmin
              ? (isAr ? 'عرض الإدارة العامة — جميع الموظفين.' : 'General Admin view — all employees.')
              : (isAr
                ? `نطاق المظلة الإدارية (#hr_org): ${umbrellaEmployees.length} موظف تحت إدارتك.`
                : `#hr_org umbrella scope: ${umbrellaEmployees.length} subordinate employee(s).`)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(subTab === 'attendance' || subTab === 'calendar' || subTab === 'adjustments') && (
            <input
              type="month"
              dir="ltr"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
            />
          )}
          {subTab === 'attendance' && canManageAttendance && (
            <>
              <button
                type="button"
                onClick={openBatchModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>{isAr ? 'إدخال جماعي' : 'Batch Entry'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setAttModal({
                    id: '',
                    employeeId: '',
                    date: '',
                    type: '',
                    lateMinutes: '',
                    overtimeMinutes: '',
                    notes: '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'تسجيل فردي' : 'Log Entry'}</span>
              </button>
            </>
          )}
          {subTab === 'leaves' && (
            <>
              <HrNumberInput
                allowZero
                value={year}
                onChange={(e) => setYear(Number(e.target.value) || new Date().getFullYear())}
                className="w-24 px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
              />
              <button
                type="button"
                onClick={() =>
                  setLeaveModal({
                    employeeId: myEmployee?.id || umbrellaEmployees[0]?.id || '',
                    leaveType: 'annual',
                    startDate: todayIso,
                    endDate: todayIso,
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
          {subTab === 'adjustments' && canManageAdjustments && (
            <button
              type="button"
              onClick={openAdjModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إضافة خصم / مكافأة' : 'Add Deduction / Award'}</span>
            </button>
          )}
        </div>
      </div>

      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام الحضور والإجازات والأداء' : 'Attendance, calendar, leaves, KPIs and adjustments'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'attendance', icon: Clock, label: isAr ? 'الحضور والإضافي' : 'Attendance' },
            { id: 'adjustments', icon: Award, label: isAr ? 'الخصومات والمكافآت' : 'Deductions & Awards' },
            { id: 'leaves', icon: Calendar, label: isAr ? `الإجازات${pendingLeaves.length ? ` (${pendingLeaves.length})` : ''}` : `Leaves${pendingLeaves.length ? ` (${pendingLeaves.length})` : ''}` },
            { id: 'calendar', icon: CalendarDays, label: isAr ? 'التقويم' : 'Calendar' },
            { id: 'kpis', icon: BarChart3, label: isAr ? 'مؤشرات الأداء' : 'KPIs' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          {/* 1. ATTENDANCE TAB */}
          {subTab === 'attendance' && (
            <>
              <div className="px-3.5 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>
                  {isAr
                    ? 'الافتراضي: جميع الموظفين النشطين بدون إجازة معتمدة يُعتبرون حاضرين في الموعد — سجّل الاستثناءات فقط (حتى اليوم، لا يُسمح بتواريخ مستقبلية).'
                    : 'Default rule: Active employees with no approved leave are assumed Present On-Time unless logged otherwise (today or past dates only).'}
                </span>
                <span className="inline-flex items-center gap-2 text-[11px] font-mono bg-white/80 border border-emerald-200 px-2.5 py-0.5 rounded-lg shrink-0" dir="ltr">
                  <span>{monthWorkingDays}d</span>
                  <span className="text-emerald-300">|</span>
                  <span>{hrConfig.workPolicies.workStartTime || '09:00'}–{hrConfig.workPolicies.workEndTime || '17:00'}</span>
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'الاستثناءات المسجلة' : 'Logged Exceptions'}</div>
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
                  <div className="text-[11px] font-bold text-indigo-700">{isAr ? 'الإضافي الفعلي (دقيقة)' : 'Effective OT (min)'}</div>
                  <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">{attSummary.totals.effectiveOvertimeMinutes ?? Math.round((attSummary.totals.effectiveOvertimeHours || 0) * 60)}m</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      filtersOpen || deptFilter !== 'all' || attTypeFilter !== 'all' || attSearch
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تصفية' : 'Filters'}</span>
                    {(deptFilter !== 'all' ? 1 : 0) + (attTypeFilter !== 'all' ? 1 : 0) + (attSearch ? 1 : 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-brand-500 text-white text-[10px] font-mono">
                        {(deptFilter !== 'all' ? 1 : 0) + (attTypeFilter !== 'all' ? 1 : 0) + (attSearch ? 1 : 0)}
                      </span>
                    )}
                  </button>
                </div>
                {filtersOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <input
                      type="text"
                      value={attSearch}
                      onChange={(e) => setAttSearch(e.target.value)}
                      placeholder={isAr ? 'بحث بالاسم أو الكود أو الملاحظات...' : 'Search name, code, notes...'}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <select
                      value={deptFilter}
                      onChange={(e) => setDeptFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{isAr ? d.nameAr || d.nameEn : d.nameEn || d.nameAr}</option>
                      ))}
                    </select>
                    <select
                      value={attTypeFilter}
                      onChange={(e) => setAttTypeFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل الأنواع' : 'All Event Types'}</option>
                      {HR_ATTENDANCE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{isAr ? t.labelAr : t.labelEn}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => { setAttSearch(''); setDeptFilter('all'); setAttTypeFilter('all'); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'مسح التصفية' : 'Clear'}
                    </button>
                  </div>
                )}
              </div>

              {monthLogs.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لا توجد استثناءات حضور مسجلة لهذا الشهر' : 'No attendance exceptions logged for this month'}
                  subtitle={isAr ? 'الجميع يُحتسبون حاضرين في الموعد افتراضياً.' : 'Everyone defaults to Present On-Time.'}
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
                        <th className="py-2.5 px-3 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                        <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {monthLogs.map((l) => {
                        return (
                          <tr key={l.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{isAr ? l.employeeNameAr : l.employeeNameEn}</div>
                              <CopyableCode code={l.employeeCode || l.employeeId} />
                            </td>
                            <td className="py-2.5 px-3 font-mono" dir="ltr">{l.date}</td>
                            <td className="py-2.5 px-3">
                              <HrEventBadge
                                type={l.type}
                                workPolicies={hrConfig.workPolicies}
                                isAr={isAr}
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              {(() => {
                                const emp = employees.find((e) => e.id === l.employeeId);
                                const m = computeAttendanceEntryMetrics(l, hrConfig.workPolicies, resolveEmployeeCategory(emp));
                                const eq = Number(m.lateDayEquivalent.toFixed(2));
                                const money = eq * getEmployeeDailyRate(emp);
                                return (
                                  <div className="leading-tight">
                                    <div>{m.lateMinutesNet} {isAr ? 'د' : 'm'}</div>
                                    {m.lateDayEquivalent > 0 && (
                                      <div className="text-[10px] font-bold text-amber-700 mt-0.5">
                                        {eq}d · {fmtMoney(money)} EGP
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              {(() => {
                                const emp = employees.find((e) => e.id === l.employeeId);
                                const m = computeAttendanceEntryMetrics(l, hrConfig.workPolicies, resolveEmployeeCategory(emp));
                                const eq = Number(m.overtimeDayEquivalent.toFixed(2));
                                const money = eq * getEmployeeDailyRate(emp);
                                return (
                                  <div className="leading-tight">
                                    <div>{m.overtimeMinutes}m</div>
                                    {m.overtimeDayEquivalent > 0 && (
                                      <div className="text-[10px] font-bold text-indigo-700 mt-0.5">
                                        {eq}d · {fmtMoney(money)} EGP
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 max-w-[200px] whitespace-normal break-words">
                              {l.notes || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-end">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const empObj = employees.find((e) => e.id === l.employeeId) || { id: l.employeeId, nameAr: l.employeeNameAr, nameEn: l.employeeNameEn, employeeCode: l.employeeCode };
                                    setProfileEmp(empObj);
                                  }}
                                  title={isAr ? 'ملف الموظف' : 'Employee Profile'}
                                  className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                                >
                                  <User className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAuditTrail({
                                      collectionName: 'hr_attendance_logs',
                                      docId: l.id,
                                      title: `${isAr ? l.employeeNameAr : l.employeeNameEn} — ${l.date}`,
                                    })
                                  }
                                  title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                                {canManageAttendance && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAttModal({
                                          id: l.id,
                                          employeeId: l.employeeId,
                                          date: l.date,
                                          type: l.type,
                                          lateMinutes: l.lateMinutes || '',
                                          overtimeMinutes:
                                            l.overtimeMinutes ??
                                            (l.overtimeHours ? Math.round(l.overtimeHours * 60) : ''),
                                          notes: l.notes || '',
                                        })
                                      }
                                      title={isAr ? 'تعديل' : 'Edit'}
                                      className="p-1.5 rounded-lg text-brand-600 hover:bg-brand-50 cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => deleteAttendance(l.id)}
                                      title={isAr ? 'حذف' : 'Delete'}
                                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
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

          {/* 2. VISUAL CALENDAR TAB */}
          {subTab === 'calendar' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="w-full sm:w-72">
                    <SearchableSelect
                      options={umbrellaEmpOptions}
                      value={calendarEmpId}
                      isAr={isAr}
                      onChange={setCalendarEmpId}
                      placeholder={isAr ? 'اختر الموظف...' : 'Select employee...'}
                    />
                  </div>
                  {calendarEmpId && (() => {
                    const calEmp = employees.find((e) => e.id === calendarEmpId);
                    const shift = getEmployeeShiftLabel(calEmp);
                    return (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold ${
                          shift.isCustom
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                        title={shift.isCustom ? (isAr ? 'مواعيد عمل مخصصة' : 'Custom working hours') : (isAr ? 'مواعيد عمل افتراضية' : 'Standard working hours')}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span className="font-mono" dir="ltr">{shift.start}–{shift.end}</span>
                        <span className="text-[10px] opacity-75">
                          ({shift.isCustom ? (isAr ? 'مخصص' : 'Custom') : (isAr ? 'افتراضي' : 'Std')})
                        </span>
                      </span>
                    );
                  })()}
                  <span className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-bold text-slate-600">
                    {isAr ? `أيام العمل: ${monthWorkingDays}` : `Work Days: ${monthWorkingDays}`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white text-slate-700 border border-slate-200">
                    <span className="w-2.5 h-2.5 rounded-xs bg-white border border-slate-300" />
                    {isAr ? 'يوم عمل' : 'Working Day'}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                    <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-300" />
                    {isAr ? 'راحة أسبوعية' : 'Weekly Off'}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-50/60 text-violet-700 border border-violet-200/80">
                    <span className="w-2.5 h-2.5 rounded-xs bg-violet-100 border border-violet-300" />
                    {isAr ? 'عطلة رسمية' : 'Official Holiday'}
                  </span>
                  <span className="text-slate-300">|</span>
                  {HR_ATTENDANCE_TYPES.map((t) => (
                    <HrEventBadge
                      key={t.value}
                      type={t.value}
                      workPolicies={hrConfig.workPolicies}
                      isAr={isAr}
                      size="xs"
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-black text-slate-500">
                {HR_WEEKDAYS.map((w) => (
                  <div key={w.day} className="py-1">{isAr ? w.shortAr : w.shortEn}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarData.map((cell, idx) => {
                  if (!cell) return <div key={`empty_${idx}`} className="h-24 rounded-xl bg-slate-50/40" />;

                  const surfaceCls = cell.isFuture
                    ? 'bg-slate-50/40 border-dashed border-slate-200 text-slate-300'
                    : cell.holiday
                    ? 'bg-violet-50/40 border-violet-200/70 text-slate-800'
                    : cell.isWeekend
                    ? 'bg-slate-100/90 border-slate-200 text-slate-600'
                    : 'bg-white border-slate-200 text-slate-800';

                  const canClick = canManageAttendance && !cell.isFuture && Boolean(calendarEmpId);

                  const dayEvents = [...cell.logs];
                  if (cell.leave && !dayEvents.some((ev) => ev.type === 'approved_leave')) {
                    dayEvents.unshift({
                      id: `leave_${cell.leave.id}`,
                      type: 'approved_leave',
                      _leaveLabel: isAr
                        ? HR_LEAVE_TYPES_MAP[cell.leave.leaveType]?.labelAr || cell.leave.leaveType
                        : HR_LEAVE_TYPES_MAP[cell.leave.leaveType]?.labelEn || cell.leave.leaveType,
                    });
                  }

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={!canClick}
                      onClick={() =>
                        setAttModal({
                          id: '',
                          employeeId: calendarEmpId,
                          date: cell.iso,
                          type: '',
                          lateMinutes: '',
                          overtimeMinutes: '',
                          notes: '',
                        })
                      }
                      className={`h-24 p-2 rounded-xl border text-start flex flex-col justify-between transition ${surfaceCls} ${
                        canClick ? 'hover:border-brand-300 hover:shadow-xs cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="w-full flex items-start justify-between gap-1">
                        <span className="font-mono text-xs font-black">{cell.day}</span>
                        {cell.holiday ? (
                          <span
                            className="text-[9px] font-bold text-violet-700 truncate max-w-[75%]"
                            title={isAr ? cell.holiday.nameAr : cell.holiday.nameEn}
                          >
                            {isAr ? cell.holiday.nameAr : cell.holiday.nameEn}
                          </span>
                        ) : cell.isWeekend ? (
                          <span className="text-[9px] font-bold text-slate-400">
                            {isAr ? 'راحة' : 'Off'}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1 min-h-[24px]">
                        {dayEvents.map((ev) => {
                          const meta = HR_ATTENDANCE_TYPES_MAP[ev.type];
                          if (!meta) return null;
                          const { icon, theme } = resolveEventAppearance(ev.type, hrConfig.workPolicies);
                          const label = isAr ? meta.labelAr : meta.labelEn;
                          let detail = label;
                          if (ev.type === 'late' && (ev.lateMinutes || ev.lateMinutesNet)) {
                            detail = `${label}: ${ev.lateMinutes ?? ev.lateMinutesNet}m`;
                          } else if (ev.type === 'overtime') {
                            const mins = ev.overtimeMinutes ?? Math.round((ev.overtimeHours || 0) * 60);
                            if (mins) detail = `${label}: ${mins}m`;
                          } else if (ev._leaveLabel) {
                            detail = `${label} (${ev._leaveLabel})`;
                          }
                          return (
                            <span
                              key={ev.id}
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCalEventModal({
                                  ev,
                                  leave: ev._leaveLabel ? cell.leave : null,
                                  date: cell.iso,
                                  employeeName: (() => {
                                    const emp = employees.find((x) => x.id === calendarEmpId);
                                    return emp ? (isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr) : calendarEmpId;
                                  })(),
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setCalEventModal({
                                    ev,
                                    leave: ev._leaveLabel ? cell.leave : null,
                                    date: cell.iso,
                                    employeeName: (() => {
                                      const emp = employees.find((x) => x.id === calendarEmpId);
                                      return emp ? (isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr) : calendarEmpId;
                                    })(),
                                  });
                                }
                              }}
                              title={detail}
                              className={`w-6 h-6 rounded-lg border inline-flex items-center justify-center hover:scale-110 transition cursor-pointer ${theme.chipIcon}`}
                            >
                              <HrEventIcon iconKey={icon} className="w-3.5 h-3.5" />
                            </span>
                          );
                        })}
                        {dayEvents.length === 0 && !cell.isFuture && !cell.isWeekend && !cell.holiday && (
                          <span className="text-[9px] font-semibold text-slate-400">
                            {isAr ? 'حاضر' : 'Present'}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. LEAVES TAB */}
          {subTab === 'leaves' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                  <div className="text-[11px] font-bold text-amber-700">{isAr ? 'طلبات معلقة' : 'Pending Approval'}</div>
                  <div className="text-xl font-black font-mono text-amber-900 mt-0.5">{pendingLeaves.length}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'إجازات معتمدة' : 'Approved'}</div>
                  <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">{approvedYearLeaves.length}</div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
                  <div className="text-[11px] font-bold text-sky-700">{isAr ? 'تم توقيعها وإرفاقها' : 'Signed & Filed'}</div>
                  <div className="text-xl font-black font-mono text-sky-900 mt-0.5">{signedApprovedLeaves.length}</div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                  <div className="text-[11px] font-bold text-rose-700">{isAr ? 'بانتظار توقيع الموظف' : 'Awaiting Signature'}</div>
                  <div className="text-xl font-black font-mono text-rose-900 mt-0.5">{awaitingSignatureLeaves.length}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'pending', label: isAr ? `معلقة (${pendingLeaves.length})` : `Pending (${pendingLeaves.length})` },
                      { id: 'awaiting_signature', label: isAr ? `بانتظار التوقيع (${awaitingSignatureLeaves.length})` : `Awaiting Sign (${awaitingSignatureLeaves.length})` },
                      { id: 'all', label: isAr ? `كل الطلبات (${yearLeaves.length})` : `All (${yearLeaves.length})` },
                      { id: 'balances', label: isAr ? 'أرصدة الموظفين' : 'Balances' },
                      { id: 'encashments', label: isAr ? `التعويضات المالية (${visibleEncashments.length})` : `Encashments (${visibleEncashments.length})` },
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
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      filtersOpen || leaveTypeFilter !== 'all' || leaveSearch
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تصفية' : 'Filters'}</span>
                    {(leaveTypeFilter !== 'all' ? 1 : 0) + (leaveSearch ? 1 : 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-brand-500 text-white text-[10px] font-mono">
                        {(leaveTypeFilter !== 'all' ? 1 : 0) + (leaveSearch ? 1 : 0)}
                      </span>
                    )}
                  </button>
                </div>
                {filtersOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <input
                      type="text"
                      value={leaveSearch}
                      onChange={(e) => setLeaveSearch(e.target.value)}
                      placeholder={isAr ? 'بحث بالاسم أو السبب أو الملاحظات...' : 'Search name, reason, notes...'}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <select
                      value={leaveTypeFilter}
                      onChange={(e) => setLeaveTypeFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل أنواع الإجازات' : 'All Leave Types'}</option>
                      {HR_LEAVE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{isAr ? t.labelAr : t.labelEn}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => { setLeaveSearch(''); setLeaveTypeFilter('all'); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'مسح التصفية' : 'Clear'}
                    </button>
                  </div>
                )}
              </div>

              {(leaveView === 'pending' || leaveView === 'awaiting_signature' || leaveView === 'all') && (
                (() => {
                  const baseList =
                    leaveView === 'pending'
                      ? pendingLeaves
                      : leaveView === 'awaiting_signature'
                      ? awaitingSignatureLeaves
                      : yearLeaves;
                  const lq = leaveSearch.trim().toLowerCase();
                  const list = baseList.filter((r) => {
                    if (leaveTypeFilter !== 'all' && r.leaveType !== leaveTypeFilter) return false;
                    if (lq) {
                      const hay = `${r.employeeNameAr || ''} ${r.employeeNameEn || ''} ${r.employeeCode || ''} ${r.reason || ''} ${r.decisionNote || ''}`.toLowerCase();
                      if (!hay.includes(lq)) return false;
                    }
                    return true;
                  });
                  if (list.length === 0) {
                    return (
                      <HairlineEmptyState
                        isAr={isAr}
                        title={
                          leaveView === 'pending'
                            ? (isAr ? 'لا توجد طلبات معلقة' : 'No pending leave requests')
                            : leaveView === 'awaiting_signature'
                            ? (isAr ? 'جميع الإجازات المعتمدة موقعة ومرفقة ✓' : 'All approved leaves are signed & filed')
                            : (isAr ? 'لا توجد طلبات إجازة' : 'No leave requests')
                        }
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
                            <th className="py-2.5 px-3 text-start">{isAr ? 'السبب / ملاحظات' : 'Notes / Reason'}</th>
                            <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة وقرارات الإدارة' : 'Status / Hierarchy'}</th>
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
                            const decisions = Object.entries(r.managerDecisions || {});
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
                                <td className="py-2.5 px-3 font-mono text-[11px]">
                                  {r.startDate} {dirArrow} {r.endDate}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold">{r.daysCount}</td>
                                <td className="py-2.5 px-3 text-slate-600 max-w-[180px] whitespace-normal break-words">
                                  <div>{r.reason || '—'}</div>
                                  {r.decisionNote && (
                                    <div className="text-[10px] text-slate-400 mt-0.5">{r.decisionNote}</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-bold ${stCls}`}>
                                      {r.status}
                                    </span>
                                    {r.status === 'approved' && (
                                      r.signedApproval?.dataUrl ? (
                                        <a
                                          href={r.signedApproval.dataUrl}
                                          download={r.signedApproval.name || 'signed_approval'}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-bold hover:bg-sky-100"
                                          title={r.signedApproval.name}
                                        >
                                          <FileCheck2 className="w-2.5 h-2.5" />
                                          {isAr ? 'موقّع' : 'Signed'}
                                        </a>
                                      ) : (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold">
                                          {isAr ? 'بانتظار التوقيع' : 'Awaiting Sign'}
                                        </span>
                                      )
                                    )}
                                  </div>
                                  {Array.isArray(r.attachments) && r.attachments.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {r.attachments.map((att) => (
                                        <a
                                          key={att.id || att.name}
                                          href={att.dataUrl}
                                          download={att.name}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold hover:bg-slate-200"
                                        >
                                          <Paperclip className="w-2.5 h-2.5" />
                                          <span className="max-w-[90px] truncate">{att.name}</span>
                                        </a>
                                      ))}
                                    </div>
                                  )}
                                  {decisions.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {decisions.map(([mid, d]) => (
                                        <span
                                          key={mid}
                                          className={`text-[9px] px-1.5 py-0.2 rounded font-bold ${
                                            d.decision === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                                          }`}
                                          title={d.note || ''}
                                        >
                                          {d.byName}: {d.decision}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-end">
                                  <div className="inline-flex items-center gap-1">
                                    {r.status === 'approved' && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => printLeaveApproval(r)}
                                          title={isAr ? 'طباعة نموذج اعتماد الإجازة للتوقيع' : 'Print leave approval slip for signature'}
                                          className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                                        >
                                          <Printer className="w-3.5 h-3.5" />
                                        </button>
                                        {(isGeneralAdmin || canManageLeaves) && (
                                          <label
                                            title={
                                              r.signedApproval?.dataUrl
                                                ? (isAr ? 'استبدال النموذج الموقّع' : 'Replace signed approval')
                                                : (isAr ? 'رفع النموذج الموقّع من الموظف' : 'Upload employee-signed approval')
                                            }
                                            className={`p-1.5 rounded-lg cursor-pointer ${
                                              r.signedApproval?.dataUrl
                                                ? 'bg-sky-50 text-sky-700 hover:bg-sky-100'
                                                : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                            }`}
                                          >
                                            <Upload className="w-3.5 h-3.5" />
                                            <input
                                              type="file"
                                              accept="image/*,application/pdf"
                                              className="hidden"
                                              onChange={(e) => {
                                                const f = e.target.files?.[0];
                                                e.target.value = '';
                                                if (f) handleUploadSignedApproval(r, f);
                                              }}
                                            />
                                          </label>
                                        )}
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openAuditTrail({
                                          collectionName: 'hr_leave_requests',
                                          docId: r.id,
                                          title: `${isAr ? r.employeeNameAr : r.employeeNameEn} — ${r.startDate}`,
                                        })
                                      }
                                      title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                                    >
                                      <History className="w-3.5 h-3.5" />
                                    </button>
                                    {canDecideReq(r) && r.status !== 'cancelled' && r.status !== 'rejected' && (
                                      <>
                                        {r.status === 'pending' && (
                                          <button
                                            type="button"
                                            onClick={() => setLeaveDecisionModal({ req: r, decision: 'approved', decisionNote: '' })}
                                            title={isAr ? 'اعتماد' : 'Approve'}
                                            className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                          >
                                          <Check className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setLeaveDecisionModal({ req: r, decision: 'rejected', decisionNote: '' })}
                                        title={isAr ? 'رفض (فيتو أعلى يعلو على الموافقات)' : 'Reject (Veto overrides approvals)'}
                                        className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                      </>
                                    )}
                                  </div>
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
                        <th className="py-2.5 px-2 w-8" />
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'سنوية (متبقي/إجمالي)' : 'Annual'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'عارضة (متبقي/إجمالي)' : 'Casual'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'مرضية (متبقي/إجمالي)' : 'Sick'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'بدون أجر' : 'Unpaid'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'مرحّل افتتاحي (سنوية فقط)' : 'Opening Carryover (Annual)'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {balanceRows
                        .filter(({ emp }) => {
                          const q = leaveSearch.trim().toLowerCase();
                          if (!q) return true;
                          return `${emp.nameAr || ''} ${emp.nameEn || ''} ${emp.employeeCode || ''}`.toLowerCase().includes(q);
                        })
                        .map(({ emp, balances, periods }) => {
                          const hasSi = String(emp?.hrProfile?.socialInsurance?.status || '').toLowerCase() === 'active';
                          const isExpanded = expandedBalanceEmpIds.has(emp.id);
                          const co = balances.openingCarryover;
                          const empAllLeaves = leaveRequests
                            .filter((r) => String(r.employeeId) === String(emp.id))
                            .filter((r) => (leaveTypeFilter === 'all' ? true : r.leaveType === leaveTypeFilter))
                            .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
                          const empYearLeaves = empAllLeaves.filter((r) => String(r.startDate || '').slice(0, 4) === String(year));
                          const displayedLeaves = balanceHistoryScope === 'year' ? empYearLeaves : empAllLeaves;
                          const empEncashments = encashments
                            .filter((x) => String(x.employeeId) === String(emp.id))
                            .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
                          const ChevronIcon = isExpanded ? ChevronDown : isAr ? ChevronLeft : ChevronRight;
                          return (
                            <React.Fragment key={emp.id}>
                              <tr
                                onClick={() => toggleBalanceExpand(emp.id)}
                                className={`cursor-pointer transition ${isExpanded ? 'bg-sky-50/40' : 'hover:bg-slate-50/70'}`}
                              >
                                <td className="py-2.5 px-2 text-center text-slate-500">
                                  <ChevronIcon className="w-4 h-4 inline-block" />
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</span>
                                    {hasSi && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">
                                        {isAr ? 'تأمينات' : 'SI'}
                                      </span>
                                    )}
                                    <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-mono font-bold">
                                      {empAllLeaves.length}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                    <CopyableCode code={emp.employeeCode || emp.id} />
                                    {balances.period && (
                                      <span className="text-[10px] font-mono text-slate-400" dir="ltr">
                                        {balances.period.startDate} → {balances.period.endDate}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold text-sky-700">
                                  {balances.annual.remainingDays} / {balances.annual.entitlement}
                                  {balances.annual.encashedDays > 0 && (
                                    <div className="text-[9px] text-emerald-700 font-sans font-bold">
                                      {isAr ? `معوَّض: ${balances.annual.encashedDays}d` : `Encashed: ${balances.annual.encashedDays}d`}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold text-indigo-700">{balances.casual.remainingDays} / {balances.casual.entitlement}</td>
                                <td className="py-2.5 px-3 font-mono font-bold text-amber-700">{balances.sick.remainingDays} / {balances.sick.entitlement}</td>
                                <td className="py-2.5 px-3 font-mono text-rose-700">{balances.unpaid.approvedDays}</td>
                                <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                                  {co?.days > 0 ? (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 font-mono text-[10px] font-bold">
                                        {co.remainingDays} / {co.days}d ({co.year})
                                      </span>
                                      {canRequestEncashment && co.remainingDays > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => openEncashModal({ emp, sourceType: 'opening_carryover', maxDays: co.remainingDays })}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-bold cursor-pointer"
                                        >
                                          <Banknote className="w-3 h-3" />
                                          {isAr ? 'تعويض' : 'Encash'}
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-300">—</span>
                                  )}
                                </td>
                              </tr>

                              {isExpanded && (
                                <tr className="bg-slate-50/80">
                                  <td colSpan={7} className="p-3 sm:p-4 space-y-3 border-t border-slate-200">
                                    {/* Validity Periods & Opening Carryover Cards */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                      {periods.map((p) => {
                                        const pBal = computeEmployeeLeaveBalances(emp.id, leaveRequests, hrConfig.workPolicies, p.startDate, emp);
                                        return (
                                          <div key={p.id} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1.5 text-[11px]">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-mono font-bold text-slate-800" dir="ltr">
                                                {p.startDate} → {p.endDate}
                                              </span>
                                              {canRequestEncashment && pBal.annual.remainingDays > 0 && (
                                                <button
                                                  type="button"
                                                  onClick={() => openEncashModal({ emp, sourceType: 'period', period: p, maxDays: pBal.annual.remainingDays })}
                                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 text-[10px] font-bold cursor-pointer"
                                                >
                                                  <Banknote className="w-3 h-3" />
                                                  {isAr ? 'تعويض' : 'Encash'}
                                                </button>
                                              )}
                                            </div>
                                            <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                                              <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 font-bold">
                                                {isAr ? 'سنوية:' : 'Ann:'} {pBal.annual.remainingDays}/{p.annual}
                                              </span>
                                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 font-bold">
                                                {isAr ? 'عارضة:' : 'Cas:'} {pBal.casual.remainingDays}/{p.casual}
                                              </span>
                                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold">
                                                {isAr ? 'مرضية:' : 'Sick:'} {pBal.sick.remainingDays}/{p.sick}
                                              </span>
                                            </div>
                                            {(p.encashedAnnualDays > 0 || p.pendingEncashDays > 0) && (
                                              <div className="text-[10px] text-emerald-700 font-bold">
                                                {isAr ? `معوَّض: ${p.encashedAnnualDays}d` : `Encashed: ${p.encashedAnnualDays}d`}
                                                {p.pendingEncashDays > 0 && (
                                                  <span className="ms-1.5 text-amber-700">
                                                    ({isAr ? `قيد الموافقة: ${p.pendingEncashDays}d` : `Pending: ${p.pendingEncashDays}d`})
                                                  </span>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}

                                      {co?.days > 0 && (
                                        <div className="p-2.5 rounded-xl bg-purple-50/70 border border-purple-200 space-y-1.5 text-[11px]">
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="font-black text-purple-900">
                                              {isAr ? `مرحّل افتتاحي (${co.year}) — سنوية فقط` : `Opening Carryover (${co.year}) — Annual`}
                                            </span>
                                            <span className="px-1.5 py-0.5 rounded bg-white text-purple-800 border border-purple-200 text-[9px] font-bold">
                                              {isAr ? 'للتعويض فقط' : 'Encash-only'}
                                            </span>
                                          </div>
                                          <div className="font-mono text-[10px] text-purple-900 flex flex-wrap gap-2">
                                            <span>{isAr ? 'متبقي:' : 'Rem:'} <strong>{co.remainingDays}d</strong> / {co.days}d</span>
                                            {co.encashedDays > 0 && <span className="text-emerald-800">{isAr ? 'معوَّض:' : 'Encashed:'} {co.encashedDays}d</span>}
                                            {co.pendingEncashDays > 0 && <span className="text-amber-800">{isAr ? 'معلق:' : 'Pending:'} {co.pendingEncashDays}d</span>}
                                          </div>
                                          <div className="flex items-center gap-1.5 pt-0.5">
                                            {canRequestEncashment && co.remainingDays > 0 && (
                                              <button
                                                type="button"
                                                onClick={() => openEncashModal({ emp, sourceType: 'opening_carryover', maxDays: co.remainingDays })}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-bold cursor-pointer"
                                              >
                                                <Banknote className="w-3 h-3" />
                                                {isAr ? 'طلب تعويض' : 'Request Encashment'}
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openAuditTrail({
                                                  collectionName: 'employees',
                                                  docId: emp.id,
                                                  title: `${isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr} — ${isAr ? 'الأرصدة والترحيل' : 'Balances & Carryover'}`,
                                                })
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-purple-200 text-purple-800 text-[10px] font-bold cursor-pointer"
                                            >
                                              <History className="w-3 h-3" />
                                              {isAr ? 'التدقيق' : 'Audit'}
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>

                                    {/* Mini Encashments Summary if any */}
                                    {empEncashments.length > 0 && (
                                      <div className="border border-purple-200 rounded-xl overflow-hidden bg-white">
                                        <div className="px-3 py-1.5 bg-purple-50 border-b border-purple-100 font-black text-purple-900 text-[11px] flex items-center justify-between">
                                          <span>{isAr ? `طلبات التعويض المالي (${empEncashments.length})` : `Encashment Records (${empEncashments.length})`}</span>
                                          <button
                                            type="button"
                                            onClick={() => setLeaveView('encashments')}
                                            className="text-[10px] underline text-purple-700 cursor-pointer"
                                          >
                                            {isAr ? 'عرض الكل' : 'Open Encashments'}
                                          </button>
                                        </div>
                                        <div className="divide-y divide-slate-100">
                                          {empEncashments.map((enc) => (
                                            <div key={enc.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="font-bold text-slate-800">{isAr ? enc.sourceLabelAr : enc.sourceLabelEn}</span>
                                                <span className="font-mono text-slate-600">{enc.days}d · {fmtMoney(enc.amountEgp)} EGP · {enc.paymentMonthKey}</span>
                                                <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold border ${
                                                  enc.status === 'rejected'
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                    : enc.status === 'pending'
                                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                      : enc.paymentStatus === 'paid'
                                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                        : 'bg-sky-50 text-sky-700 border-sky-200'
                                                }`}>
                                                  {enc.status === 'rejected'
                                                    ? (isAr ? 'مرفوض' : 'Rejected')
                                                    : enc.status === 'pending'
                                                      ? (isAr ? 'بانتظار الإدارة' : 'Pending Admin')
                                                      : enc.paymentStatus === 'paid'
                                                        ? (isAr ? 'مدفوع' : 'Paid')
                                                        : (isAr ? 'معتمد · غير مدفوع' : 'Approved · Unpaid')}
                                                </span>
                                                {enc.paymentStatus === 'paid' && (
                                                  <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold border ${enc.signedReceipt?.dataUrl ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                                                    {enc.signedReceipt?.dataUrl ? (isAr ? 'موقّع' : 'Signed') : (isAr ? 'بانتظار التوقيع' : 'Awaiting Sign')}
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {/* Full Inline Leave History (All Statuses incl. Rejected) */}
                                    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                                      <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-black text-slate-800 text-[11px]">
                                          {isAr ? `سجل طلبات الإجازات الكامل (${displayedLeaves.length})` : `Full Leave History (${displayedLeaves.length})`}
                                        </span>
                                        <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden text-[10px] font-bold">
                                          <button
                                            type="button"
                                            onClick={() => setBalanceHistoryScope('all')}
                                            className={`px-2.5 py-1 cursor-pointer ${balanceHistoryScope === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
                                          >
                                            {isAr ? `الكل (${empAllLeaves.length})` : `All History (${empAllLeaves.length})`}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setBalanceHistoryScope('year')}
                                            className={`px-2.5 py-1 cursor-pointer ${balanceHistoryScope === 'year' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
                                          >
                                            {isAr ? `${year} (${empYearLeaves.length})` : `${year} (${empYearLeaves.length})`}
                                          </button>
                                        </div>
                                      </div>

                                      {displayedLeaves.length === 0 ? (
                                        <div className="p-4 text-center text-slate-400">
                                          {isAr ? 'لا توجد طلبات إجازة مسجلة.' : 'No leave requests recorded.'}
                                        </div>
                                      ) : (
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-[11px]">
                                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold">
                                              <tr>
                                                <th className="py-2 px-3 text-start">{isAr ? 'النوع' : 'Type'}</th>
                                                <th className="py-2 px-3 text-start">{isAr ? 'الفترة' : 'Dates'}</th>
                                                <th className="py-2 px-3 text-start">{isAr ? 'الأيام' : 'Days'}</th>
                                                <th className="py-2 px-3 text-start">{isAr ? 'السبب والملاحظات' : 'Reason & Notes'}</th>
                                                <th className="py-2 px-3 text-start">{isAr ? 'الحالة والقرارات' : 'Status & Decisions'}</th>
                                                <th className="py-2 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                              {displayedLeaves.map((r) => {
                                                const ltMeta = HR_LEAVE_TYPES_MAP[r.leaveType];
                                                const stCls =
                                                  r.status === 'approved'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : r.status === 'rejected'
                                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                      : r.status === 'cancelled'
                                                        ? 'bg-slate-100 text-slate-500 border-slate-200'
                                                        : 'bg-amber-50 text-amber-800 border-amber-200';
                                                const decisions = Object.entries(r.managerDecisions || {});
                                                return (
                                                  <tr key={r.id} className="hover:bg-slate-50/60">
                                                    <td className="py-2 px-3">
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-bold text-[10px]">
                                                        {isAr ? ltMeta?.labelAr || r.leaveType : ltMeta?.labelEn || r.leaveType}
                                                      </span>
                                                    </td>
                                                    <td className="py-2 px-3 font-mono whitespace-nowrap" dir="ltr">
                                                      {r.startDate} {dirArrow} {r.endDate}
                                                    </td>
                                                    <td className="py-2 px-3 font-mono font-bold">{r.daysCount}</td>
                                                    <td className="py-2 px-3 text-slate-600 max-w-[200px] whitespace-normal break-words">
                                                      <div>{r.reason || '—'}</div>
                                                      {r.decisionNote && (
                                                        <div className="text-[10px] text-rose-600 mt-0.5">{r.decisionNote}</div>
                                                      )}
                                                    </td>
                                                    <td className="py-2 px-3 space-y-1">
                                                      <div className="flex flex-wrap items-center gap-1">
                                                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${stCls}`}>
                                                          {r.status}
                                                        </span>
                                                        {r.status === 'approved' && (
                                                          r.signedApproval?.dataUrl ? (
                                                            <a
                                                              href={r.signedApproval.dataUrl}
                                                              download={r.signedApproval.name || 'signed_approval'}
                                                              target="_blank"
                                                              rel="noreferrer"
                                                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-bold"
                                                            >
                                                              <FileCheck2 className="w-2.5 h-2.5" />
                                                              {isAr ? 'موقّع' : 'Signed'}
                                                            </a>
                                                          ) : (
                                                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold">
                                                              {isAr ? 'بانتظار التوقيع' : 'Awaiting Sign'}
                                                            </span>
                                                          )
                                                        )}
                                                      </div>
                                                      {Array.isArray(r.attachments) && r.attachments.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                          {r.attachments.map((att) => (
                                                            <a
                                                              key={att.id || att.name}
                                                              href={att.dataUrl}
                                                              download={att.name}
                                                              target="_blank"
                                                              rel="noreferrer"
                                                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold"
                                                            >
                                                              <Paperclip className="w-2.5 h-2.5" />
                                                              <span className="max-w-[90px] truncate">{att.name}</span>
                                                            </a>
                                                          ))}
                                                        </div>
                                                      )}
                                                      {decisions.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                          {decisions.map(([mid, d]) => (
                                                            <span
                                                              key={mid}
                                                              title={d.note || ''}
                                                              className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                                                                d.decision === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                                                              }`}
                                                            >
                                                              {d.byName}: {d.decision}
                                                            </span>
                                                          ))}
                                                        </div>
                                                      )}
                                                    </td>
                                                    <td className="py-2 px-3 text-end whitespace-nowrap">
                                                      <div className="inline-flex items-center gap-1">
                                                        {r.status === 'approved' && (
                                                          <>
                                                            <button
                                                              type="button"
                                                              onClick={() => printLeaveApproval(r)}
                                                              className="p-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                                                              title={isAr ? 'طباعة' : 'Print'}
                                                            >
                                                              <Printer className="w-3.5 h-3.5" />
                                                            </button>
                                                            {(isGeneralAdmin || canManageLeaves) && (
                                                              <label className="p-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 cursor-pointer" title={isAr ? 'رفع الموقّع' : 'Upload Signed'}>
                                                                <Upload className="w-3.5 h-3.5" />
                                                                <input
                                                                  type="file"
                                                                  accept="image/*,application/pdf"
                                                                  className="hidden"
                                                                  onChange={(e) => {
                                                                    const f = e.target.files?.[0];
                                                                    e.target.value = '';
                                                                    if (f) handleUploadSignedApproval(r, f);
                                                                  }}
                                                                />
                                                              </label>
                                                            )}
                                                          </>
                                                        )}
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            openAuditTrail({
                                                              collectionName: 'hr_leave_requests',
                                                              docId: r.id,
                                                              title: `${isAr ? r.employeeNameAr : r.employeeNameEn} — ${r.startDate}`,
                                                            })
                                                          }
                                                          className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                                                          title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                                        >
                                                          <History className="w-3.5 h-3.5" />
                                                        </button>
                                                        {canDecideReq(r) && r.status !== 'cancelled' && r.status !== 'rejected' && (
                                                          <>
                                                            {r.status === 'pending' && (
                                                              <button
                                                                type="button"
                                                                onClick={() => setLeaveDecisionModal({ req: r, decision: 'approved', decisionNote: '' })}
                                                                className="p-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                                                title={isAr ? 'اعتماد' : 'Approve'}
                                                              >
                                                                <Check className="w-3.5 h-3.5" />
                                                              </button>
                                                            )}
                                                            <button
                                                              type="button"
                                                              onClick={() => setLeaveDecisionModal({ req: r, decision: 'rejected', decisionNote: '' })}
                                                              className="p-1 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                                                              title={isAr ? 'رفض' : 'Reject'}
                                                            >
                                                              <X className="w-3.5 h-3.5" />
                                                            </button>
                                                          </>
                                                        )}
                                                      </div>
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}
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
              )}

              {leaveView === 'encashments' && (
                visibleEncashments.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد طلبات تعويض مالي للإجازات' : 'No Annual leave encashment records'}
                    subtitle={isAr ? 'يمكنك طلب التعويض من تبويب أرصدة الموظفين.' : 'Request encashment from the Balances view.'}
                  />
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'المصدر' : 'Source'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الأيام / الاحتساب' : 'Days & Formula'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'المبلغ' : 'Amount'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'شهر الصرف' : 'Payroll Month'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة والدفع' : 'Status & Payment'}</th>
                          <th className="py-2.5 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleEncashments.map((enc) => {
                          const isPaid = enc.status === 'approved' && enc.paymentStatus === 'paid';
                          return (
                            <React.Fragment key={enc.id}>
                            <tr className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-900">{isAr ? enc.employeeNameAr || enc.employeeNameEn : enc.employeeNameEn || enc.employeeNameAr}</div>
                                <CopyableCode code={enc.employeeCode || enc.employeeId} />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-800">{isAr ? enc.sourceLabelAr : enc.sourceLabelEn}</div>
                                {enc.note && <div className="text-[10px] text-slate-500">{enc.note}</div>}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px]">
                                <div className="font-bold">{enc.days} d</div>
                                <div className="text-[10px] text-slate-400">{fmtMoney(enc.baseSalaryUsed)} ÷ 30 × {enc.days}</div>
                              </td>
                              <td className="py-2.5 px-3 font-mono font-black text-emerald-800">{fmtMoney(enc.amountEgp)} EGP</td>
                              <td className="py-2.5 px-3 font-mono font-bold text-slate-700">{enc.paymentMonthKey}</td>
                              <td className="py-2.5 px-3 space-y-1">
                                <div className="flex flex-wrap gap-1">
                                  {enc.status === 'pending' && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                      <ShieldCheck className="w-3 h-3" />
                                      {isAr ? 'بانتظار موافقة الإدارة' : 'Pending Admin'}
                                    </span>
                                  )}
                                  {enc.status === 'rejected' && (
                                    <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                      {isAr ? 'مرفوض' : 'Rejected'}
                                    </span>
                                  )}
                                  {enc.status === 'reversed' && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-300 text-[10px] font-bold">
                                      {isAr ? 'معكوس' : 'Reversed'}
                                    </span>
                                  )}
                                  {enc.status === 'approved' && !isPaid && (
                                    <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                                      {isAr ? 'معتمد · غير مدفوع' : 'Approved · Unpaid'}
                                    </span>
                                  )}
                                  {isPaid && (
                                    <>
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                        {isAr ? 'مدفوع' : 'Paid'}
                                      </span>
                                      {enc.signedReceipt?.dataUrl ? (
                                        <a
                                          href={enc.signedReceipt.dataUrl}
                                          download={enc.signedReceipt.name || 'signed_receipt'}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-bold"
                                        >
                                          <FileCheck2 className="w-2.5 h-2.5" />
                                          {isAr ? 'إقرار موقّع' : 'Signed'}
                                        </a>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold">
                                          {isAr ? 'بانتظار الإقرار الموقّع' : 'Awaiting Receipt'}
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                                {enc.decisionNote && <div className="text-[10px] text-slate-400">{enc.decisionNote}</div>}
                              </td>
                              <td className="py-2.5 px-3 text-end whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {isGeneralAdmin && enc.status === 'pending' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setEncashDecisionModal({ enc, decision: 'approved', decisionNote: '' })}
                                        className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                        title={isAr ? 'اعتماد' : 'Approve'}
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEncashDecisionModal({ enc, decision: 'rejected', decisionNote: '' })}
                                        className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                                        title={isAr ? 'رفض' : 'Reject'}
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                  {isGeneralAdmin && enc.status === 'approved' && !isPaid && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEncashReverseInline((prev) =>
                                          prev?.id === enc.id ? null : { id: enc.id, reason: '' }
                                        )
                                      }
                                      className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                                      title={isAr ? 'عكس التعويض (غير مدفوع)' : 'Reverse unpaid encashment'}
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {isPaid && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => printEncashmentReceipt(enc)}
                                        className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                                        title={isAr ? 'طباعة إقرار استلام التعويض' : 'Print Acknowledgment of Receipt'}
                                      >
                                        <Printer className="w-3.5 h-3.5" />
                                      </button>
                                      {(isGeneralAdmin || canManageLeaves) && (
                                        <label
                                          className={`p-1.5 rounded-lg cursor-pointer ${enc.signedReceipt?.dataUrl ? 'bg-sky-50 text-sky-700 hover:bg-sky-100' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'}`}
                                          title={enc.signedReceipt?.dataUrl ? (isAr ? 'استبدال الإقرار الموقّع' : 'Replace Signed Receipt') : (isAr ? 'رفع إقرار الاستلام الموقّع' : 'Upload Signed Receipt')}
                                        >
                                          <Upload className="w-3.5 h-3.5" />
                                          <input
                                            type="file"
                                            accept="image/*,application/pdf"
                                            className="hidden"
                                            onChange={(e) => {
                                              const f = e.target.files?.[0];
                                              e.target.value = '';
                                              if (f) handleUploadEncashSignedReceipt(enc, f);
                                            }}
                                          />
                                        </label>
                                      )}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openAuditTrail({
                                        collectionName: 'hr_leave_encashments',
                                        docId: enc.id,
                                        title: `${isAr ? enc.employeeNameAr : enc.employeeNameEn} — ${enc.days}d`,
                                      })
                                    }
                                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                                    title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                  >
                                    <History className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {encashReverseInline?.id === enc.id && (
                              <tr className="bg-rose-50/70">
                                <td colSpan={7} className="px-3 py-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <span className="font-bold text-rose-900">
                                      {isAr
                                        ? `تأكيد عكس تعويض (${enc.days} يوم / ${fmtMoney(enc.amountEgp)} EGP) وإعادة الأيام للرصيد؟`
                                        : `Reverse encashment (${enc.days}d / ${fmtMoney(enc.amountEgp)} EGP) and restore days?`}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={encashReverseInline.reason}
                                        onChange={(e) => setEncashReverseInline((p) => (p ? { ...p, reason: e.target.value } : null))}
                                        placeholder={isAr ? 'السبب (اختياري)...' : 'Reason (optional)...'}
                                        className="px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-[11px] w-48"
                                      />
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={confirmReverseEncashment}
                                        className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
                                        title={isAr ? 'تأكيد العكس' : 'Confirm Reverse'}
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEncashReverseInline(null)}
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
                )
              )}
            </>
          )}

          {/* 4. KPIs TAB */}
          {subTab === 'kpis' && (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      filtersOpen || kpiScopeFilter !== 'all' || kpiPeriodFilter || kpiSearch
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تصفية' : 'Filters'}</span>
                    {(kpiScopeFilter !== 'all' ? 1 : 0) + (kpiPeriodFilter ? 1 : 0) + (kpiSearch ? 1 : 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-brand-500 text-white text-[10px] font-mono">
                        {(kpiScopeFilter !== 'all' ? 1 : 0) + (kpiPeriodFilter ? 1 : 0) + (kpiSearch ? 1 : 0)}
                      </span>
                    )}
                  </button>
                </div>
                {filtersOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <input
                      type="text"
                      value={kpiSearch}
                      onChange={(e) => setKpiSearch(e.target.value)}
                      placeholder={isAr ? 'بحث بالاسم أو القسم...' : 'Search employee or dept...'}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <select
                      value={kpiScopeFilter}
                      onChange={(e) => setKpiScopeFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'الكل (أفراد وأقسام)' : 'All Scopes'}</option>
                      <option value="employee">{isAr ? 'موظفون' : 'Employees'}</option>
                      <option value="department">{isAr ? 'أقسام' : 'Departments'}</option>
                    </select>
                    <input
                      type="text"
                      value={kpiPeriodFilter}
                      onChange={(e) => setKpiPeriodFilter(e.target.value)}
                      placeholder={isAr ? 'تصفية الفترة (2027-Q1)...' : 'Filter period (2027-Q1)...'}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => { setKpiSearch(''); setKpiScopeFilter('all'); setKpiPeriodFilter(''); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'مسح التصفية' : 'Clear'}
                    </button>
                  </div>
                )}
              </div>

              {filteredKpis.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لا توجد تقييمات أداء ضمن نطاقك' : 'No KPI scorecards under your umbrella'}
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
                              {k.scope === 'department' ? (isAr ? k.departmentNameAr : k.departmentNameEn) : (isAr ? k.employeeNameAr : k.employeeNameEn)}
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
                          <div className={`h-full rounded-full ${tier.barCls}`} style={{ width: `${Math.min(100, Math.max(0, k.overallScore))}%` }} />
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-600">{isAr ? tier.labelAr : tier.labelEn}</span>
                          {canManageKpis && (
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => setKpiModal({ ...k, items: Array.isArray(k.items) ? k.items : [] })} className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer">
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button type="button" onClick={() => deleteKpi(k.id)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer">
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

          {/* 5. SALARY DEDUCTIONS & AWARDS TAB */}
          {subTab === 'adjustments' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'إجمالي المكافآت الفعالة' : 'Active Awards'}</div>
                  <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">{fmtMoney(adjTotals.awards)} EGP</div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                  <div className="text-[11px] font-bold text-rose-700">{isAr ? 'إجمالي الخصومات الفعالة' : 'Active Deductions'}</div>
                  <div className="text-xl font-black font-mono text-rose-900 mt-0.5">{fmtMoney(adjTotals.deductions)} EGP</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'بنود مرفوضة (فيتو)' : 'Rejected Entries'}</div>
                  <div className="text-xl font-black font-mono text-slate-800 mt-0.5">{adjTotals.rejectedCount}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      filtersOpen || adjKindFilter !== 'all' || adjStatusFilter !== 'all' || adjSearch
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تصفية' : 'Filters'}</span>
                    {(adjKindFilter !== 'all' ? 1 : 0) + (adjStatusFilter !== 'all' ? 1 : 0) + (adjSearch ? 1 : 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-brand-500 text-white text-[10px] font-mono">
                        {(adjKindFilter !== 'all' ? 1 : 0) + (adjStatusFilter !== 'all' ? 1 : 0) + (adjSearch ? 1 : 0)}
                      </span>
                    )}
                  </button>
                </div>
                {filtersOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <input
                      type="text"
                      value={adjSearch}
                      onChange={(e) => setAdjSearch(e.target.value)}
                      placeholder={isAr ? 'بحث بالاسم أو السبب...' : 'Search name or reason...'}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <select
                      value={adjKindFilter}
                      onChange={(e) => setAdjKindFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل الأنواع' : 'All Kinds'}</option>
                      <option value="award">{isAr ? 'مكافآت' : 'Awards'}</option>
                      <option value="deduction">{isAr ? 'خصومات' : 'Deductions'}</option>
                    </select>
                    <select
                      value={adjStatusFilter}
                      onChange={(e) => setAdjStatusFilter(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                      <option value="active">{isAr ? 'فعالة' : 'Active'}</option>
                      <option value="rejected">{isAr ? 'مرفوضة' : 'Rejected'}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => { setAdjSearch(''); setAdjKindFilter('all'); setAdjStatusFilter('all'); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      {isAr ? 'مسح التصفية' : 'Clear'}
                    </button>
                  </div>
                )}
              </div>

              {(() => {
                const aq = adjSearch.trim().toLowerCase();
                const visibleAdj = monthAdjustments.filter((a) => {
                  if (adjKindFilter !== 'all' && a.kind !== adjKindFilter) return false;
                  if (adjStatusFilter !== 'all' && a.status !== adjStatusFilter) return false;
                  if (aq) {
                    const hay = `${a.employeeNameAr || ''} ${a.employeeNameEn || ''} ${a.employeeCode || ''} ${a.reason || ''}`.toLowerCase();
                    if (!hay.includes(aq)) return false;
                  }
                  return true;
                });
                return visibleAdj.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد خصومات أو مكافآت لهذا الشهر' : 'No salary deductions or awards for this month'}
                    actionLabel={canManageAdjustments ? (isAr ? 'إضافة خصم / مكافأة' : 'Add Entry') : ''}
                    onAction={canManageAdjustments ? openAdjModal : null}
                  />
                ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'النوع' : 'Kind'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'القيمة' : 'Value'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'السبب / ملاحظات' : 'Reason / Notes'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'سُجل بواسطة' : 'Recorded By'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                        <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleAdj.map((a) => (
                        <tr key={a.id} className={a.status === 'rejected' ? 'opacity-60 bg-slate-50/40' : 'hover:bg-slate-50/70'}>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{isAr ? a.employeeNameAr : a.employeeNameEn}</div>
                            <CopyableCode code={a.employeeCode || a.employeeId} />
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              a.kind === 'award'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                              {a.kind === 'award' ? (isAr ? 'مكافأة' : 'Award') : (isAr ? 'خصم' : 'Deduction')}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold">
                            {(() => {
                              const emp = employees.find((e) => e.id === a.employeeId);
                              const amt = computeSalaryAdjustmentValue(a, getEmployeeDailyRate(emp));
                              return (
                                <div className="leading-tight">
                                  <div>{a.value} {a.valueMode === 'days' ? (isAr ? 'يوم' : 'd') : 'EGP'}</div>
                                  {a.valueMode === 'days' && (
                                    <div className="text-[10px] font-bold text-slate-500 mt-0.5">
                                      ≈ {fmtMoney(amt)} EGP
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 space-y-1 max-w-[200px] whitespace-normal break-words">
                            <div>{a.reason || '—'}</div>
                            {Array.isArray(a.attachments) && a.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {a.attachments.map((att) => (
                                  <a
                                    key={att.id || att.name}
                                    href={att.dataUrl}
                                    download={att.name}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold hover:bg-slate-200"
                                  >
                                    <Paperclip className="w-2.5 h-2.5" />
                                    <span className="max-w-[90px] truncate">{att.name}</span>
                                  </a>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            <div className="font-bold text-slate-800">{a.createdByName || a.createdBy || '—'}</div>
                            {a.createdAt && (
                              <div className="font-mono text-[10px] text-slate-400" dir="ltr">
                                {String(a.createdAt).slice(0, 10)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              a.status === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}>
                              {a.status}
                            </span>
                            {a.status === 'rejected' && a.rejectionNote && (
                              <div className="text-[10px] text-rose-600 mt-0.5">{a.rejectionNote}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-end">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  openAuditTrail({
                                    collectionName: 'hr_salary_adjustments',
                                    docId: a.id,
                                    title: `${isAr ? a.employeeNameAr : a.employeeNameEn} — ${a.monthKey}`,
                                  })
                                }
                                title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                              {a.status === 'active' && (canManageAdjustments || a.createdBy === currentUser?.id) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAdjEditModal({
                                      id: a.id,
                                      employeeId: a.employeeId,
                                      employeeName: isAr ? a.employeeNameAr : a.employeeNameEn,
                                      kind: a.kind,
                                      valueMode: a.valueMode,
                                      value: String(a.value),
                                      reason: a.reason || '',
                                      attachments: Array.isArray(a.attachments) ? a.attachments : [],
                                      monthKey: a.monthKey || monthKey,
                                    })
                                  }
                                  title={isAr ? 'تعديل' : 'Edit'}
                                  className="p-1.5 rounded-lg text-brand-600 hover:bg-brand-50 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canRejectAdj(a) && (
                                <button
                                  type="button"
                                  onClick={() => setAdjRejectModal({ adj: a, note: '' })}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-bold cursor-pointer"
                                  title={isAr ? 'رفض البند (سلطة المدير الأعلى)' : 'Reject entry (higher manager veto)'}
                                >
                                  <Ban className="w-3 h-3" />
                                  <span>{isAr ? 'رفض' : 'Reject'}</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                );
              })()}
            </>
          )}
        </div>
      </div>

      {/* SINGLE ATTENDANCE MODAL — NO PREFILLS, 6 TOGGLE BUTTONS, UNIFIED MINUTES */}
      {attModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setAttModal(null)}
          title={isAr ? 'تسجيل استثناء حضور / إضافي' : 'Log Attendance / Overtime'}
          maxWidthClass="sm:max-w-xl"
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">{isAr ? 'الموظف' : 'Employee'}</label>
                <SearchableSelect
                  options={umbrellaEmpOptions}
                  value={attModal.employeeId}
                  isAr={isAr}
                  placeholder={isAr ? 'اختر الموظف...' : 'Select employee...'}
                  onChange={(val) =>
                    setAttModal((p) => ({
                      ...p,
                      employeeId: val,
                      type: p.type === 'approved_leave' ? '' : p.type,
                    }))
                  }
                />
              </div>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'التاريخ' : 'Date'}</span>
                <input
                  type="date"
                  dir="ltr"
                  max={todayIso}
                  value={attModal.date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    const nextMeta = isDateRestOrHoliday(nextDate, hrConfig.workPolicies);
                    setAttModal((p) => ({
                      ...p,
                      date: nextDate,
                      type:
                        p.type === 'extra_day' && !nextMeta.isExtraDayAllowed
                          ? ''
                          : p.type === 'approved_leave'
                          ? ''
                          : p.type,
                    }));
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white"
                />
              </label>
            </div>

            {/* 6 Standardized Toggle Buttons */}
            <div className="space-y-1.5">
              <label className="font-bold text-slate-700">{isAr ? 'النوع / الحدث' : 'Type / Event'}</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {HR_ATTENDANCE_TYPES.map((t) => {
                  const isActive = attModal.type === t.value;
                  const disabledLeave = t.value === 'approved_leave' && !attModalHasApprovedLeave;
                  const disabledExtra = t.value === 'extra_day' && !attModalDateMeta.isExtraDayAllowed;
                  const conflictCheck = checkAttendanceConflict(t.value, attModalExistingSameDayTypes);
                  const isDisabled = disabledLeave || disabledExtra || conflictCheck.conflict;
                  const tip = conflictCheck.conflict
                    ? (isAr ? conflictCheck.reasonAr : conflictCheck.reasonEn)
                    : disabledLeave
                    ? (isAr ? 'متاح فقط عند وجود إجازة معتمدة للموظف بهذا اليوم' : 'Requires an approved leave for this employee on that date')
                    : disabledExtra
                    ? (isAr ? 'متاح فقط في أيام الراحة الأسبوعية أو العطلات الرسمية' : 'Only available on weekly off days or official holidays')
                    : '';
                  return (
                    <HrEventToggleButton
                      key={t.value}
                      type={t.value}
                      workPolicies={hrConfig.workPolicies}
                      isAr={isAr}
                      active={isActive}
                      disabled={isDisabled}
                      title={tip}
                      size="md"
                      className="w-full justify-start"
                      onClick={() =>
                        setAttModal((p) => ({
                          ...p,
                          type: t.value,
                          lateMinutes: t.value === 'late' ? p.lateMinutes : '',
                          overtimeMinutes: t.value === 'overtime' ? p.overtimeMinutes : '',
                        }))
                      }
                    />
                  );
                })}
              </div>
            </div>

            {/* Conditional Minutes Field ONLY for Late Arrival / Overtime */}
            {attModal.type === 'late' && (
              <label className="block space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'دقائق التأخير' : 'Late Arrival (minutes)'}</span>
                <HrNumberInput
                  min="1"
                  placeholder={isAr ? 'أدخل عدد الدقائق...' : 'Enter minutes...'}
                  value={attModal.lateMinutes}
                  onChange={(e) => setAttModal((p) => ({ ...p, lateMinutes: e.target.value }))}
                  className="w-full px-3 py-2 border border-amber-300 rounded-xl font-mono bg-amber-50/40"
                />
              </label>
            )}
            {attModal.type === 'overtime' && (
              <label className="block space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'دقائق العمل الإضافي' : 'Overtime (minutes)'}</span>
                <HrNumberInput
                  min="1"
                  placeholder={isAr ? 'أدخل عدد الدقائق...' : 'Enter minutes...'}
                  value={attModal.overtimeMinutes}
                  onChange={(e) => setAttModal((p) => ({ ...p, overtimeMinutes: e.target.value }))}
                  className="w-full px-3 py-2 border border-indigo-300 rounded-xl font-mono bg-indigo-50/40"
                />
              </label>
            )}

            {/* Live Impact Preview */}
            {attPreview && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2 text-[11px]">
                {attModal.type === 'late' && (
                  <>
                    <span>
                      {isAr ? 'القاعدة:' : 'Rule:'}{' '}
                      <strong className="font-mono">
                        {attPreview.lateRule?.everyMinutes}m = {attPreview.lateRule?.dayRate}d ({attPreview.category})
                      </strong>
                    </span>
                    <span>
                      {isAr ? 'خصم يعادل:' : 'Equivalent:'}{' '}
                      <strong className="font-mono text-rose-700">
                        {Number(attPreview.lateDayEquivalent.toFixed(2))}d · {fmtMoney(attPreview.lateDayEquivalent * (attPreview.dailyRate || 0))} EGP
                      </strong>
                    </span>
                  </>
                )}
                {attModal.type === 'overtime' && (
                  <>
                    <span>
                      {isAr ? 'القاعدة:' : 'Rule:'}{' '}
                      <strong className="font-mono">
                        {attPreview.otRule?.everyMinutes}m = {attPreview.otRule?.dayRate}d ({attPreview.category})
                      </strong>
                    </span>
                    <span>
                      {isAr ? 'إضافي يعادل:' : 'Equivalent:'}{' '}
                      <strong className="font-mono text-indigo-700">
                        {Number(attPreview.overtimeDayEquivalent.toFixed(2))}d · {fmtMoney(attPreview.overtimeDayEquivalent * (attPreview.dailyRate || 0))} EGP
                      </strong>
                    </span>
                  </>
                )}
                {attModal.type === 'absent' && <span className="text-rose-700 font-bold">{isAr ? `خصم يوم عمل كامل (1.0 يوم · ${fmtMoney(attPreview.dailyRate || 0)} ج.م)` : `Deducts 1.0 day · ${fmtMoney(attPreview.dailyRate || 0)} EGP`}</span>}
                {attModal.type === 'half_day' && <span className="text-orange-700 font-bold">{isAr ? `خصم نصف يوم (0.5 يوم · ${fmtMoney((attPreview.dailyRate || 0) * 0.5)} ج.م)` : `Deducts 0.5 day · ${fmtMoney((attPreview.dailyRate || 0) * 0.5)} EGP`}</span>}
                {attModal.type === 'approved_leave' && <span className="text-sky-700 font-bold">{isAr ? 'إجازة معتمدة — بدون خصم حضور' : 'Approved leave — 0 attendance deduction'}</span>}
                {attModal.type === 'extra_day' && <span className="text-violet-700 font-bold">{isAr ? `أجر يوم إضافي: 1.0 يوم · ${fmtMoney(attPreview.dailyRate || 0)} ج.م` : `Extra day pay: 1.0 day · ${fmtMoney(attPreview.dailyRate || 0)} EGP`}</span>}
                {attPreview.shift && (
                  <span className="text-slate-500 font-mono" dir="ltr">
                    {attPreview.shift.start}–{attPreview.shift.end}
                    {attPreview.shift.isCustom ? ' *' : ''}
                  </span>
                )}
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
              <button type="button" disabled={saving || !attModal.employeeId || !attModal.date || !attModal.type} onClick={saveAttendance} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50">
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* BATCH ATTENDANCE MODAL — NO PREFILLS, 6 TOGGLE BUTTONS, MINUTES UNIT */}
      {batchModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setBatchModal(null)}
          title={isAr ? 'تسجيل حضور جماعي (يوم واحد — غير مسموح بالمستقبل)' : 'Batch Attendance Modal (Single Date ≤ Today)'}
          maxWidthClass="sm:max-w-5xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-end gap-2">
                <label className="space-y-1 font-bold text-slate-700">
                  <span>{isAr ? 'التاريخ' : 'Date'}</span>
                  <input type="date" dir="ltr" max={todayIso} value={batchModal.date} onChange={(e) => handleBatchDateChange(e.target.value)} className="block px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                </label>
                {(batchModal.bulkType === 'late' || batchModal.bulkType === 'overtime') && (
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{batchModal.bulkType === 'late' ? (isAr ? 'دقائق التأخير' : 'Late (min)') : (isAr ? 'دقائق الإضافي' : 'OT (min)')}</span>
                    <HrNumberInput min="1" placeholder={isAr ? 'دقائق...' : 'min...'} value={batchModal.bulkMinutes} onChange={(e) => setBatchModal((p) => ({ ...p, bulkMinutes: e.target.value }))} className="block w-28 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                  </label>
                )}
                <input type="text" placeholder={isAr ? 'ملاحظة جماعية' : 'Bulk note'} value={batchModal.bulkNotes} onChange={(e) => setBatchModal((p) => ({ ...p, bulkNotes: e.target.value }))} className="flex-1 min-w-[140px] px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white" />
                <button type="button" disabled={!batchModal.bulkType} onClick={applyBulkToSelected} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer disabled:opacity-40">
                  {isAr ? 'تطبيق على المحدد' : 'Apply Selected'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {HR_ATTENDANCE_TYPES.filter((t) => t.value !== 'approved_leave').map((t) => {
                  const active = batchModal.bulkType === t.value;
                  const disabledExtra = t.value === 'extra_day' && !batchDateMeta.isExtraDayAllowed;
                  return (
                    <HrEventToggleButton
                      key={t.value}
                      type={t.value}
                      workPolicies={hrConfig.workPolicies}
                      isAr={isAr}
                      active={active}
                      disabled={disabledExtra || !batchModal.date}
                      size="sm"
                      onClick={() => setBatchModal((p) => ({ ...p, bulkType: t.value, bulkMinutes: '' }))}
                    />
                  );
                })}
              </div>
            </div>

            {!batchModal.date ? (
              <div className="py-8 text-center text-slate-400 font-bold border border-dashed border-slate-200 rounded-xl">
                {isAr ? 'اختر التاريخ أولاً لعرض الموظفين التابعين لك.' : 'Select a date first to load your subordinate employees.'}
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-2">
                        <input
                          type="checkbox"
                          checked={batchModal.rows.filter((r) => !r.onApprovedLeave).length > 0 && batchModal.rows.filter((r) => !r.onApprovedLeave).every((r) => r.selected)}
                          onChange={(e) => {
                            const ck = e.target.checked;
                            setBatchModal((p) => ({ ...p, rows: p.rows.map((r) => (r.onApprovedLeave ? r : { ...r, selected: ck })) }));
                          }}
                        />
                      </th>
                      <th className="py-2 px-2 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2 px-2 text-start">{isAr ? 'النوع' : 'Type'}</th>
                      <th className="py-2 px-2 text-start">{isAr ? 'القيمة (دقيقة)' : 'Minutes'}</th>
                      <th className="py-2 px-2 text-start">{isAr ? 'ملاحظة' : 'Note'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchModal.rows.map((r, idx) => (
                      <tr key={r.employeeId} className={r.onApprovedLeave ? 'bg-sky-50/70' : ''}>
                        <td className="py-1.5 px-2 text-center">
                          {r.onApprovedLeave ? (
                            <Lock className="w-3.5 h-3.5 text-sky-600 mx-auto" />
                          ) : (
                            <input
                              type="checkbox"
                              checked={r.selected}
                              onChange={(e) =>
                                setBatchModal((p) => ({
                                  ...p,
                                  rows: p.rows.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x)),
                                }))
                              }
                            />
                          )}
                        </td>
                        <td className="py-1.5 px-2 font-bold">
                          {isAr ? r.employeeNameAr : r.employeeNameEn}
                          <span className="text-slate-400 font-mono ms-1">{r.employeeCode}</span>
                        </td>
                        <td className="py-1.5 px-2">
                          {r.onApprovedLeave ? (
                            <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">
                              {isAr ? 'إجازة معتمدة (للقراءة فقط)' : 'Approved Leave (locked)'}
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {HR_ATTENDANCE_TYPES.filter((t) => t.value !== 'approved_leave').map((t) => {
                                const isActive = r.type === t.value;
                                const disExtra = t.value === 'extra_day' && !batchDateMeta.isExtraDayAllowed;
                                return (
                                  <HrEventToggleButton
                                    key={t.value}
                                    type={t.value}
                                    workPolicies={hrConfig.workPolicies}
                                    isAr={isAr}
                                    active={isActive}
                                    disabled={disExtra}
                                    size="xs"
                                    onClick={() =>
                                      setBatchModal((p) => ({
                                        ...p,
                                        rows: p.rows.map((x, i) =>
                                          i === idx
                                            ? {
                                                ...x,
                                                type: t.value,
                                                selected: true,
                                                lateMinutes: t.value === 'late' ? x.lateMinutes : '',
                                                overtimeMinutes: t.value === 'overtime' ? x.overtimeMinutes : '',
                                              }
                                            : x
                                        ),
                                      }))
                                    }
                                  />
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2">
                          {!r.onApprovedLeave && (r.type === 'late' || r.type === 'overtime') ? (
                            <HrNumberInput
                              min="1"
                              placeholder="min"
                              value={r.type === 'late' ? r.lateMinutes : r.overtimeMinutes}
                              onChange={(e) =>
                                setBatchModal((p) => ({
                                  ...p,
                                  rows: p.rows.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          selected: true,
                                          ...(r.type === 'late' ? { lateMinutes: e.target.value } : { overtimeMinutes: e.target.value }),
                                        }
                                      : x
                                  ),
                                }))
                              }
                              className="w-20 px-1.5 py-1 border border-slate-300 rounded font-mono"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            disabled={r.onApprovedLeave}
                            value={r.notes}
                            onChange={(e) =>
                              setBatchModal((p) => ({
                                ...p,
                                rows: p.rows.map((x, i) => (i === idx ? { ...x, notes: e.target.value, selected: true } : x)),
                              }))
                            }
                            className="w-full px-1.5 py-1 border border-slate-200 rounded disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setBatchModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={saving || !batchModal.date} onClick={saveBatchAttendance} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50">
                {isAr ? 'حفظ الدفعة' : 'Save Batch'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* LEAVE REQUEST MODAL */}
      {leaveModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setLeaveModal(null)}
          title={isAr ? 'طلب إجازة جديد' : 'New Leave Request'}
          maxWidthClass="sm:max-w-lg"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">{isAr ? 'الموظف' : 'Employee'}</label>
              <SearchableSelect
                options={leaveSubmitOptions}
                value={leaveModal.employeeId}
                isAr={isAr}
                onChange={(val) => setLeaveModal((p) => ({ ...p, employeeId: val }))}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'نوع الإجازة' : 'Leave Type'}</span>
                <select value={leaveModal.leaveType} onChange={(e) => setLeaveModal((p) => ({ ...p, leaveType: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                  {HR_LEAVE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{isAr ? t.labelAr : t.labelEn}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'من' : 'Start'}</span>
                <input type="date" dir="ltr" value={leaveModal.startDate} onChange={(e) => setLeaveModal((p) => ({ ...p, startDate: e.target.value, endDate: p.endDate < e.target.value ? e.target.value : p.endDate }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'إلى' : 'End'}</span>
                <input type="date" dir="ltr" value={leaveModal.endDate} onChange={(e) => setLeaveModal((p) => ({ ...p, endDate: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2 text-[11px]">
              <span>{isAr ? 'أيام العمل الفعلية:' : 'Working days:'} <strong className="font-mono text-brand-700">{leaveDaysPreview}</strong></span>
              {modalEmpBalance && modalEmpBalance[leaveModal.leaveType] && ['annual', 'casual', 'sick'].includes(leaveModal.leaveType) && (
                <span>
                  {isAr ? 'الرصيد المتبقي:' : 'Remaining:'}{' '}
                  <strong className={`font-mono ${leaveDaysPreview > modalEmpBalance[leaveModal.leaveType].remainingDays ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {modalEmpBalance[leaveModal.leaveType].remainingDays}d
                  </strong>
                </span>
              )}
            </div>
            {['annual', 'casual', 'sick'].includes(leaveModal.leaveType) &&
              modalEmpBalance?.[leaveModal.leaveType] &&
              leaveDaysPreview > modalEmpBalance[leaveModal.leaveType].remainingDays && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] font-bold text-rose-700">
                  {isAr
                    ? `لا يمكن إرسال الطلب: عدد الأيام المطلوبة (${leaveDaysPreview}) يتجاوز الرصيد المتاح (${modalEmpBalance[leaveModal.leaveType].remainingDays}).`
                    : `Cannot submit: requested (${leaveDaysPreview}d) exceeds available balance (${modalEmpBalance[leaveModal.leaveType].remainingDays}d).`}
                </div>
              )}
            {(isGeneralAdmin || (canManageLeaves && leaveModal.employeeId !== myEmployee?.id && leaveModal.employeeId !== currentUser?.id)) && (
              <label className="flex items-center gap-2 font-bold text-slate-700">
                <input type="checkbox" checked={leaveModal.autoApprove} onChange={(e) => setLeaveModal((p) => ({ ...p, autoApprove: e.target.checked }))} />
                <span>{isAr ? 'اعتماد فوري بواسطة الموارد البشرية' : 'Auto-approve immediately'}</span>
              </label>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700">{isAr ? 'مرفقات (اختياري — حتى 750 كيلوبايت)' : 'Attachments (optional — max 750 KB)'}</span>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer">
                  <Paperclip className="w-3 h-3" />
                  <span>{isAr ? 'إرفاق ملف' : 'Attach File'}</span>
                  <input type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={handleLeaveModalFilePick} />
                </label>
              </div>
              {Array.isArray(leaveModal.attachments) && leaveModal.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {leaveModal.attachments.map((att) => (
                    <span key={att.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold">
                      <Paperclip className="w-3 h-3 text-slate-400" />
                      <span className="max-w-[140px] truncate">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setLeaveModal((p) => ({
                            ...p,
                            attachments: (p.attachments || []).filter((x) => x.id !== att.id),
                          }))
                        }
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <textarea rows={2} placeholder={isAr ? 'السبب / ملاحظات...' : 'Reason / notes...'} value={leaveModal.reason} onChange={(e) => setLeaveModal((p) => ({ ...p, reason: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setLeaveModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button
                type="button"
                disabled={
                  saving ||
                  (['annual', 'casual', 'sick'].includes(leaveModal.leaveType) &&
                    modalEmpBalance?.[leaveModal.leaveType] &&
                    leaveDaysPreview > modalEmpBalance[leaveModal.leaveType].remainingDays)
                }
                onClick={submitLeave}
                className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50"
              >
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
          title={leaveDecisionModal.decision === 'approved' ? (isAr ? 'اعتماد طلب الإجازة' : 'Approve Leave Request') : (isAr ? 'رفض طلب الإجازة (فيتو)' : 'Reject Leave Request (Veto)')}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
              <div className="font-bold text-slate-900">{isAr ? leaveDecisionModal.req.employeeNameAr : leaveDecisionModal.req.employeeNameEn}</div>
              <div className="font-mono text-[11px] text-slate-600">{leaveDecisionModal.req.startDate} {dirArrow} {leaveDecisionModal.req.endDate} ({leaveDecisionModal.req.daysCount}d)</div>
            </div>
            {(() => {
              const req = leaveDecisionModal.req;
              const emp = employees.find((e) => e.id === req.employeeId);
              const reqYear = Number(String(req.startDate || year).slice(0, 4)) || year;
              const bal = computeEmployeeLeaveBalances(req.employeeId, leaveRequests, hrConfig.workPolicies, reqYear, emp);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  {[
                    { key: 'annual', labelAr: 'سنوية', labelEn: 'Annual', tone: 'text-sky-700 bg-sky-50 border-sky-200' },
                    { key: 'casual', labelAr: 'عارضة', labelEn: 'Casual', tone: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
                    { key: 'sick', labelAr: 'مرضية', labelEn: 'Sick', tone: 'text-amber-800 bg-amber-50 border-amber-200' },
                    { key: 'unpaid', labelAr: 'بدون أجر', labelEn: 'Unpaid', tone: 'text-rose-700 bg-rose-50 border-rose-200' },
                  ].map((item) => {
                    const isCurrent = req.leaveType === item.key;
                    const b = bal[item.key] || { remainingDays: 0, entitlement: 0, approvedDays: 0 };
                    return (
                      <div key={item.key} className={`rounded-xl border p-2 ${item.tone} ${isCurrent ? 'ring-2 ring-slate-900/20' : ''}`}>
                        <div className="text-[10px] font-bold">{isAr ? item.labelAr : item.labelEn}</div>
                        <div className="font-mono text-xs font-black mt-0.5">
                          {item.key === 'unpaid' ? `${b.approvedDays}d` : `${b.remainingDays}/${b.entitlement}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            <label className="block space-y-1 font-bold text-slate-700">
              <span>{isAr ? 'ملاحظة القرار (اختياري)' : 'Decision Note (optional)'}</span>
              <textarea rows={3} value={leaveDecisionModal.decisionNote} onChange={(e) => setLeaveDecisionModal((p) => ({ ...p, decisionNote: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-normal" />
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setLeaveDecisionModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="button" disabled={saving} onClick={confirmLeaveDecision} className={`px-4 py-2 rounded-xl text-white font-bold cursor-pointer disabled:opacity-60 ${leaveDecisionModal.decision === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`}>
                {leaveDecisionModal.decision === 'approved' ? (isAr ? 'اعتماد' : 'Approve') : (isAr ? 'تأكيد الرفض' : 'Confirm Reject')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* KPI MODAL */}
      {kpiModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setKpiModal(null)}
          title={isAr ? 'تقييم مؤشرات الأداء (KPI)' : 'KPI Scorecard'}
          maxWidthClass="sm:max-w-2xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'النطاق' : 'Scope'}</span>
                <select value={kpiModal.scope} onChange={(e) => setKpiModal((p) => ({ ...p, scope: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="employee">{isAr ? 'موظف' : 'Employee'}</option>
                  <option value="department">{isAr ? 'قسم' : 'Department'}</option>
                </select>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الفترة' : 'Period'}</span>
                <input type="text" dir="ltr" value={kpiModal.periodKey} onChange={(e) => setKpiModal((p) => ({ ...p, periodKey: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الحالة' : 'Status'}</span>
                <select value={kpiModal.status} onChange={(e) => setKpiModal((p) => ({ ...p, status: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="draft">{isAr ? 'مسودة' : 'Draft'}</option>
                  <option value="published">{isAr ? 'منشور' : 'Published'}</option>
                  <option value="acknowledged">{isAr ? 'تم الاطلاع' : 'Acknowledged'}</option>
                </select>
              </label>
            </div>
            {kpiModal.scope === 'employee' ? (
              <SearchableSelect options={umbrellaEmpOptions} value={kpiModal.employeeId} isAr={isAr} onChange={(val) => setKpiModal((p) => ({ ...p, employeeId: val }))} />
            ) : (
              <SearchableSelect options={deptOptions} value={kpiModal.departmentId} isAr={isAr} onChange={(val) => setKpiModal((p) => ({ ...p, departmentId: val }))} />
            )}
            <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/50">
              <div className="flex items-center justify-between">
                <span className="font-black text-slate-800">{isAr ? 'بنود التقييم' : 'KPI Items'}</span>
                <button type="button" onClick={() => setKpiModal((p) => ({ ...p, items: [...(p.items || []), { id: `item_${Date.now().toString(36)}`, titleAr: '', titleEn: '', target: '', actual: '', weight: '', unit: '%', direction: 'higher_better' }] }))} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer">
                  <Plus className="w-3 h-3" /> {isAr ? 'إضافة بند' : 'Add Item'}
                </button>
              </div>
              {(kpiModal.items || []).map((it, idx) => (
                <div key={it.id || idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <input type="text" placeholder={isAr ? 'المؤشر' : 'Metric'} value={isAr ? it.titleAr : it.titleEn} onChange={(e) => { const v = e.target.value; setKpiModal((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, titleAr: v, titleEn: v } : x)) })); }} className="col-span-4 px-2 py-1.5 border border-slate-300 rounded-lg bg-white" />
                  <HrNumberInput placeholder="Target" value={it.target} onChange={(e) => setKpiModal((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, target: e.target.value } : x)) }))} className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                  <HrNumberInput placeholder="Actual" value={it.actual} onChange={(e) => setKpiModal((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, actual: e.target.value } : x)) }))} className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                  <HrNumberInput placeholder="Wt" value={it.weight} onChange={(e) => setKpiModal((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, weight: e.target.value } : x)) }))} className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white" />
                  <select value={it.direction} onChange={(e) => setKpiModal((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, direction: e.target.value } : x)) }))} className="col-span-1 px-1 py-1.5 border border-slate-300 rounded-lg bg-white text-[10px]">
                    <option value="higher_better">↑</option>
                    <option value="lower_better">↓</option>
                  </select>
                  <button type="button" onClick={() => setKpiModal((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))} className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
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
              <button type="button" onClick={() => setKpiModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="button" disabled={saving} onClick={saveKpi} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60">{isAr ? 'حفظ' : 'Save'}</button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* BATCH DEDUCTIONS & AWARDS MODAL */}
      {adjModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setAdjModal(null)}
          title={isAr ? 'إضافة خصومات / مكافآت (متعدد الموظفين)' : 'Add Salary Deductions / Awards (Multi-Select)'}
          maxWidthClass="sm:max-w-xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-bold text-slate-700">{isAr ? 'الموظفون (متعدد)' : 'Employees (multi-select)'}</label>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAdjModal((p) => ({ ...p, employeeIds: umbrellaEmployees.map((e) => e.id) }))} className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer">
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button type="button" onClick={() => setAdjModal((p) => ({ ...p, employeeIds: [] }))} className="text-[10px] font-bold text-slate-500 hover:underline cursor-pointer">
                    {isAr ? 'مسح' : 'Clear'}
                  </button>
                </div>
              </div>
              <SearchableSelect
                options={umbrellaEmpOptions.filter((o) => !adjModal.employeeIds.includes(o.value))}
                value=""
                isAr={isAr}
                allowWrap
                placeholder={isAr ? 'ابحث وأضف موظفاً...' : 'Search & add employee...'}
                onChange={(val) => {
                  if (!val) return;
                  setAdjModal((p) => ({
                    ...p,
                    employeeIds: p.employeeIds.includes(val) ? p.employeeIds : [...p.employeeIds, val],
                  }));
                }}
              />
              {adjModal.employeeIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {adjModal.employeeIds.map((id) => {
                    const e = employees.find((x) => x.id === id);
                    return (
                      <span key={id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold">
                        <span>{isAr ? e?.nameAr || e?.nameEn || id : e?.nameEn || e?.nameAr || id}</span>
                        <button type="button" onClick={() => setAdjModal((p) => ({ ...p, employeeIds: p.employeeIds.filter((x) => x !== id) }))} className="cursor-pointer">
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700">{isAr ? 'النوع' : 'Kind'}</label>
                <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                  {[
                    { value: 'deduction', labelAr: 'خصم', labelEn: 'Deduction', activeCls: 'bg-rose-600 text-white shadow-xs' },
                    { value: 'award', labelAr: 'مكافأة', labelEn: 'Award', activeCls: 'bg-emerald-600 text-white shadow-xs' },
                  ].map((opt) => {
                    const active = adjModal.kind === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setAdjModal((p) => ({ ...p, kind: opt.value }))}
                        className={`inline-flex items-center justify-center px-3 py-2 rounded-full text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                          active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? opt.labelAr : opt.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700">{isAr ? 'الوحدة' : 'Mode'}</label>
                <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                  {[
                    { value: 'days', labelAr: 'أيام', labelEn: 'Days', activeCls: 'bg-indigo-600 text-white shadow-xs' },
                    { value: 'fixed_egp', labelAr: 'مبلغ (EGP)', labelEn: 'Fixed EGP', activeCls: 'bg-sky-600 text-white shadow-xs' },
                  ].map((opt) => {
                    const active = adjModal.valueMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setAdjModal((p) => ({ ...p, valueMode: opt.value }))}
                        className={`inline-flex items-center justify-center px-3 py-2 rounded-full text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                          active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? opt.labelAr : opt.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 font-bold text-slate-700">
                <span>
                  {adjModal.valueMode === 'days'
                    ? (isAr ? 'عدد الأيام' : 'Number of Days')
                    : (isAr ? 'المبلغ (ج.م)' : 'Amount (EGP)')}
                </span>
                <div className="relative">
                  <HrNumberInput
                    min={adjModal.valueMode === 'days' ? '0.25' : '1'}
                    step={adjModal.valueMode === 'days' ? '0.25' : '1'}
                    placeholder={adjModal.valueMode === 'days' ? '0.5, 1, 1.5...' : '250'}
                    value={adjModal.value}
                    onChange={(e) => setAdjModal((p) => ({ ...p, value: e.target.value }))}
                    className={`w-full ps-3 pe-14 py-2 border rounded-xl font-mono font-bold ${
                      adjModal.valueMode === 'days'
                        ? 'border-indigo-300 bg-indigo-50/30 text-indigo-950'
                        : 'border-sky-300 bg-sky-50/30 text-sky-950'
                    }`}
                  />
                  <span
                    className={`pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[10px] font-black px-1.5 py-0.5 rounded ${
                      adjModal.valueMode === 'days'
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    {adjModal.valueMode === 'days' ? (isAr ? 'يوم' : 'days') : 'EGP'}
                  </span>
                </div>
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'شهر الراتب' : 'Payroll Month'}</span>
                <input type="month" dir="ltr" value={adjModal.monthKey} onChange={(e) => setAdjModal((p) => ({ ...p, monthKey: e.target.value }))} className="w-full px-2.5 py-2 border border-slate-300 rounded-xl font-mono" />
              </label>
            </div>

            {/* Live Final Amount in EGP */}
            {Number(adjModal.value) > 0 && adjModal.employeeIds.length > 0 && (() => {
              const rows = adjModal.employeeIds.map((id) => {
                const emp = employees.find((e) => e.id === id);
                const amount = computeSalaryAdjustmentValue(
                  { valueMode: adjModal.valueMode, value: Number(adjModal.value) },
                  getEmployeeDailyRate(emp)
                );
                return {
                  id,
                  name: isAr ? emp?.nameAr || emp?.nameEn || id : emp?.nameEn || emp?.nameAr || id,
                  amount,
                };
              });
              const total = rows.reduce((s, r) => s + r.amount, 0);
              const isAward = adjModal.kind === 'award';
              return (
                <div className={`rounded-xl border p-2.5 space-y-1.5 ${isAward ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-rose-50/70 border-rose-200 text-rose-900'}`}>
                  <div className="flex items-center justify-between text-[11px] font-black">
                    <span>{isAward ? (isAr ? 'إجمالي المكافأة النهائي:' : 'Final Award Total:') : (isAr ? 'إجمالي الخصم النهائي:' : 'Final Deduction Total:')}</span>
                    <span className="font-mono text-sm">{fmtMoney(total)} EGP</span>
                  </div>
                  {rows.length <= 5 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-current/10">
                      {rows.map((r) => (
                        <span key={r.id} className="text-[10px] font-mono bg-white/75 border border-current/15 px-1.5 py-0.5 rounded-md">
                          {r.name}: <strong>{fmtMoney(r.amount)} EGP</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <label className="block space-y-1 font-bold text-slate-700">
              <span>{isAr ? 'السبب (إلزامي) *' : 'Reason (mandatory) *'}</span>
              <input
                type="text"
                required
                placeholder={isAr ? 'مثال: تأخير متكرر / تميز بالإنتاج' : 'Mandatory reason...'}
                value={adjModal.reason}
                onChange={(e) => setAdjModal((p) => ({ ...p, reason: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-normal"
              />
            </label>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700">{isAr ? 'مرفقات (اختياري — حتى 750 كيلوبايت)' : 'Attachments (optional — max 750 KB)'}</span>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer">
                  <Paperclip className="w-3 h-3" />
                  <span>{isAr ? 'إرفاق ملف' : 'Attach File'}</span>
                  <input type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => handleAdjFilePick(e, 'create')} />
                </label>
              </div>
              {Array.isArray(adjModal.attachments) && adjModal.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {adjModal.attachments.map((att) => (
                    <span key={att.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold">
                      <Paperclip className="w-3 h-3 text-slate-400" />
                      <span className="max-w-[140px] truncate">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAdjModal((p) => ({
                            ...p,
                            attachments: (p.attachments || []).filter((x) => x.id !== att.id),
                          }))
                        }
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setAdjModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="button" disabled={saving || !String(adjModal.reason || '').trim()} onClick={saveBatchAdjustments} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50">{isAr ? 'حفظ' : 'Save'}</button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* REJECT ADJUSTMENT MODAL */}
      {adjRejectModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setAdjRejectModal(null)}
          title={isAr ? 'رفض الخصم / المكافأة (سلطة المدير الأعلى)' : 'Reject Adjustment (Higher Manager Veto)'}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 font-bold">
              {isAr ? adjRejectModal.adj.employeeNameAr : adjRejectModal.adj.employeeNameEn} — {adjRejectModal.adj.value} {adjRejectModal.adj.valueMode === 'days' ? (isAr ? 'يوم' : 'd') : 'EGP'} ({adjRejectModal.adj.kind})
            </div>
            <textarea rows={3} placeholder={isAr ? 'سبب الرفض...' : 'Rejection reason...'} value={adjRejectModal.note} onChange={(e) => setAdjRejectModal((p) => ({ ...p, note: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setAdjRejectModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="button" disabled={saving} onClick={confirmRejectAdj} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold cursor-pointer disabled:opacity-60">{isAr ? 'تأكيد الرفض' : 'Confirm Reject'}</button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* EDIT SALARY ADJUSTMENT MODAL */}
      {adjEditModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setAdjEditModal(null)}
          title={isAr ? 'تعديل خصم / مكافأة' : 'Edit Deduction / Award'}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 font-bold text-slate-900">
              {adjEditModal.employeeName} — {adjEditModal.monthKey}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                {[
                  { value: 'deduction', labelAr: 'خصم', labelEn: 'Deduction', activeCls: 'bg-rose-600 text-white shadow-xs' },
                  { value: 'award', labelAr: 'مكافأة', labelEn: 'Award', activeCls: 'bg-emerald-600 text-white shadow-xs' },
                ].map((opt) => {
                  const active = adjEditModal.kind === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAdjEditModal((p) => ({ ...p, kind: opt.value }))}
                      className={`inline-flex items-center justify-center px-3 py-2 rounded-full text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                        active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? opt.labelAr : opt.labelEn}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                {[
                  { value: 'days', labelAr: 'أيام', labelEn: 'Days', activeCls: 'bg-indigo-600 text-white shadow-xs' },
                  { value: 'fixed_egp', labelAr: 'مبلغ (EGP)', labelEn: 'Fixed EGP', activeCls: 'bg-sky-600 text-white shadow-xs' },
                ].map((opt) => {
                  const active = adjEditModal.valueMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAdjEditModal((p) => ({ ...p, valueMode: opt.value }))}
                      className={`inline-flex items-center justify-center px-3 py-2 rounded-full text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                        active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? opt.labelAr : opt.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="block space-y-1 font-bold text-slate-700">
              <span>
                {adjEditModal.valueMode === 'days'
                  ? (isAr ? 'عدد الأيام' : 'Number of Days')
                  : (isAr ? 'المبلغ (ج.م)' : 'Amount (EGP)')}
              </span>
              <div className="relative">
                <HrNumberInput
                  min={adjEditModal.valueMode === 'days' ? '0.25' : '1'}
                  step={adjEditModal.valueMode === 'days' ? '0.25' : '1'}
                  value={adjEditModal.value}
                  onChange={(e) => setAdjEditModal((p) => ({ ...p, value: e.target.value }))}
                  className={`w-full ps-3 pe-14 py-2 border rounded-xl font-mono font-bold ${
                    adjEditModal.valueMode === 'days'
                      ? 'border-indigo-300 bg-indigo-50/30 text-indigo-950'
                      : 'border-sky-300 bg-sky-50/30 text-sky-950'
                  }`}
                />
                <span
                  className={`pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[10px] font-black px-1.5 py-0.5 rounded ${
                    adjEditModal.valueMode === 'days'
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'bg-sky-100 text-sky-700'
                  }`}
                >
                  {adjEditModal.valueMode === 'days' ? (isAr ? 'يوم' : 'days') : 'EGP'}
                </span>
              </div>
            </label>
            {Number(adjEditModal.value) > 0 && (() => {
              const emp = employees.find((e) => e.id === adjEditModal.employeeId);
              const amt = computeSalaryAdjustmentValue(
                { valueMode: adjEditModal.valueMode, value: Number(adjEditModal.value) },
                getEmployeeDailyRate(emp)
              );
              const isAward = adjEditModal.kind === 'award';
              return (
                <div className={`rounded-xl border px-3 py-2 flex items-center justify-between text-[11px] font-black ${isAward ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-rose-50/70 border-rose-200 text-rose-900'}`}>
                  <span>{isAward ? (isAr ? 'المبلغ النهائي (مكافأة):' : 'Final Award Amount:') : (isAr ? 'المبلغ النهائي (خصم):' : 'Final Deduction Amount:')}</span>
                  <span className="font-mono text-sm">{fmtMoney(amt)} EGP</span>
                </div>
              );
            })()}
            <textarea
              rows={2}
              required
              placeholder={isAr ? 'السبب (إلزامي) *' : 'Reason (mandatory) *'}
              value={adjEditModal.reason}
              onChange={(e) => setAdjEditModal((p) => ({ ...p, reason: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700">{isAr ? 'مرفقات' : 'Attachments'}</span>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer">
                  <Paperclip className="w-3 h-3" />
                  <span>{isAr ? 'إرفاق ملف' : 'Attach File'}</span>
                  <input type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => handleAdjFilePick(e, 'edit')} />
                </label>
              </div>
              {Array.isArray(adjEditModal.attachments) && adjEditModal.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {adjEditModal.attachments.map((att) => (
                    <span key={att.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold">
                      <Paperclip className="w-3 h-3 text-slate-400" />
                      <span className="max-w-[140px] truncate">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAdjEditModal((p) => ({
                            ...p,
                            attachments: (p.attachments || []).filter((x) => x.id !== att.id),
                          }))
                        }
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setAdjEditModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="button" disabled={saving || !String(adjEditModal.reason || '').trim()} onClick={saveEditAdjustment} className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-50">
                {isAr ? 'حفظ التعديل' : 'Save Changes'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* WELL-STYLED AUDIT TRAIL MODAL */}
      {auditModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setAuditModal(null)}
          title={isAr ? `سجل التدقيق — ${auditModal.title}` : `Audit Trail — ${auditModal.title}`}
          maxWidthClass="sm:max-w-xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              <span className="font-mono truncate">{auditModal.docId}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 font-bold text-slate-600 shrink-0">
                <Lock className="w-3 h-3 text-slate-400" />
                {isAr ? 'سجل غير قابل للتعديل' : 'Immutable Log'}
              </span>
            </div>

            {auditModal.loading ? (
              <div className="py-10 flex justify-center">
                <PeacockLoader size="sm" />
              </div>
            ) : auditModal.entries.length === 0 ? (
              <HairlineEmptyState
                isAr={isAr}
                title={isAr ? 'لا توجد حركات تدقيق مسجلة لهذا السجل' : 'No audit trail entries found for this record'}
              />
            ) : (
              <div className="relative ps-5 space-y-3 max-h-[55vh] overflow-y-auto pe-1">
                <div className="absolute start-2 top-2 bottom-2 w-0.5 bg-slate-200" />
                {auditModal.entries.map((ev) => {
                  const ts = String(ev.timestamp || ev.createdAt || '').replace('T', ' ').slice(0, 19);
                  const isDel = String(ev.action || '').includes('delete') || String(ev.action || '').includes('reject');
                  const isCreate = String(ev.action || '').includes('create');
                  const dotCls = isDel ? 'bg-rose-500' : isCreate ? 'bg-emerald-500' : 'bg-brand-500';
                  const badgeCls = isDel
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : isCreate
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-brand-50 text-brand-700 border-brand-200';
                  const before = ev.before && typeof ev.before === 'object' ? ev.before : null;
                  const after = ev.after && typeof ev.after === 'object' ? ev.after : null;
                  const diffKeys = after ? Object.keys(after) : before ? Object.keys(before) : [];
                  return (
                    <div key={ev.id} className="relative">
                      <span className={`absolute -start-[17px] top-3 w-3 h-3 rounded-full border-2 border-white shadow-xs ${dotCls}`} />
                      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5 shadow-2xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeCls}`}>
                            {ev.action}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400" dir="ltr">{ts}</span>
                        </div>
                        {ev.summary && <div className="font-bold text-slate-800">{ev.summary}</div>}
                        <div className="text-[10px] text-slate-500">
                          {isAr ? 'بواسطة:' : 'By:'}{' '}
                          <span className="font-bold text-slate-700">{ev.effectiveUserName || ev.actorName || ev.actorEmail || ev.effectiveUserId || ev.actorId || 'System'}</span>
                        </div>
                        {diffKeys.length > 0 && (
                          <div className="pt-1.5 border-t border-slate-100 flex flex-wrap gap-1.5">
                            {diffKeys.map((k) => {
                              const bVal = before?.[k];
                              const aVal = after?.[k];
                              if (before && after && String(bVal) === String(aVal)) return null;
                              return (
                                <span key={k} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[10px]">
                                  <span className="font-bold text-slate-600">{k}:</span>
                                  {before && bVal !== undefined && (
                                    <>
                                      <span className="text-rose-600 line-through">{String(bVal)}</span>
                                      <span className="text-slate-400">{dirArrow}</span>
                                    </>
                                  )}
                                  {after && aVal !== undefined && (
                                    <span className="text-emerald-700 font-bold">{String(aVal)}</span>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setAuditModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* CALENDAR EVENT DETAILS POPOVER MODAL (WITH ATTACHMENTS) */}
      {calEventModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setCalEventModal(null)}
          title={`${calEventModal.employeeName} — ${calEventModal.date}`}
          maxWidthClass="sm:max-w-md"
        >
          {(() => {
            const ev = calEventModal.ev;
            const leave = calEventModal.leave;
            const emp = employees.find((e) => e.id === calendarEmpId);
            const m = computeAttendanceEntryMetrics(ev, hrConfig.workPolicies, resolveEmployeeCategory(emp));
            const atts = leave ? (Array.isArray(leave.attachments) ? leave.attachments : []) : [];
            const signed = leave?.signedApproval?.dataUrl ? leave.signedApproval : null;
            return (
              <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
                <div className="flex items-center justify-between gap-2">
                  <HrEventBadge type={ev.type} workPolicies={hrConfig.workPolicies} isAr={isAr} />
                  <span className="font-mono text-[11px] text-slate-500">{calEventModal.date}</span>
                </div>

                {ev.type === 'late' && (
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5 flex flex-wrap justify-between gap-2 font-mono">
                    <span>{isAr ? 'دقائق التأخير:' : 'Late Minutes:'} <strong>{m.lateMinutesNet}m</strong></span>
                    <span>
                      {Number(m.lateDayEquivalent.toFixed(2))}d · <strong>{fmtMoney(m.lateDayEquivalent * getEmployeeDailyRate(emp))} EGP</strong>
                    </span>
                  </div>
                )}
                {ev.type === 'overtime' && (
                  <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-2.5 flex flex-wrap justify-between gap-2 font-mono">
                    <span>{isAr ? 'دقائق الإضافي:' : 'OT Minutes:'} <strong>{m.overtimeMinutes}m</strong></span>
                    <span>
                      {Number(m.overtimeDayEquivalent.toFixed(2))}d · <strong>{fmtMoney(m.overtimeDayEquivalent * getEmployeeDailyRate(emp))} EGP</strong>
                    </span>
                  </div>
                )}

                {leave && (
                  <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5 space-y-1">
                    <div className="font-bold text-sky-900">
                      {isAr ? HR_LEAVE_TYPES_MAP[leave.leaveType]?.labelAr : HR_LEAVE_TYPES_MAP[leave.leaveType]?.labelEn}
                      {' — '}{leave.daysCount}d
                    </div>
                    <div className="font-mono text-[11px] text-sky-700">
                      {leave.startDate} {dirArrow} {leave.endDate}
                    </div>
                    {leave.reason && <div className="text-slate-700 pt-1">{leave.reason}</div>}
                  </div>
                )}

                {ev.notes && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-slate-700">
                    <div className="text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'ملاحظات:' : 'Notes:'}</div>
                    <div>{ev.notes}</div>
                  </div>
                )}

                {(atts.length > 0 || signed) && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-100">
                    <div className="text-[10px] font-bold text-slate-500">{isAr ? 'المرفقات:' : 'Attachments:'}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {signed && (
                        <a
                          href={signed.dataUrl}
                          download={signed.name || 'signed_approval'}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-bold hover:bg-sky-100"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>{signed.name || (isAr ? 'موافقة موقّعة' : 'Signed Approval')}</span>
                        </a>
                      )}
                      {atts.map((att) => (
                        <a
                          key={att.id || att.name}
                          href={att.dataUrl}
                          download={att.name}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold hover:bg-slate-200"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          <span className="max-w-[160px] truncate">{att.name}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  {canManageAttendance && !leave && (
                    <button
                      type="button"
                      onClick={() => {
                        setCalEventModal(null);
                        setAttModal({
                          id: ev.id,
                          employeeId: ev.employeeId,
                          date: ev.date,
                          type: ev.type,
                          lateMinutes: ev.lateMinutes || '',
                          overtimeMinutes: ev.overtimeMinutes ?? (ev.overtimeHours ? Math.round(ev.overtimeHours * 60) : ''),
                          notes: ev.notes || '',
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer"
                    >
                      {isAr ? 'تعديل' : 'Edit'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCalEventModal(null)}
                    className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer"
                  >
                    {isAr ? 'إغلاق' : 'Close'}
                  </button>
                </div>
              </div>
            );
          })()}
        </ResponsiveModal>
      )}

      {encashModal && (
        <ResponsiveModal
          isOpen={Boolean(encashModal)}
          onClose={() => setEncashModal(null)}
          isAr={isAr}
          maxWidthClass="sm:max-w-lg"
          title={isAr ? 'طلب تعويض رصيد إجازات سنوية' : 'Request Annual Leave Encashment'}
          subtitle={`${isAr ? encashModal.emp.nameAr || encashModal.emp.nameEn : encashModal.emp.nameEn || encashModal.emp.nameAr} · ${encashModal.sourceLabel}`}
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            {!isGeneralAdmin && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[11px]">
                {isAr
                  ? 'يتطلب هذا الطلب موافقة الإدارة العامة قبل ترحيله كمكافأة في مسير الرواتب.'
                  : 'This request requires General Admin approval before posting to Payroll Awards.'}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500">{isAr ? 'الراتب الأساسي فقط' : 'Base Salary Only'}</div>
                <div className="font-mono font-black text-slate-900">{fmtMoney(encashModal.baseSalary)} EGP</div>
              </div>
              <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-200">
                <div className="text-[10px] font-bold text-purple-700">{isAr ? 'المتاح للتعويض' : 'Available to Encash'}</div>
                <div className="font-mono font-black text-purple-900">{encashModal.maxDays} d</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'عدد الأيام' : 'Days to Encash'}</label>
                <HrNumberInput
                  min="0.5"
                  max={encashModal.maxDays}
                  step="0.5"
                  value={encashModal.days}
                  onChange={(e) => setEncashModal((p) => ({ ...p, days: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'شهر الصرف (الرواتب)' : 'Payment Month'}</label>
                <input
                  type="month"
                  value={encashModal.paymentMonthKey}
                  onChange={(e) => setEncashModal((p) => ({ ...p, paymentMonthKey: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-xl font-mono bg-white"
                />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <span className="text-[11px] font-bold text-emerald-800">
                {fmtMoney(encashModal.baseSalary)} ÷ 30 × {Number(encashModal.days || 0)}
              </span>
              <span className="font-mono font-black text-base text-emerald-900">
                {fmtMoney(computeLeaveEncashmentAmount(encashModal.baseSalary, Number(encashModal.days || 0)))} EGP
              </span>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'ملاحظات (اختياري)' : 'Notes (optional)'}</label>
              <input
                type="text"
                value={encashModal.note}
                onChange={(e) => setEncashModal((p) => ({ ...p, note: e.target.value }))}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setEncashModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={submitEncashRequest}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {saving && <PeacockLoader size="xxs" inline />}
                <span>{isGeneralAdmin ? (isAr ? 'اعتماد فوري وإضافة للمكافآت' : 'Approve & Post Award') : (isAr ? 'إرسال للموافقة' : 'Submit for Approval')}</span>
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {encashDecisionModal && (
        <ResponsiveModal
          isOpen={Boolean(encashDecisionModal)}
          onClose={() => setEncashDecisionModal(null)}
          isAr={isAr}
          maxWidthClass="sm:max-w-md"
          title={encashDecisionModal.decision === 'approved' ? (isAr ? 'اعتماد تعويض الإجازات' : 'Approve Encashment') : (isAr ? 'رفض تعويض الإجازات' : 'Reject Encashment')}
          subtitle={`${isAr ? encashDecisionModal.enc.employeeNameAr : encashDecisionModal.enc.employeeNameEn} · ${encashDecisionModal.enc.days}d · ${fmtMoney(encashDecisionModal.enc.amountEgp)} EGP`}
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'ملاحظة القرار' : 'Decision Note'}</label>
              <input
                type="text"
                value={encashDecisionModal.decisionNote}
                onChange={(e) => setEncashDecisionModal((p) => ({ ...p, decisionNote: e.target.value }))}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setEncashDecisionModal(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={submitEncashDecision}
                className={`px-4 py-2 rounded-xl text-white font-bold cursor-pointer disabled:opacity-50 ${encashDecisionModal.decision === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`}
              >
                {encashDecisionModal.decision === 'approved' ? (isAr ? 'تأكيد الاعتماد' : 'Confirm Approve') : (isAr ? 'تأكيد الرفض' : 'Confirm Reject')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {profileEmp && (
        <EmployeeProfileModal
          isOpen={Boolean(profileEmp)}
          onClose={() => setProfileEmp(null)}
          employee={profileEmp}
          currentUser={currentUser}
          permissions={permissions}
          employeesList={employees}
          departmentsMap={Object.fromEntries(departments.map((d) => [d.id, d]))}
        />
      )}
    </div>
  );
}

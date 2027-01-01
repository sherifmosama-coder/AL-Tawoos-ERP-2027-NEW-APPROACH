import React, { useState, useEffect, useMemo } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  ShieldCheck,
  Save,
  Trash2,
  RotateCcw,
  SlidersHorizontal,
  UserPlus,
  X,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Factory,
  Plus,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import HrNumberInput from '../hr/HrNumberInput';
import { getTodayIsoDate } from '../../utils/hrHelpers';
import { normalizeCommissionsConfig, DEFAULT_COMMISSIONS_CONFIG } from '../../utils/hrCommissionsHelpers';
import {
  buildMonthDaysThroughToday,
  normalizeQualityDayOverrides,
  hasQualityDayOverrides,
  computeQualityDayBreakdown,
} from '../../utils/hrQualityCommissionsHelpers';
import { syncTabHashParams } from '../../utils/urlRouting';
import {
  parseWorkOrdersHash,
  setOrDeleteParam,
} from '../../utils/productionDeepLinkHelpers';

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ENGLISH_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function getWeekdayLabel(isoDate, isAr) {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const idx = dt.getUTCDay();
  return isAr ? ARABIC_WEEKDAYS[idx] : ENGLISH_WEEKDAYS[idx];
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export default function WorkOrdersQualityLogSubTab({
  workOrders = [],
  stagedPallets = [],
  productionProcesses = [],
  employees = [],
  currentUser = {},
  canEdit = false,
  isAr = true,
}) {
  const { toast, showConfirm } = useNotification();
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const initialDeep = useMemo(() => parseWorkOrdersHash(), []);
  const [monthKey, setMonthKey] = useState(() => initialDeep.month || todayIso.slice(0, 7));

  const [departments, setDepartments] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [config, setConfig] = useState(() => normalizeCommissionsConfig(DEFAULT_COMMISSIONS_CONFIG));
  const [dailyLogsDoc, setDailyLogsDoc] = useState({});

  // Unsaved inline edits per date: { [YYYY-MM-DD]: { count, notes, overrides, dirty } }
  const [draftsByDate, setDraftsByDate] = useState({});
  const [savingDates, setSavingDates] = useState(() => new Set());
  const [savingAll, setSavingAll] = useState(false);
  const [overrideDrawerDate, setOverrideDrawerDate] = useState(initialDeep.overrideDate || '');
  const [addEmpPickByDate, setAddEmpPickByDate] = useState({});
  const [dayFilter, setDayFilter] = useState(initialDeep.dayFilter || 'all'); // 'all' | 'production'

  // Bidirectional URL hash sync (quality_log month, dayFilter, overrideDate drawer)
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith('#work_orders')) return;
      const p = parseWorkOrdersHash();
      if (p.subTab !== 'quality_log') return;
      setMonthKey(p.month || todayIso.slice(0, 7));
      setDayFilter(p.dayFilter || 'all');
      setOverrideDrawerDate(p.overrideDate || '');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [todayIso]);

  useEffect(() => {
    syncTabHashParams(['work_orders'], 'production', (params) => {
      if (params.get('subTab') !== 'quality_log') return;
      setOrDeleteParam(params, 'month', monthKey, todayIso.slice(0, 7));
      setOrDeleteParam(params, 'dayFilter', dayFilter, 'all');
      setOrDeleteParam(params, 'overrideDate', overrideDrawerDate);
    });
  }, [monthKey, dayFilter, overrideDrawerDate, todayIso]);

  const qualityYear = /^\d{4}/.test(monthKey) ? monthKey.slice(0, 4) : todayIso.slice(0, 4);

  useEffect(() => {
    const uDept = onSnapshot(
      collection(db, 'departments'),
      (snap) => setDepartments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setDepartments([])
    );
    const uAtt = onSnapshot(
      collection(db, 'hr_attendance_logs'),
      (snap) => setAttendanceLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setAttendanceLogs([])
    );
    const uLeave = onSnapshot(
      collection(db, 'hr_leave_requests'),
      (snap) => setLeaveRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setLeaveRequests([])
    );
    const uCfg = onSnapshot(
      doc(db, 'system_config', 'hr_commissions_config'),
      (snap) => setConfig(normalizeCommissionsConfig(snap.exists() ? snap.data() || {} : {})),
      () => {}
    );
    return () => {
      uDept();
      uAtt();
      uLeave();
      uCfg();
    };
  }, []);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'system_config', `hr_commissions_quality_logs_${qualityYear}`),
      (snap) => setDailyLogsDoc(snap.exists() ? snap.data() || {} : {}),
      () => setDailyLogsDoc({})
    );
    return () => unsub();
  }, [qualityYear]);

  // Reset drafts cleanly when switching month
  const handleMonthChange = (nextMonth) => {
    setMonthKey(nextMonth);
    setDraftsByDate({});
    setOverrideDrawerDate('');
  };

  const savedDaysMap = useMemo(() => {
    return dailyLogsDoc?.days && typeof dailyLogsDoc.days === 'object' ? dailyLogsDoc.days : {};
  }, [dailyLogsDoc]);

  const activeEmployeesSorted = useMemo(() => {
    return (Array.isArray(employees) ? employees : [])
      .filter((e) => e && !e.isRentalPlaceholder && !e.excludeFromPayroll && e.status !== 'inactive' && e.isActive !== false)
      .sort((a, b) => String(a.nameAr || a.nameEn || '').localeCompare(String(b.nameAr || b.nameEn || ''), 'ar'));
  }, [employees]);

  const monthDates = useMemo(
    () => buildMonthDaysThroughToday(monthKey, todayIso),
    [monthKey, todayIso]
  );

  const getEffectiveRowDraft = (date) => {
    if (draftsByDate[date]) return draftsByDate[date];
    const saved = savedDaysMap[date];
    return {
      count: saved && Number(saved.count) > 0 ? String(saved.count) : '',
      notes: saved?.notes || '',
      overrides: normalizeQualityDayOverrides(saved?.overrides),
      dirty: false,
    };
  };

  const patchDateDraft = (date, updater) => {
    setDraftsByDate((prev) => {
      const current = prev[date] || (() => {
        const saved = savedDaysMap[date];
        return {
          count: saved && Number(saved.count) > 0 ? String(saved.count) : '',
          notes: saved?.notes || '',
          overrides: normalizeQualityDayOverrides(saved?.overrides),
          dirty: false,
        };
      })();
      const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      return {
        ...prev,
        [date]: { ...next, dirty: true },
      };
    });
  };

  const rowBreakdowns = useMemo(() => {
    return monthDates.map((date) => {
      const draft = getEffectiveRowDraft(date);
      const countNum = draft.count === '' ? 0 : Math.max(0, Number(draft.count) || 0);
      const breakdown = computeQualityDayBreakdown({
        date,
        count: countNum,
        notes: draft.notes,
        overrides: draft.overrides,
        stagedPallets,
        workOrders,
        productionProcesses,
        employees,
        departments,
        attendanceLogs,
        leaveRequests,
        config,
      });
      const isSaved = Boolean(savedDaysMap[date]);
      return {
        date,
        draft,
        isSaved,
        breakdown,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    monthDates,
    draftsByDate,
    savedDaysMap,
    stagedPallets,
    workOrders,
    productionProcesses,
    employees,
    departments,
    attendanceLogs,
    leaveRequests,
    config,
  ]);

  const dirtyDates = useMemo(
    () => Object.keys(draftsByDate).filter((d) => draftsByDate[d]?.dirty && d.startsWith(monthKey)),
    [draftsByDate, monthKey]
  );

  const monthTotals = useMemo(() => {
    let totalUnits = 0;
    let totalPool = 0;
    let loggedDays = 0;
    let productionDays = 0;
    rowBreakdowns.forEach(({ breakdown }) => {
      if (breakdown.hasActualProduction) productionDays += 1;
      if (breakdown.count > 0) loggedDays += 1;
      totalUnits += breakdown.count;
      totalPool += breakdown.dailyPool;
    });
    return {
      loggedDays,
      productionDays,
      totalUnits: Math.round(totalUnits * 100) / 100,
      totalPool: Math.round(totalPool * 100) / 100,
    };
  }, [rowBreakdowns]);

  const visibleRows = useMemo(() => {
    if (dayFilter === 'production') {
      return rowBreakdowns.filter((r) => r.breakdown.hasActualProduction || r.isSaved || r.draft.dirty);
    }
    return rowBreakdowns;
  }, [rowBreakdowns, dayFilter]);

  const saveSingleDate = async (date, { isDelete = false } = {}) => {
    const draft = getEffectiveRowDraft(date);
    const parsedCount = isDelete ? 0 : draft.count === '' ? 0 : Number(draft.count);
    if (!isDelete && (!Number.isFinite(parsedCount) || parsedCount < 0)) {
      toast.error(isAr ? 'يرجى إدخال عدد صحيح غير سالب.' : 'Enter a valid non-negative count.');
      return false;
    }

    setSavingDates((prev) => new Set(prev).add(date));
    try {
      const fn = httpsCallable(functions, 'hrSaveQualityDailyLog');
      await fn({
        date,
        count: parsedCount,
        notes: isDelete ? '' : String(draft.notes || '').trim(),
        overrides: isDelete ? {} : normalizeQualityDayOverrides(draft.overrides),
        delete: isDelete,
        currentUser,
      });
      setDraftsByDate((prev) => {
        const next = { ...prev };
        delete next[date];
        return next;
      });
      return true;
    } catch (err) {
      toast.error(
        err?.message ||
          (isAr ? `تعذر حفظ يوم ${date}.` : `Failed to save ${date}.`)
      );
      return false;
    } finally {
      setSavingDates((prev) => {
        const next = new Set(prev);
        next.delete(date);
        return next;
      });
    }
  };

  const handleSaveRow = async (date) => {
    const ok = await saveSingleDate(date);
    if (ok) {
      toast.success(isAr ? `تم حفظ سجل يوم ${date}.` : `Saved quality log for ${date}.`);
    }
  };

  const handleClearRow = async (date) => {
    const okConfirm = await showConfirm({
      variant: 'danger',
      title: isAr ? 'مسح سجل الجودة' : 'Clear Quality Log',
      message: isAr
        ? `سيتم مسح عدد العبوات والتعديلات اليدوية ليوم ${date}.`
        : `Clear count and manual overrides for ${date}?`,
      confirmText: isAr ? 'مسح' : 'Clear',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!okConfirm) return;
    const ok = await saveSingleDate(date, { isDelete: true });
    if (ok) {
      toast.success(isAr ? `تم مسح سجل يوم ${date}.` : `Cleared ${date}.`);
    }
  };

  const handleSaveAllDirty = async () => {
    if (dirtyDates.length === 0) return;
    setSavingAll(true);
    let savedCount = 0;
    for (const date of dirtyDates) {
      const ok = await saveSingleDate(date);
      if (ok) savedCount += 1;
    }
    setSavingAll(false);
    if (savedCount > 0) {
      toast.success(
        isAr
          ? `تم حفظ ${savedCount} يوم بنجاح.`
          : `Saved ${savedCount} day(s) successfully.`
      );
    }
  };

  // Override actions for a day row
  const handleToggleRole = (date, worker) => {
    const nextRole = worker.role === 'qc_inspector' ? 'production' : 'qc_inspector';
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      const nextRoles = { ...ov.roleOverrides };
      if (nextRole === worker.autoRole) {
        delete nextRoles[worker.employeeId];
      } else {
        nextRoles[worker.employeeId] = nextRole;
      }
      const nextWeights = { ...ov.qcWeightOverrides };
      if (nextRole === 'production') {
        delete nextWeights[worker.employeeId];
      }
      return {
        ...curr,
        overrides: { ...ov, roleOverrides: nextRoles, qcWeightOverrides: nextWeights },
      };
    });
  };

  const handleExcludeWorker = (date, empId) => {
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      const addedIds = ov.addedIds.filter((id) => id !== empId);
      const excludedIds = Array.from(new Set([...ov.excludedIds, empId]));
      const roleOverrides = { ...ov.roleOverrides };
      const qcWeightOverrides = { ...ov.qcWeightOverrides };
      const egpOverrides = { ...ov.egpOverrides };
      delete roleOverrides[empId];
      delete qcWeightOverrides[empId];
      delete egpOverrides[empId];
      return {
        ...curr,
        overrides: { excludedIds, addedIds, roleOverrides, qcWeightOverrides, egpOverrides },
      };
    });
  };

  const handleRestoreExcluded = (date, empId) => {
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      return {
        ...curr,
        overrides: {
          ...ov,
          excludedIds: ov.excludedIds.filter((id) => id !== empId),
        },
      };
    });
  };

  const handleAddSpecificWorker = (date, empId) => {
    if (!empId) return;
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      return {
        ...curr,
        overrides: {
          ...ov,
          excludedIds: ov.excludedIds.filter((id) => id !== empId),
          addedIds: Array.from(new Set([...ov.addedIds, empId])),
        },
      };
    });
  };

  const handleAddWorker = (date) => {
    const pickedId = addEmpPickByDate[date];
    if (!pickedId) return;
    handleAddSpecificWorker(date, pickedId);
    setAddEmpPickByDate((prev) => ({ ...prev, [date]: '' }));
  };

  const handleWeightOverride = (date, empId, val) => {
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      const nextWeights = { ...ov.qcWeightOverrides };
      if (val === '' || val === null || val === undefined) {
        delete nextWeights[empId];
      } else {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 0) nextWeights[empId] = n;
      }
      return {
        ...curr,
        overrides: { ...ov, qcWeightOverrides: nextWeights },
      };
    });
  };

  const handleEgpOverride = (date, empId, val) => {
    patchDateDraft(date, (curr) => {
      const ov = normalizeQualityDayOverrides(curr.overrides);
      const nextEgp = { ...ov.egpOverrides };
      if (val === '' || val === null || val === undefined) {
        delete nextEgp[empId];
      } else {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 0) nextEgp[empId] = n;
      }
      return {
        ...curr,
        overrides: { ...ov, egpOverrides: nextEgp },
      };
    });
  };

  const handleResetDayOverrides = (date) => {
    patchDateDraft(date, (curr) => ({
      ...curr,
      overrides: normalizeQualityDayOverrides(null),
    }));
  };

  return (
    <div className="space-y-4">
      {/* Header Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-teal-700" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? 'سجل جودة الإنتاج اليومي (عمولة الجودة)' : 'Daily Quality Count Log'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? 'أدخل عدد عبوات الجودة لكل يوم من بداية الشهر حتى اليوم مع مراجعة وتعديل الطاقم والأنصبة مباشرة.'
                  : 'Enter daily quality units from day 1 through today with live crew shares and full override controls.'}
              </p>
            </div>
          </div>
          <input
            type="month"
            value={monthKey}
            onChange={(e) => handleMonthChange(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setDayFilter('all')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                dayFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isAr ? `كل الأيام (${rowBreakdowns.length})` : `All (${rowBreakdowns.length})`}
            </button>
            <button
              type="button"
              onClick={() => setDayFilter('production')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer transition ${
                dayFilter === 'production' ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Factory className="w-3 h-3" />
              <span>{isAr ? `أيام الإنتاج (${monthTotals.productionDays})` : `Prod Days (${monthTotals.productionDays})`}</span>
            </button>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-mono">
            <span className="font-sans font-bold text-slate-500 me-1">{isAr ? 'المسجّل:' : 'Logged:'}</span>
            <strong className="text-slate-900">{monthTotals.loggedDays}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-mono">
            <span className="font-sans font-bold text-slate-500 me-1">{isAr ? 'العبوات:' : 'Units:'}</span>
            <strong className="text-slate-900">{fmtNum(monthTotals.totalUnits)}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 font-mono">
            <span className="font-sans font-bold text-teal-800 me-1">{isAr ? 'الوعاء:' : 'Pool:'}</span>
            <strong className="text-teal-950">{fmtMoney(monthTotals.totalPool)}</strong>
          </div>
          {canEdit && dirtyDates.length > 0 && (
            <button
              type="button"
              disabled={savingAll}
              onClick={handleSaveAllDirty}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {savingAll
                  ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                  : isAr ? `حفظ الكل (${dirtyDates.length})` : `Save All (${dirtyDates.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold px-1">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-900">
          <Factory className="w-3 h-3 text-emerald-700" />
          <span>{isAr ? 'إنتاج فعلي' : 'Actual production'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 border border-teal-400 text-teal-950">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
          <span>{isAr ? 'مسئول جودة (70%)' : 'QC Inspector (70%)'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-slate-700">
          <span>{isAr ? 'إنتاج حاضر (30%)' : 'Present prod (30%)'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50/70 border border-dashed border-amber-300 text-amber-900">
          <Plus className="w-3 h-3" />
          <span>{isAr ? 'نصف يوم (مستبعد تلقائياً)' : 'Half-day (ignored)'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-500 opacity-70">
          <span>{isAr ? 'غائب / إجازة' : 'Absent / Leave'}</span>
        </span>
      </div>

      {/* Inline Month Table */}
      {monthDates.length === 0 ? (
        <div className="p-8 text-center rounded-2xl border border-dashed border-slate-300 text-xs font-bold text-slate-500">
          {isAr ? 'لا توجد أيام سابقة أو حالية في هذا الشهر بعد.' : 'No elapsed days in this month yet.'}
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-2xl bg-white">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-2.5 text-start whitespace-nowrap">{isAr ? 'التاريخ / اليوم' : 'Date / Day'}</th>
                <th className="py-2.5 px-2 text-center w-[110px]">{isAr ? 'عدد العبوات' : 'Unit Count'}</th>
                <th className="py-2.5 px-2 text-start w-[170px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2.5 px-2.5 text-start">{isAr ? 'العمال المكتشفون والأنصبة' : 'Detected Crew & Shares'}</th>
                <th className="py-2.5 px-2 text-center whitespace-nowrap w-[110px]">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map(({ date, draft, isSaved, breakdown }) => {
                const isToday = date === todayIso;
                const isDrawerOpen = overrideDrawerDate === date;
                const isSavingRow = savingDates.has(date);
                const weekday = getWeekdayLabel(date, isAr);
                const currentWorkerIds = new Set(breakdown.workers.map((w) => w.employeeId));
                const addableEmployees = activeEmployeesSorted.filter((e) => !currentWorkerIds.has(e.id));
                const hasOv = hasQualityDayOverrides(draft.overrides);
                const hasProd = breakdown.hasActualProduction;
                const isMissingCount = hasProd && breakdown.count === 0;

                return (
                  <React.Fragment key={date}>
                    <tr
                      className={`align-top transition ${
                        draft.dirty
                          ? 'bg-amber-50/40'
                          : isToday
                          ? 'bg-teal-50/30'
                          : hasProd
                          ? 'bg-white hover:bg-emerald-50/20'
                          : 'bg-slate-50/50 opacity-65 hover:opacity-100'
                      } ${hasProd ? 'border-s-4 border-s-emerald-500' : 'border-s-4 border-s-transparent'}`}
                    >
                      {/* Date + Weekday + Production Detection */}
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={`font-mono font-bold ${hasProd ? 'text-slate-900' : 'text-slate-500'}`}>
                            {date}
                          </span>
                          {isToday && (
                            <span className="text-[9.5px] font-black px-1.5 py-0.5 rounded bg-teal-700 text-white">
                              {isAr ? 'اليوم' : 'Today'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <span>{weekday}</span>
                          {breakdown.dailyPool > 0 && (
                            <span className="font-mono text-[10px] text-teal-800">
                              · {fmtMoney(breakdown.dailyPool)} EGP
                            </span>
                          )}
                        </div>
                        {hasProd ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-bold">
                            <span className="inline-flex items-center gap-1 text-emerald-800">
                              <Factory className="w-3 h-3 shrink-0" />
                              <span>
                                {isAr
                                  ? `إنتاج فعلي · ${fmtNum(breakdown.dayProducedQty)} كرتونة`
                                  : `Prod · ${fmtNum(breakdown.dayProducedQty)} ctn`}
                              </span>
                            </span>
                            {isMissingCount && (
                              <span className="text-amber-700 font-black">
                                {isAr ? '· غير مسجّل' : '· Missing'}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="mt-0.5 text-[10px] font-medium text-slate-400">
                            {isAr ? 'بدون إنتاج مسجل' : 'No production'}
                          </div>
                        )}
                      </td>

                      {/* Inline Unit Count */}
                      <td className="py-2 px-2">
                        <HrNumberInput
                          disabled={!canEdit}
                          min="0"
                          step="1"
                          placeholder="—"
                          value={draft.count}
                          onValueChange={(val) => patchDateDraft(date, { count: val })}
                          className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-center focus:outline-none focus:border-teal-600 disabled:opacity-60"
                        />
                        {breakdown.dayProducedQty > 0 && (
                          <div className="text-[10px] font-mono text-slate-400 text-center mt-0.5">
                            {fmtNum(breakdown.dayProducedQty)} {isAr ? 'كرتونة' : 'ctn'}
                          </div>
                        )}
                      </td>

                      {/* Inline Notes */}
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draft.notes}
                          onChange={(e) => patchDateDraft(date, { notes: e.target.value })}
                          placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                          className="w-full px-2 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] focus:outline-none focus:border-teal-600 disabled:opacity-60"
                        />
                      </td>

                      {/* Employee Chips with Auto-Calculated Shares, Half-Day, Absent & Inline +/- */}
                      <td className="py-2 px-2.5 space-y-1.5">
                        {/* 1. Included workers (Present + manually added) */}
                        {breakdown.workers.length === 0 ? (
                          <div className="text-[11px] text-slate-400 font-medium py-0.5">
                            {isAr ? 'لا يوجد عمال مشمولون في هذا اليوم' : 'No included workers for this day'}
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {breakdown.workers.map((w) => {
                              const isQc = w.role === 'qc_inspector';
                              const isAddedHalfDay = w.attendanceStatus === 'half_day' && w.isAdded;
                              const overriddenChip = w.isManualShare || w.isRoleOverridden || w.isWeightOverridden || w.isAdded;
                              return (
                                <span
                                  key={w.employeeId}
                                  className={`inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-full border text-[11px] transition ${
                                    isQc
                                      ? 'bg-teal-50 border-teal-400 text-teal-950 font-bold'
                                      : 'bg-slate-50 border-slate-200 text-slate-800 font-medium'
                                  } ${overriddenChip ? 'ring-1 ring-amber-400' : ''}`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => setOverrideDrawerDate(isDrawerOpen ? '' : date)}
                                    title={
                                      isAr
                                        ? `${w.nameAr} — انقر لتعديل الدور أو النسبة`
                                        : `${w.nameEn} — click to override role/share`
                                    }
                                    className="inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {isQc && <ShieldCheck className="w-3 h-3 text-teal-700 shrink-0" />}
                                    <span>{isAr ? w.nameAr : w.nameEn}</span>
                                    {isAddedHalfDay && (
                                      <span className="text-[9.5px] font-bold text-amber-700">
                                        ({isAr ? 'نصف يوم' : 'half-day'})
                                      </span>
                                    )}
                                    {isQc && breakdown.qcCount > 0 && (
                                      <span className="font-mono text-[10px] text-teal-700">
                                        ({fmtNum(w.contributionPct)}%)
                                      </span>
                                    )}
                                    {(breakdown.count > 0 || w.isManualShare) && (
                                      <span
                                        className={`font-mono text-[10px] font-black px-1 rounded ${
                                          isQc ? 'bg-teal-700 text-white' : 'bg-white border border-slate-200 text-slate-800'
                                        }`}
                                      >
                                        {fmtMoney(w.egpShare)}
                                      </span>
                                    )}
                                  </button>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => handleExcludeWorker(date, w.employeeId)}
                                      title={isAr ? 'استبعاد من هذا اليوم' : 'Exclude from this day'}
                                      className="p-0.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-100 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {/* 2. Ignored half-day workers + Excluded present + Dimmed absent/leave */}
                        {(breakdown.halfDayEmployees.length > 0 ||
                          breakdown.autoExcludedEmployees.length > 0 ||
                          breakdown.absentEmployees.length > 0 ||
                          breakdown.leaveEmployees.length > 0) && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {breakdown.halfDayEmployees.map((hw) => (
                              <span
                                key={`hd_${hw.employeeId}`}
                                className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-full border border-dashed border-amber-300 bg-amber-50/50 text-[10.5px] font-semibold text-amber-900/80"
                                title={isAr ? 'حضور نصف يوم — مستبعد تلقائياً (انقر + للإضافة)' : 'Half-day presence — ignored (click + to add)'}
                              >
                                <span>{isAr ? hw.nameAr : hw.nameEn}</span>
                                <span className="text-[9.5px] text-amber-700">
                                  ({isAr ? 'نصف يوم' : 'half-day'})
                                </span>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => handleAddSpecificWorker(date, hw.employeeId)}
                                    title={isAr ? 'إضافة عامل نصف اليوم لهذا اليوم' : 'Include half-day worker'}
                                    className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-200/80 hover:bg-teal-700 hover:text-white text-amber-950 cursor-pointer transition"
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </span>
                            ))}

                            {breakdown.autoExcludedEmployees.map((ex) => (
                              <span
                                key={`ex_${ex.employeeId}`}
                                className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-full border border-dashed border-rose-200 bg-rose-50/50 text-[10.5px] text-rose-700/80 line-through opacity-75"
                              >
                                <span>{isAr ? ex.nameAr : ex.nameEn}</span>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => handleRestoreExcluded(date, ex.employeeId)}
                                    title={isAr ? 'استعادة' : 'Restore'}
                                    className="p-0.5 rounded-full hover:bg-emerald-100 hover:text-emerald-700 no-underline cursor-pointer"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </span>
                            ))}

                            {breakdown.absentEmployees.map((ab) => (
                              <span
                                key={`ab_${ab.employeeId}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-slate-100 text-[10px] text-slate-400 opacity-55"
                                title={isAr ? 'غائب' : 'Absent'}
                              >
                                <span>{isAr ? ab.nameAr : ab.nameEn}</span>
                                <span>({isAr ? 'غائب' : 'absent'})</span>
                              </span>
                            ))}

                            {breakdown.leaveEmployees.map((lv) => (
                              <span
                                key={`lv_${lv.employeeId}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-slate-100 text-[10px] text-slate-400 opacity-55"
                                title={isAr ? 'إجازة معتمدة' : 'Approved leave'}
                              >
                                <span>{isAr ? lv.nameAr : lv.nameEn}</span>
                                <span>({isAr ? 'إجازة' : 'leave'})</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {breakdown.fallbackMode === 'all_to_prod' && breakdown.count > 0 && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-amber-800">
                            <AlertTriangle className="w-3 h-3" />
                            <span>
                              {isAr
                                ? 'لا يوجد مسئول جودة مسجل — 100% موزعة على عمال الإنتاج'
                                : 'No QC Inspector assigned — 100% split among production crew'}
                            </span>
                          </div>
                        )}
                        {breakdown.fallbackMode === 'all_to_qc' && breakdown.count > 0 && (
                          <div className="mt-1 text-[10px] font-bold text-teal-800">
                            {isAr ? '100% لمسئولي الجودة (لا يوجد عمال آخرون)' : '100% to QC Inspectors'}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-2 px-2">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setOverrideDrawerDate(isDrawerOpen ? '' : date)}
                            title={isAr ? 'تعديل الطاقم والأنصبة يدوياً' : 'Override crew & shares'}
                            className={`p-1.5 rounded-lg border transition cursor-pointer ${
                              isDrawerOpen
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : hasOv
                                ? 'bg-amber-50 border-amber-400 text-amber-900'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {isDrawerOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {canEdit && (
                            <button
                              type="button"
                              disabled={!draft.dirty || isSavingRow}
                              onClick={() => handleSaveRow(date)}
                              title={isAr ? 'حفظ اليوم' : 'Save day'}
                              className="p-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-35 text-white transition cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canEdit && isSaved && (
                            <button
                              type="button"
                              disabled={isSavingRow}
                              onClick={() => handleClearRow(date)}
                              title={isAr ? 'مسح اليوم' : 'Clear day'}
                              className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-45 text-rose-600 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Expandable Full Override Panel */}
                    {isDrawerOpen && (
                      <tr>
                        <td colSpan={5} className="bg-slate-50/95 p-3.5 border-b border-slate-200">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs font-black text-slate-900">
                                <SlidersHorizontal className="w-4 h-4 text-teal-700" />
                                <span>
                                  {isAr
                                    ? `تعديل طاقم وأنصبة يوم ${date} (${weekday})`
                                    : `Crew & Share Overrides for ${date} (${weekday})`}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {canEdit && hasOv && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetDayOverrides(date)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>{isAr ? 'إعادة للوضع التلقائي' : 'Reset to Auto'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setOverrideDrawerDate('')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-600 cursor-pointer"
                                >
                                  <ChevronDown className="w-3 h-3 rotate-180" />
                                  <span>{isAr ? 'إغلاق' : 'Close'}</span>
                                </button>
                              </div>
                            </div>

                            {/* Per-worker override rows */}
                            <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                              <table className="w-full text-[11px]">
                                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                                  <tr>
                                    <th className="py-1.5 px-2.5 text-start">{isAr ? 'العامل' : 'Worker'}</th>
                                    <th className="py-1.5 px-2 text-center">{isAr ? 'الدور' : 'Role'}</th>
                                    <th className="py-1.5 px-2 text-center">{isAr ? 'وزن المساهمة (كرتونة)' : 'QC Weight (ctn)'}</th>
                                    <th className="py-1.5 px-2 text-end">{isAr ? 'النسبة' : 'Share %'}</th>
                                    <th className="py-1.5 px-2 text-end">{isAr ? 'الحساب التلقائي' : 'Auto EGP'}</th>
                                    <th className="py-1.5 px-2 text-center w-[125px]">{isAr ? 'قيمة يدوية (ج.م)' : 'Manual EGP'}</th>
                                    <th className="py-1.5 px-2 text-center w-[48px]">{isAr ? 'استبعاد' : 'Excl.'}</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {breakdown.workers.length === 0 ? (
                                    <tr>
                                      <td colSpan={7} className="py-3 text-center text-slate-400">
                                        {isAr ? 'لا يوجد عمال في هذا اليوم.' : 'No workers for this date.'}
                                      </td>
                                    </tr>
                                  ) : (
                                    breakdown.workers.map((w) => {
                                      const isQc = w.role === 'qc_inspector';
                                      const weightVal =
                                        draft.overrides?.qcWeightOverrides?.[w.employeeId] !== undefined
                                          ? String(draft.overrides.qcWeightOverrides[w.employeeId])
                                          : '';
                                      const egpVal =
                                        draft.overrides?.egpOverrides?.[w.employeeId] !== undefined
                                          ? String(draft.overrides.egpOverrides[w.employeeId])
                                          : '';
                                      return (
                                        <tr key={w.employeeId} className={isQc ? 'bg-teal-50/30' : ''}>
                                          <td className="py-1.5 px-2.5">
                                            <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                              {isQc && <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                                              <span>{isAr ? w.nameAr : w.nameEn}</span>
                                              {w.isAdded && (
                                                <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                                  {isAr ? 'مضاف يدوياً' : 'Added'}
                                                </span>
                                              )}
                                            </div>
                                            <div className="text-[10px] font-mono text-slate-400">{w.employeeCode}</div>
                                          </td>
                                          <td className="py-1.5 px-2 text-center">
                                            <button
                                              type="button"
                                              disabled={!canEdit}
                                              onClick={() => handleToggleRole(date, w)}
                                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10.5px] font-bold cursor-pointer disabled:opacity-60 ${
                                                isQc
                                                  ? 'bg-teal-700 border-teal-700 text-white'
                                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                              }`}
                                              title={isAr ? 'انقر للتبديل بين مسئول جودة وإنتاج' : 'Click to toggle QC Inspector / Production'}
                                            >
                                              <ArrowLeftRight className="w-3 h-3" />
                                              <span>{isQc ? (isAr ? 'مسئول جودة' : 'QC') : (isAr ? 'إنتاج' : 'Prod')}</span>
                                            </button>
                                          </td>
                                          <td className="py-1.5 px-2 text-center">
                                            {isQc ? (
                                              <HrNumberInput
                                                disabled={!canEdit}
                                                min="0"
                                                step="1"
                                                placeholder={w.autoAttributedQty > 0 ? String(w.autoAttributedQty) : '—'}
                                                value={weightVal}
                                                onValueChange={(val) => handleWeightOverride(date, w.employeeId, val)}
                                                className="w-24 mx-auto px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-[11px] text-center"
                                              />
                                            ) : (
                                              <span className="text-slate-300">—</span>
                                            )}
                                          </td>
                                          <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-700">
                                            {fmtNum(w.contributionPct)}%
                                          </td>
                                          <td className="py-1.5 px-2 text-end font-mono text-slate-600">
                                            {fmtMoney(w.autoEgpShare)}
                                          </td>
                                          <td className="py-1.5 px-2 text-center">
                                            <HrNumberInput
                                              disabled={!canEdit}
                                              min="0"
                                              step="0.01"
                                              placeholder={fmtMoney(w.autoEgpShare)}
                                              value={egpVal}
                                              onValueChange={(val) => handleEgpOverride(date, w.employeeId, val)}
                                              className={`w-24 mx-auto px-2 py-1 rounded-lg border font-mono text-[11px] text-center ${
                                                w.isManualShare
                                                  ? 'border-amber-400 bg-amber-50 font-bold text-amber-950'
                                                  : 'border-slate-300 bg-white'
                                              }`}
                                            />
                                          </td>
                                          <td className="py-1.5 px-2 text-center">
                                            {canEdit && (
                                              <button
                                                type="button"
                                                onClick={() => handleExcludeWorker(date, w.employeeId)}
                                                title={isAr ? 'استبعاد من هذا اليوم' : 'Exclude from this day'}
                                                className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                              >
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })
                                  )}
                                </tbody>
                              </table>
                            </div>

                            {/* Add Employee + Restore Excluded */}
                            {canEdit && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <select
                                    value={addEmpPickByDate[date] || ''}
                                    onChange={(e) =>
                                      setAddEmpPickByDate((prev) => ({ ...prev, [date]: e.target.value }))
                                    }
                                    className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold min-w-[200px]"
                                  >
                                    <option value="">
                                      {isAr ? '— إضافة موظف يدوياً لهذا اليوم —' : '— Add employee to this day —'}
                                    </option>
                                    {addableEmployees.map((emp) => (
                                      <option key={emp.id} value={emp.id}>
                                        {isAr ? (emp.nameAr || emp.nameEn) : (emp.nameEn || emp.nameAr)} ({emp.employeeCode || emp.id})
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!addEmpPickByDate[date]}
                                    onClick={() => handleAddWorker(date)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" />
                                    <span>{isAr ? 'إضافة' : 'Add'}</span>
                                  </button>
                                </div>

                                {breakdown.autoExcludedEmployees.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-500">
                                      {isAr ? 'المستبعدون:' : 'Excluded:'}
                                    </span>
                                    {breakdown.autoExcludedEmployees.map((ex) => (
                                      <button
                                        key={ex.employeeId}
                                        type="button"
                                        onClick={() => handleRestoreExcluded(date, ex.employeeId)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-[10.5px] font-bold text-rose-800 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 cursor-pointer"
                                        title={isAr ? 'انقر للاستعادة' : 'Click to restore'}
                                      >
                                        <span>{isAr ? ex.nameAr : ex.nameEn}</span>
                                        <RotateCcw className="w-2.5 h-2.5" />
                                      </button>
                                    ))}
                                  </div>
                                )}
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
    </div>
  );
}

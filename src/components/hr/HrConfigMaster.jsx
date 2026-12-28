import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { doc, collection, onSnapshot, getDocs, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Settings,
  Shield,
  Landmark,
  Save,
  Plus,
  Trash2,
  CalendarDays,
  RotateCcw,
  Clock,
  Users,
  ShieldCheck,
  CalendarCheck2,
  Percent,
  History,
  Pencil,
  CalendarRange,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { canAccessAction } from '../../config/appArchitecture';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import SearchableSelect from '../SearchableSelect';
import CopyableCode from '../CopyableCode';
import PeacockLoader from '../PeacockLoader';
import ResponsiveModal from '../ResponsiveModal';
import {
  DEFAULT_HR_CONFIG,
  DEFAULT_SOCIAL_INSURANCE_RATES,
  DEFAULT_SALARY_TAX_CONFIG,
  DEFAULT_OFFICIAL_HOLIDAYS_2027,
  DEFAULT_DAY_PARTITION_RULES,
  HR_WEEKDAYS,
  HR_ATTENDANCE_TYPES,
  HR_EVENT_COLOR_KEYS,
  HR_EVENT_COLOR_THEMES,
  HR_EVENT_ICON_KEYS,
  normalizeHrConfig,
  resolveEventAppearance,
  countMonthlyWorkingDays,
  validateSocialInsuranceLawPeriods,
  normalizeLeaveEntitlementPeriods,
  normalizeOpeningLeaveCarryover,
} from '../../utils/hrDrop2And3Helpers';
import {
  HrEventIcon,
  HrEventBadge,
  HrEventToggleButton,
} from './HrEventAppearance';

const GL_LINK_FIELDS = [
  { key: 'factoryWagesAccountCode', labelAr: 'مصروف أجور المصنع', labelEn: 'Factory Wages Expense', hintAr: 'الحساب المدين لأجور ومرتبات التشغيل والإنتاج' },
  { key: 'salesWagesAccountCode', labelAr: 'مصروف أجور المبيعات', labelEn: 'Sales Salaries Expense', hintAr: 'الحساب المدين لرواتب البيع والتسويق' },
  { key: 'adminWagesAccountCode', labelAr: 'مصروف أجور الإدارة', labelEn: 'Admin Salaries Expense', hintAr: 'الحساب المدين للرواتب العمومية والإدارية' },
  { key: 'accruedWagesAccountCode', labelAr: 'الأجور المستحقة', labelEn: 'Accrued Wages & Salaries', hintAr: 'حساب الالتزام الدائن لصافي الرواتب (2020301)' },
  { key: 'socialInsurancePayableAccountCode', labelAr: 'هيئة التأمينات الاجتماعية', labelEn: 'Social Insurance Authority', hintAr: 'حساب حصة الشركة + الموظف المستحقة للهيئة (2020204)' },
  { key: 'staffLoansAccountCode', labelAr: 'السلف', labelEn: 'Staff Loans', hintAr: 'حساب خصم أقساط السلف من الرواتب (1020402)' },
  { key: 'employeeCustodiesAccountCode', labelAr: 'العهد', labelEn: 'Employee Custodies', hintAr: 'حساب العهد المرتبطة بالموظفين (1020401)' },
  { key: 'medicalInsuranceExpenseAccountCode', labelAr: 'مصروف التأمين الطبي', labelEn: 'Medical Insurance Expense', hintAr: 'الحساب المدين لاشتراكات التأمين الطبي' },
];

function getInitialSubTab() {
  if (typeof window === 'undefined') return 'policies';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const sp = new URLSearchParams(hash.slice(qIdx + 1));
    const st = sp.get('subTab');
    if (['policies', 'leave_entitlements', 'insurance_rates', 'salary_tax', 'gl_links'].includes(st)) return st;
  }
  return 'policies';
}

export default function HrConfigMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const canConfigure = canAccessAction(permissions, 'hr_config', 'canConfigureHr', currentUser);
  const canManageLeavePeriods =
    canConfigure ||
    canAccessAction(permissions, 'hr_config', 'canManageLeaveEntitlements', currentUser);

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [config, setConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [accounts, setAccounts] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [siRecords, setSiRecords] = useState([]);
  const [periodsModalEmpId, setPeriodsModalEmpId] = useState('');
  const [periodForm, setPeriodForm] = useState(null);
  const [savingPeriod, setSavingPeriod] = useState(false);
  const [auditModal, setAuditModal] = useState(null);
  const [hoursModalOpen, setHoursModalOpen] = useState(false);
  const [hoursDrafts, setHoursDrafts] = useState({});
  const [savingHours, setSavingHours] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [newHoliday, setNewHoliday] = useState({ date: '', nameAr: '', nameEn: '', isPaid: true });
  const [newRate, setNewRate] = useState({
    labelAr: '',
    labelEn: '',
    effectiveFrom: '',
    effectiveTo: '',
    minInsurableWage: '2700',
    maxInsurableWage: '16700',
    companyRatePct: '18.75',
    employeeRatePct: '11',
  });

  useEffect(() => {
    const unsubCfg = onSnapshot(
      doc(db, 'system_config', 'hr_config'),
      (snap) => {
        setConfig(normalizeHrConfig(snap.exists() ? snap.data() || {} : DEFAULT_HR_CONFIG));
        setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubCoa = onSnapshot(
      collection(db, 'chart_of_accounts'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((a) => !a.isDeleted && a.isActive !== false)
          .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
        setAccounts(list);
      },
      () => {}
    );
    const unsubEmps = onSnapshot(
      collection(db, 'employees'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((e) => !e.isDeleted && e.status !== 'inactive')
          .sort((a, b) => String(a.employeeCode || a.id).localeCompare(String(b.employeeCode || b.id)));
        setEmployees(list);
      },
      () => {}
    );
    const unsubSi = onSnapshot(
      collection(db, 'hr_insurance_records'),
      (snap) => {
        setSiRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
      },
      () => {}
    );
    return () => {
      unsubCfg();
      unsubCoa();
      unsubEmps();
      unsubSi();
    };
  }, []);

  const accountOptions = useMemo(
    () =>
      accounts.map((a) => {
        const code = String(a.code || a.accountCode || a.id);
        return {
          value: code,
          label: `${code} — ${isAr ? a.nameAr || a.nameEn || code : a.nameEn || a.nameAr || code}`,
          searchText: `${code} ${a.nameAr || ''} ${a.nameEn || ''}`,
        };
      }),
    [accounts, isAr]
  );

  const updateWorkPolicy = (key, value) => {
    setConfig((prev) => ({
      ...prev,
      workPolicies: { ...prev.workPolicies, [key]: value },
    }));
  };

  const toggleOffDay = (day) => {
    setConfig((prev) => {
      const curr = new Set(prev.workPolicies.weeklyOffDays || []);
      if (curr.has(day)) curr.delete(day);
      else curr.add(day);
      return {
        ...prev,
        workPolicies: {
          ...prev.workPolicies,
          weeklyOffDays: Array.from(curr).sort((a, b) => a - b),
        },
      };
    });
  };

  const addHoliday = () => {
    if (!newHoliday.date || (!newHoliday.nameAr.trim() && !newHoliday.nameEn.trim())) {
      toast.error(isAr ? 'أدخل التاريخ واسم العطلة.' : 'Enter holiday date and name.');
      return;
    }
    const item = {
      id: `hol_${newHoliday.date}_${Date.now().toString(36)}`,
      date: newHoliday.date,
      nameAr: newHoliday.nameAr.trim() || newHoliday.nameEn.trim(),
      nameEn: newHoliday.nameEn.trim() || newHoliday.nameAr.trim(),
      isPaid: newHoliday.isPaid !== false,
    };
    setConfig((prev) => ({
      ...prev,
      workPolicies: {
        ...prev.workPolicies,
        officialHolidays: [...prev.workPolicies.officialHolidays, item].sort((a, b) =>
          a.date.localeCompare(b.date)
        ),
      },
    }));
    setNewHoliday({ date: '', nameAr: '', nameEn: '', isPaid: true });
  };

  const activeSiEmpIds = useMemo(() => {
    const s = new Set();
    siRecords.forEach((r) => {
      if (String(r.status || 'active').toLowerCase() === 'active' && r.employeeId) {
        s.add(String(r.employeeId));
      }
    });
    employees.forEach((e) => {
      if (String(e?.hrProfile?.socialInsurance?.status || '').toLowerCase() === 'active') {
        s.add(String(e.id));
      }
    });
    return s;
  }, [siRecords, employees]);

  const getWeekdayLabel = (isoDate) => {
    const s = String(isoDate || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '—';
    const dow = new Date(`${s}T00:00:00Z`).getUTCDay();
    const w = HR_WEEKDAYS.find((x) => x.day === dow);
    if (!w) return '—';
    return isAr ? w.labelAr : w.labelEn;
  };

  const updateHolidayField = (id, key, value) => {
    setConfig((prev) => ({
      ...prev,
      workPolicies: {
        ...prev.workPolicies,
        officialHolidays: prev.workPolicies.officialHolidays
          .map((h) => (h.id === id ? { ...h, [key]: value } : h))
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))),
      },
    }));
  };

  const openHoursModal = () => {
    const draft = {};
    employees.forEach((e) => {
      draft[e.id] = {
        workStartTime: e?.hrProfile?.workStartTime || '',
        workEndTime: e?.hrProfile?.workEndTime || '',
      };
    });
    setHoursDrafts(draft);
    setHoursModalOpen(true);
  };

  const saveEmployeeHours = async () => {
    if (!canConfigure) return;
    setSavingHours(true);
    try {
      const updates = Object.entries(hoursDrafts).map(([employeeId, v]) => ({
        employeeId,
        workStartTime: v.workStartTime || '',
        workEndTime: v.workEndTime || '',
      }));
      const fn = httpsCallable(functions, 'hrBatchUpdateEmployeePolicies');
      await fn({ updates, currentUser });
      toast.success(isAr ? 'تم حفظ مواعيد العمل المخصصة للموظفين.' : 'Saved employee working hours.');
      setHoursModalOpen(false);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحفظ.' : 'Failed to save working hours.'));
    } finally {
      setSavingHours(false);
    }
  };

  const openLeaveAuditTrail = async (emp) => {
    const title = `${isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr} (${emp.employeeCode || emp.id})`;
    setAuditModal({ title, loading: true, entries: [] });
    try {
      const q = query(
        collection(db, 'audit_logs'),
        where('collection', '==', 'employees'),
        where('docId', '==', emp.id)
      );
      const snap = await getDocs(q);
      const entries = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((e) => !e.action || String(e.action).includes('leave') || String(e.action).includes('policy') || String(e.action).includes('encash'))
        .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
      setAuditModal({ title, loading: false, entries });
    } catch {
      setAuditModal((prev) => (prev ? { ...prev, loading: false, entries: [] } : null));
    }
  };

  const periodsModalEmp = useMemo(
    () => employees.find((e) => e.id === periodsModalEmpId) || null,
    [employees, periodsModalEmpId]
  );

  const handleSaveLeavePeriod = async () => {
    if (!canManageLeavePeriods || !periodsModalEmp || !periodForm) return;
    if (!periodForm.startDate || !periodForm.endDate || periodForm.startDate > periodForm.endDate) {
      toast.error(isAr ? 'تأكد من صحة تاريخ البداية والنهاية.' : 'Please enter valid start and end dates.');
      return;
    }
    setSavingPeriod(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveLeaveEntitlementPeriod');
      await fn({
        employeeId: periodsModalEmp.id,
        period: {
          id: periodForm.id || '',
          startDate: periodForm.startDate,
          endDate: periodForm.endDate,
          annual: Math.max(0, Number(periodForm.annual || 0)),
          casual: Math.max(0, Number(periodForm.casual || 0)),
          sick: Math.max(0, Number(periodForm.sick || 0)),
          note: String(periodForm.note || '').trim(),
        },
        currentUser,
      });
      toast.success(isAr ? 'تم حفظ فترة صلاحية الإجازات.' : 'Leave validity period saved.');
      setPeriodForm(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ الفترة.' : 'Failed to save leave period.'));
    } finally {
      setSavingPeriod(false);
    }
  };

  const handleDeleteLeavePeriod = async (empId, period) => {
    if (!canManageLeavePeriods || !period?.id || period.isLegacyFallback) return;
    const ok = await showConfirm({
      title: isAr ? 'حذف فترة الإجازات' : 'Delete Leave Period',
      message: isAr
        ? `هل تريد حذف الفترة (${period.startDate} → ${period.endDate})؟ لا يمكن حذف فترات بها إجازات معتمدة أو تعويضات.`
        : `Delete period (${period.startDate} → ${period.endDate})? Periods with approved leaves or encashments cannot be deleted.`,
      confirmLabel: isAr ? 'حذف' : 'Delete',
      cancelLabel: isAr ? 'إلغاء' : 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;
    setSavingPeriod(true);
    try {
      const fn = httpsCallable(functions, 'hrDeleteLeaveEntitlementPeriod');
      await fn({ employeeId: empId, periodId: period.id, currentUser });
      toast.success(isAr ? 'تم حذف الفترة.' : 'Leave period deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حذف الفترة.' : 'Failed to delete period.'));
    } finally {
      setSavingPeriod(false);
    }
  };

  const removeHoliday = (id) => {
    setConfig((prev) => ({
      ...prev,
      workPolicies: {
        ...prev.workPolicies,
        officialHolidays: prev.workPolicies.officialHolidays.filter((h) => h.id !== id),
      },
    }));
  };

  const seedEgyptianHolidays = () => {
    setConfig((prev) => ({
      ...prev,
      workPolicies: {
        ...prev.workPolicies,
        officialHolidays: DEFAULT_OFFICIAL_HOLIDAYS_2027.map((h) => ({ ...h })),
      },
    }));
    toast.info(isAr ? 'تم استبدال القائمة بعطلات مصر الرسمية لعام 2027 (اضغط حفظ للتأكيد).' : 'Replaced holiday list with 2027 Egyptian official holidays (click Save).');
  };

  const updateDayPartitionRule = (cat, kind, field, value) => {
    setConfig((prev) => {
      const currentRules = prev.workPolicies.dayPartitionRules || DEFAULT_DAY_PARTITION_RULES;
      return {
        ...prev,
        workPolicies: {
          ...prev.workPolicies,
          dayPartitionRules: {
            basic: {
              late: { ...(currentRules.basic?.late || DEFAULT_DAY_PARTITION_RULES.basic.late) },
              overtime: { ...(currentRules.basic?.overtime || DEFAULT_DAY_PARTITION_RULES.basic.overtime) },
            },
            pro: {
              late: { ...(currentRules.pro?.late || DEFAULT_DAY_PARTITION_RULES.pro.late) },
              overtime: { ...(currentRules.pro?.overtime || DEFAULT_DAY_PARTITION_RULES.pro.overtime) },
            },
            [cat]: {
              ...(currentRules[cat] || DEFAULT_DAY_PARTITION_RULES[cat]),
              [kind]: {
                ...(currentRules[cat]?.[kind] || DEFAULT_DAY_PARTITION_RULES[cat][kind]),
                [field]: value,
              },
            },
          },
        },
      };
    });
  };

  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const detectedWorkDays = useMemo(
    () => countMonthlyWorkingDays(currentMonthKey, config.workPolicies),
    [currentMonthKey, config.workPolicies]
  );

  const updateRateField = (id, key, value) => {
    setConfig((prev) => ({
      ...prev,
      socialInsuranceRates: prev.socialInsuranceRates.map((r) =>
        r.id === id ? { ...r, [key]: value } : r
      ),
    }));
  };

  const addRatePeriod = () => {
    if (!newRate.effectiveFrom) {
      toast.error(isAr ? 'أدخل تاريخ بداية الفترة.' : 'Enter effective-from date.');
      return;
    }
    const item = {
      id: `law_${newRate.effectiveFrom}_${Date.now().toString(36)}`,
      labelAr: newRate.labelAr.trim() || `فترة تأمينية (${newRate.effectiveFrom})`,
      labelEn: newRate.labelEn.trim() || `Insurance Period (${newRate.effectiveFrom})`,
      effectiveFrom: newRate.effectiveFrom,
      effectiveTo: newRate.effectiveTo || '',
      minInsurableWage: Number(newRate.minInsurableWage) || 0,
      maxInsurableWage: Number(newRate.maxInsurableWage) || 0,
      companyRatePct: Number(newRate.companyRatePct) || 0,
      employeeRatePct: Number(newRate.employeeRatePct) || 0,
    };
    setConfig((prev) => ({
      ...prev,
      socialInsuranceRates: [...prev.socialInsuranceRates, item].sort((a, b) =>
        a.effectiveFrom.localeCompare(b.effectiveFrom)
      ),
    }));
    setNewRate({
      labelAr: '',
      labelEn: '',
      effectiveFrom: '',
      effectiveTo: '',
      minInsurableWage: '2700',
      maxInsurableWage: '16700',
      companyRatePct: '18.75',
      employeeRatePct: '11',
    });
  };

  const removeRatePeriod = (id) => {
    setConfig((prev) => ({
      ...prev,
      socialInsuranceRates: prev.socialInsuranceRates.filter((r) => r.id !== id),
    }));
  };

  const seedLaw148Rates = () => {
    setConfig((prev) => ({
      ...prev,
      socialInsuranceRates: DEFAULT_SOCIAL_INSURANCE_RATES.map((r) => ({ ...r })),
    }));
    toast.info(isAr ? 'تم تحميل شرائح قانون 148 (2025/2026) — اضغط حفظ.' : 'Law 148 (2025/2026) presets loaded — click Save.');
  };

  const rateValidation = useMemo(
    () => validateSocialInsuranceLawPeriods(config.socialInsuranceRates),
    [config.socialInsuranceRates]
  );

  const handleSave = async () => {
    if (!canConfigure) return;
    if (!rateValidation.valid) {
      toast.error(rateValidation.errors[0]);
      setSubTab('insurance_rates');
      return;
    }
    setSaving(true);
    try {
      const saveFn = httpsCallable(functions, 'hrSaveConfig');
      const res = await saveFn({ config, currentUser });
      if (res?.data?.config) {
        setConfig(normalizeHrConfig(res.data.config));
      }
      toast.success(isAr ? 'تم حفظ إعدادات الموارد البشرية.' : 'HR settings saved.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ الإعدادات.' : 'Failed to save settings.'));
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
            {isAr ? 'إعدادات الموارد البشرية' : 'HR Settings'}
          </h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'سياسات الحضور والإجازات، شرائح قانون 148 للتأمينات، وربط الحسابات.'
              : 'Work policies, official holidays, Law 148 insurance brackets, and GL links.'}
          </p>
        </div>
        {canConfigure && (
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-60 cursor-pointer"
          >
            {saving ? <PeacockLoader size="xxs" inline /> : <Save className="w-4 h-4" />}
            <span>{isAr ? 'حفظ الإعدادات' : 'Save Settings'}</span>
          </button>
        )}
      </div>

      {!canConfigure && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
          {isAr
            ? 'وضع القراءة فقط — يتطلب تعديل الإعدادات صلاحية hr_config.canConfigureHr.'
            : 'Read-only mode — editing requires hr_config.canConfigureHr permission.'}
        </div>
      )}

      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام إعدادات الموارد البشرية' : 'HR settings sections'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'policies', icon: Settings, label: isAr ? 'سياسات العمل والعطلات' : 'Work Policies' },
            { id: 'leave_entitlements', icon: CalendarCheck2, label: isAr ? 'أرصدة الإجازات' : 'Leave Entitlements' },
            { id: 'insurance_rates', icon: Shield, label: isAr ? 'نسب التأمينات' : 'Insurance Rates' },
            { id: 'salary_tax', icon: Percent, label: isAr ? 'ضريبة العمل' : 'Salary Tax' },
            { id: 'gl_links', icon: Landmark, label: isAr ? 'ربط الحسابات' : 'GL Links' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-5">
          {/* POLICIES TAB */}
          {subTab === 'policies' && (
            <div className="space-y-6">
              {/* Standard Working Hours + Weekly Off Days */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-black text-slate-900">
                        {isAr ? 'مواعيد العمل الرسمية (الافتراضية)' : 'Standard Working Hours (Default)'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {isAr
                          ? 'يمكن تخصيص مواعيد مختلفة لكل موظف من النافذة الجانبية أو من ملف الموظف.'
                          : 'Override per employee via shortcut modal or employee profile.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={openHoursModal}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      <Clock className="w-3.5 h-3.5 text-brand-600" />
                      <span>{isAr ? 'تخصيص للموظفين' : 'Per Employee'}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs font-bold text-slate-700">
                      <span>{isAr ? 'بداية العمل' : 'Start Time'}</span>
                      <input
                        type="time"
                        dir="ltr"
                        disabled={!canConfigure}
                        value={config.workPolicies.workStartTime || '09:00'}
                        onChange={(e) => updateWorkPolicy('workStartTime', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white disabled:bg-slate-100"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-slate-700">
                      <span>{isAr ? 'نهاية العمل' : 'End Time'}</span>
                      <input
                        type="time"
                        dir="ltr"
                        disabled={!canConfigure}
                        value={config.workPolicies.workEndTime || '17:00'}
                        onChange={(e) => updateWorkPolicy('workEndTime', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white disabled:bg-slate-100"
                      />
                    </label>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                    <span>
                      {isAr
                        ? `أيام العمل المكتشفة تلقائياً (${currentMonthKey}):`
                        : `Auto-detected working days (${currentMonthKey}):`}
                    </span>
                    <span className="font-mono font-black text-slate-900">{detectedWorkDays}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isAr
                      ? 'يُحسب أجر اليوم في الرواتب تلقائياً على أساس 30 يوماً شهرياً، واليوم الإضافي دائماً ×1.'
                      : 'Payroll daily rate uses fixed 30 days/month. Extra Day is always ×1.'}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                  <div>
                    <div className="text-xs font-black text-slate-900">
                      {isAr ? 'أيام الراحة الأسبوعية' : 'Weekly Off Days'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {isAr
                        ? 'تُستخدم لاكتشاف أيام العمل شهرياً وإتاحة خيار اليوم الإضافي.'
                        : 'Used to auto-detect monthly working days and enable Extra Day entries.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {HR_WEEKDAYS.map((w) => {
                      const active = (config.workPolicies.weeklyOffDays || []).includes(w.day);
                      return (
                        <button
                          key={w.day}
                          type="button"
                          disabled={!canConfigure}
                          onClick={() => toggleOffDay(w.day)}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-60 ${
                            active
                              ? 'bg-brand-600 text-white border-brand-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isAr ? w.labelAr : w.labelEn}
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[10px] text-slate-400 pt-2 border-t border-slate-200/70">
                    {isAr
                      ? 'أرصدة الإجازات (السنوية / العارضة / المرضية) تُضبط لكل موظف بشكل فردي من ملف الموظف.'
                      : 'Leave entitlements (Annual / Casual / Sick) are configured individually in each employee profile.'}
                  </div>
                </div>
              </div>

              {/* Day-Partition Conversion Rules (Late & OT) per Employee Category */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div>
                  <div className="text-xs font-black text-slate-900">
                    {isAr
                      ? 'معادلة تحويل الدقائق إلى أجزاء يوم (تناسبي مستمر)'
                      : 'Minute-to-Day-Partition Rules (Continuous Pro-Rata)'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAr
                      ? 'بدون فترة سماح: كل (X دقيقة) تعادل (Y جزء من اليوم) — الصيغة: (الدقائق ÷ X) × Y.'
                      : 'No late grace: every X minutes equals Y day rate — formula: (minutes ÷ X) × Y.'}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    { key: 'basic', labelAr: 'العمالة الفنية / الإنتاج (WOR)', labelEn: 'Blue Collar / Basic (WOR)' },
                    { key: 'pro', labelAr: 'الموظفون الإداريون (EMP)', labelEn: 'White Collar / Pro (EMP)' },
                  ].map((cat) => {
                    const rules = config.workPolicies.dayPartitionRules?.[cat.key] || DEFAULT_DAY_PARTITION_RULES[cat.key];
                    return (
                      <div key={cat.key} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                        <div className="text-xs font-black text-slate-900">
                          {isAr ? cat.labelAr : cat.labelEn}
                        </div>

                        {[
                          { kind: 'late', labelAr: 'خصم التأخير', labelEn: 'Late Deduction', tone: 'text-amber-700 bg-amber-50/60 border-amber-200' },
                          { kind: 'overtime', labelAr: 'أجر العمل الإضافي', labelEn: 'Overtime Pay', tone: 'text-indigo-700 bg-indigo-50/60 border-indigo-200' },
                        ].map((item) => {
                          const r = rules[item.kind] || DEFAULT_DAY_PARTITION_RULES[cat.key][item.kind];
                          return (
                            <div key={item.kind} className={`rounded-lg border p-2.5 space-y-2 ${item.tone}`}>
                              <div className="text-[11px] font-black">{isAr ? item.labelAr : item.labelEn}</div>
                              <div className="grid grid-cols-2 gap-2 items-end text-[11px] font-bold">
                                <label className="space-y-1">
                                  <span>{isAr ? 'كل (دقيقة)' : 'Every (min)'}</span>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    disabled={!canConfigure}
                                    value={r.everyMinutes}
                                    onChange={(e) => updateDayPartitionRule(cat.key, item.kind, 'everyMinutes', Number(e.target.value))}
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white text-slate-900 disabled:bg-slate-100"
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span>{isAr ? 'يساوي (يوم)' : 'Equals (day rate)'}</span>
                                  <input
                                    type="number"
                                    min="0"
                                    max="5"
                                    step="0.01"
                                    disabled={!canConfigure}
                                    value={r.dayRate}
                                    onChange={(e) => updateDayPartitionRule(cat.key, item.kind, 'dayRate', Number(e.target.value))}
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white text-slate-900 disabled:bg-slate-100"
                                  />
                                </label>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Official Egyptian Holidays */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-black text-slate-900">
                    <CalendarDays className="w-4 h-4 text-brand-600" />
                    <span>{isAr ? `العطلات الرسمية (${config.workPolicies.officialHolidays.length})` : `Official Holidays (${config.workPolicies.officialHolidays.length})`}</span>
                  </div>
                  {canConfigure && (
                    <button
                      type="button"
                      onClick={seedEgyptianHolidays}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{isAr ? 'استبدال بعطلات 2027' : 'Seed 2027 Holidays'}</span>
                    </button>
                  )}
                </div>

                {canConfigure && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <input
                      type="date"
                      dir="ltr"
                      value={newHoliday.date}
                      onChange={(e) => setNewHoliday((p) => ({ ...p, date: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                    <input
                      type="text"
                      placeholder={isAr ? 'اسم العطلة (عربي)' : 'Holiday Name (Ar)'}
                      value={newHoliday.nameAr}
                      onChange={(e) => setNewHoliday((p) => ({ ...p, nameAr: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="text"
                      placeholder={isAr ? 'اسم العطلة (إنجليزي)' : 'Holiday Name (En)'}
                      value={newHoliday.nameEn}
                      onChange={(e) => setNewHoliday((p) => ({ ...p, nameEn: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <button
                      type="button"
                      onClick={addHoliday}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isAr ? 'إضافة عطلة' : 'Add Holiday'}</span>
                    </button>
                  </div>
                )}

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 text-start">{isAr ? 'اسم العطلة (عربي)' : 'Holiday (Ar)'}</th>
                        <th className="py-2 px-3 text-start">{isAr ? 'اسم العطلة (إنجليزي)' : 'Holiday (En)'}</th>
                        <th className="py-2 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                        <th className="py-2 px-3 text-start">{isAr ? 'اليوم' : 'Weekday'}</th>
                        <th className="py-2 px-3 text-start">{isAr ? 'مدفوعة' : 'Paid'}</th>
                        {canConfigure && <th className="py-2 px-3 text-end">{isAr ? 'إجراء' : 'Action'}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {config.workPolicies.officialHolidays.map((h) => (
                        <tr key={h.id} className="hover:bg-slate-50/70">
                          <td className="py-1.5 px-2.5">
                            <input
                              type="text"
                              disabled={!canConfigure}
                              value={h.nameAr}
                              onChange={(e) => updateHolidayField(h.id, 'nameAr', e.target.value)}
                              className="w-full min-w-[150px] px-2 py-1 border border-transparent hover:border-slate-300 focus:border-brand-500 rounded-lg bg-transparent focus:bg-white font-bold text-slate-900"
                            />
                          </td>
                          <td className="py-1.5 px-2.5">
                            <input
                              type="text"
                              disabled={!canConfigure}
                              value={h.nameEn}
                              onChange={(e) => updateHolidayField(h.id, 'nameEn', e.target.value)}
                              className="w-full min-w-[150px] px-2 py-1 border border-transparent hover:border-slate-300 focus:border-brand-500 rounded-lg bg-transparent focus:bg-white text-slate-700"
                            />
                          </td>
                          <td className="py-1.5 px-2.5">
                            <input
                              type="date"
                              dir="ltr"
                              disabled={!canConfigure}
                              value={h.date}
                              onChange={(e) => updateHolidayField(h.id, 'date', e.target.value)}
                              className="px-2 py-1 border border-transparent hover:border-slate-300 focus:border-brand-500 rounded-lg bg-transparent focus:bg-white font-mono text-slate-700"
                            />
                          </td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                              {getWeekdayLabel(h.date)}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5">
                            <button
                              type="button"
                              disabled={!canConfigure}
                              onClick={() => updateHolidayField(h.id, 'isPaid', !h.isPaid)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer disabled:cursor-default ${
                                h.isPaid
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {h.isPaid ? (isAr ? 'نعم' : 'Yes') : (isAr ? 'لا' : 'No')}
                            </button>
                          </td>
                          {canConfigure && (
                            <td className="py-1.5 px-2.5 text-end">
                              <button
                                type="button"
                                onClick={() => removeHoliday(h.id)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title={isAr ? 'حذف العطلة' : 'Delete holiday'}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Attendance Event Icons & Colors */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div>
                  <div className="text-xs font-black text-slate-900">
                    {isAr ? 'أيقونات وألوان أحداث الحضور (موحدة في جميع الشاشات)' : 'Attendance Event Icons & Colors'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAr
                      ? 'تُستخدم نفس الأيقونات والألوان في جدول الحضور، نوافذ التسجيل الفردي والجماعي، والتقويم.'
                      : 'Applied consistently across the Attendance table, Single/Batch modals, and Calendar.'}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {HR_ATTENDANCE_TYPES.map((t) => {
                    const current = resolveEventAppearance(t.value, config.workPolicies);
                    const updateEventAppearance = (patch) => {
                      updateWorkPolicy('eventAppearance', {
                        ...(config.workPolicies.eventAppearance || {}),
                        [t.value]: {
                          icon: current.icon,
                          color: current.color,
                          ...patch,
                        },
                      });
                    };

                    return (
                      <div
                        key={t.value}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <HrEventBadge
                            type={t.value}
                            workPolicies={config.workPolicies}
                            isAr={isAr}
                          />
                          <HrEventToggleButton
                            type={t.value}
                            workPolicies={config.workPolicies}
                            isAr={isAr}
                            active
                            size="xs"
                            disabled
                          />
                        </div>

                        {/* Color swatches */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold text-slate-500 me-1">
                            {isAr ? 'اللون:' : 'Color:'}
                          </span>
                          {HR_EVENT_COLOR_KEYS.map((cKey) => {
                            const theme = HR_EVENT_COLOR_THEMES[cKey];
                            const selected = current.color === cKey;
                            return (
                              <button
                                key={cKey}
                                type="button"
                                disabled={!canConfigure}
                                title={cKey}
                                onClick={() => updateEventAppearance({ color: cKey })}
                                className={`w-5 h-5 rounded-full transition cursor-pointer disabled:opacity-50 ${theme.dot} ${
                                  selected
                                    ? 'ring-2 ring-offset-1 ring-slate-900 scale-110'
                                    : 'opacity-75 hover:opacity-100'
                                }`}
                              />
                            );
                          })}
                        </div>

                        {/* Icon picker */}
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-[10px] font-bold text-slate-500 me-1">
                            {isAr ? 'الأيقونة:' : 'Icon:'}
                          </span>
                          {HR_EVENT_ICON_KEYS.map((iconKey) => {
                            const selected = current.icon === iconKey;
                            return (
                              <button
                                key={iconKey}
                                type="button"
                                disabled={!canConfigure}
                                title={iconKey}
                                onClick={() => updateEventAppearance({ icon: iconKey })}
                                className={`w-7 h-7 rounded-lg border inline-flex items-center justify-center transition cursor-pointer disabled:opacity-50 ${
                                  selected
                                    ? `${current.theme.chipIcon} ring-1 ring-inset`
                                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-100'
                                }`}
                              >
                                <HrEventIcon iconKey={iconKey} className="w-3.5 h-3.5" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* LEAVE ENTITLEMENTS TAB */}
          {subTab === 'leave_entitlements' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-black text-slate-900">
                    <Users className="w-4 h-4 text-brand-600" />
                    <span>{isAr ? `فترات وأرصدة إجازات الموظفين (${employees.length})` : `Per-Employee Leave Validity Periods (${employees.length})`}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAr
                      ? 'إدارة فترات صلاحية الإجازات لكل موظف (افتراضي: السنة الميلادية أو تواريخ تعاقد مخصصة) مع سجل تدقيق كامل. الرصيد الافتتاحي المرحّل يُدار من شاشة الأرصدة الافتتاحية.'
                      : 'Manage per-employee validity periods (default calendar year or custom contract dates) with full audit trail. Opening carryover is managed under Opening Balances.'}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[60vh] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'التأمينات' : 'Social Ins.'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الفترة السارية' : 'Active Period'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'سنوية / عارضة / مرضية' : 'Annual / Casual / Sick'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'مرحّل افتتاحي (تعويض)' : 'Opening Carryover'}</th>
                      <th className="py-2.5 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.map((emp) => {
                      const hasSi = activeSiEmpIds.has(String(emp.id));
                      const periods = normalizeLeaveEntitlementPeriods(emp);
                      const todayIso = new Date().toISOString().slice(0, 10);
                      const activeP = periods.find((p) => p.startDate <= todayIso && todayIso <= p.endDate) || periods[0] || null;
                      const co = normalizeOpeningLeaveCarryover(emp);
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </td>
                          <td className="py-2.5 px-3">
                            {hasSi ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                <ShieldCheck className="w-3 h-3" />
                                {isAr ? 'مؤمّن عليه' : 'Insured'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">
                                {isAr ? 'غير مؤمّن' : 'No SI'}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            {activeP ? (
                              <div className="flex flex-wrap items-center gap-1">
                                <span dir="ltr" className="font-bold text-slate-800">{activeP.startDate} → {activeP.endDate}</span>
                                {activeP.isLegacyFallback && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-sans font-bold">
                                    {isAr ? 'افتراضي' : 'Legacy'}
                                  </span>
                                )}
                                {periods.length > 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-sans font-bold">
                                    +{periods.length - 1}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-sans">{isAr ? 'غير محددة' : 'None'}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            {activeP ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 font-bold">{activeP.annual}</span>
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 font-bold">{activeP.casual}</span>
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold">{activeP.sick}</span>
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            {co.days > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-[10px] font-bold">
                                {co.remainingDays}/{co.days}d ({co.year})
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setPeriodsModalEmpId(emp.id);
                                  setPeriodForm(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold text-[11px] cursor-pointer"
                              >
                                <CalendarRange className="w-3.5 h-3.5 text-brand-600" />
                                <span>{isAr ? 'الفترات' : 'Periods'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openLeaveAuditTrail(emp)}
                                title={isAr ? 'سجل التدقيق' : 'Audit Trail'}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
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
            </div>
          )}

          {/* SALARY TAX (ضريبة العمل) TAB — BASIC SCAFFOLD (CALCULATES 0) */}
          {subTab === 'salary_tax' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-black">
                    {isAr ? 'هيكل مبدئي لضريبة العمل (يُحتسب 0 حالياً)' : 'Salary Tax Scaffold (Currently Calculates as 0 EGP)'}
                  </div>
                  <div className="text-[11px] text-amber-800/90">
                    {isAr
                      ? 'تم إعداد شرائح القانون المصري (قانون 91/2005 وتعديلات 7/2024) كقالب جاهز للتعديل لحين اعتماد المعادلة النهائية.'
                      : 'Egyptian Law 91/2005 & Law 7/2024 brackets are preloaded as a configurable placeholder until final calculation rules are aligned.'}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-bold text-[11px]">
                  {isAr ? 'غير مفعّلة (0)' : 'Inactive (0)'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
                <label className="space-y-1 text-xs font-bold text-slate-700">
                  <span>{isAr ? 'الإعفاء الشخصي السنوي (ج.م)' : 'Annual Personal Exemption (EGP)'}</span>
                  <input
                    type="number"
                    min="0"
                    disabled={!canConfigure}
                    value={config.salaryTax?.personalExemptionAnnual ?? DEFAULT_SALARY_TAX_CONFIG.personalExemptionAnnual}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        salaryTax: {
                          ...(prev.salaryTax || DEFAULT_SALARY_TAX_CONFIG),
                          personalExemptionAnnual: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                  />
                </label>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 text-start">{isAr ? 'من (سنوياً)' : 'From (Annual)'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'إلى (0 = مفتوح)' : 'To (0 = Open)'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'النسبة (%)' : 'Rate (%)'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(config.salaryTax?.brackets || DEFAULT_SALARY_TAX_CONFIG.brackets).map((b, idx) => (
                      <tr key={b.id || idx} className="hover:bg-slate-50/70">
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            min="0"
                            disabled={!canConfigure}
                            value={b.fromAnnual}
                            onChange={(e) =>
                              setConfig((prev) => {
                                const list = [...(prev.salaryTax?.brackets || DEFAULT_SALARY_TAX_CONFIG.brackets)];
                                list[idx] = { ...list[idx], fromAnnual: Math.max(0, Number(e.target.value) || 0) };
                                return { ...prev, salaryTax: { ...(prev.salaryTax || DEFAULT_SALARY_TAX_CONFIG), brackets: list } };
                              })
                            }
                            className="w-32 px-2 py-1 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            min="0"
                            disabled={!canConfigure}
                            value={b.toAnnual}
                            onChange={(e) =>
                              setConfig((prev) => {
                                const list = [...(prev.salaryTax?.brackets || DEFAULT_SALARY_TAX_CONFIG.brackets)];
                                list[idx] = { ...list[idx], toAnnual: Math.max(0, Number(e.target.value) || 0) };
                                return { ...prev, salaryTax: { ...(prev.salaryTax || DEFAULT_SALARY_TAX_CONFIG), brackets: list } };
                              })
                            }
                            className="w-32 px-2 py-1 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            disabled={!canConfigure}
                            value={b.ratePct}
                            onChange={(e) =>
                              setConfig((prev) => {
                                const list = [...(prev.salaryTax?.brackets || DEFAULT_SALARY_TAX_CONFIG.brackets)];
                                list[idx] = { ...list[idx], ratePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) };
                                return { ...prev, salaryTax: { ...(prev.salaryTax || DEFAULT_SALARY_TAX_CONFIG), brackets: list } };
                              })
                            }
                            className="w-24 px-2 py-1 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SOCIAL INSURANCE RATES TAB */}
          {subTab === 'insurance_rates' && (
            <div className="space-y-4">
              {!rateValidation.valid && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-1">
                  <div className="font-black">
                    {isAr
                      ? 'تعارض في فترات قانون التأمينات (يجب أن تبدأ في أول الشهر وتنتهي في آخره دون فجوات أو تداخل):'
                      : 'Law period errors (must start on 1st of month, end on last day, no overlaps or gaps):'}
                  </div>
                  <ul className="list-disc ps-5 space-y-0.5">
                    {rateValidation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  {isAr
                    ? 'فترات قانون التأمينات الاجتماعية 148/2019 (نسب الحصص وحدود الأجر التأميني).'
                    : 'Statutory Law 148/2019 social insurance periods (rates & wage caps).'}
                </div>
                {canConfigure && (
                  <button
                    type="button"
                    onClick={seedLaw148Rates}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تحميل شرائح 2025/2026' : 'Seed 2025/2026 Presets'}</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 text-start">{isAr ? 'الفترة القانونية' : 'Law Period'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'من' : 'From'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'إلى' : 'To'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'الحد الأدنى' : 'Min Wage'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'الحد الأقصى' : 'Max Wage'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'الشركة %' : 'Company %'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'الموظف %' : 'Employee %'}</th>
                      {canConfigure && <th className="py-2 px-3 text-end">{isAr ? 'حذف' : 'Del'}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {config.socialInsuranceRates.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            disabled={!canConfigure}
                            value={isAr ? r.labelAr : r.labelEn}
                            onChange={(e) => updateRateField(r.id, isAr ? 'labelAr' : 'labelEn', e.target.value)}
                            className="w-full min-w-[160px] px-2 py-1 border border-slate-200 rounded-lg font-bold disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="date"
                            dir="ltr"
                            disabled={!canConfigure}
                            value={r.effectiveFrom}
                            onChange={(e) => updateRateField(r.id, 'effectiveFrom', e.target.value)}
                            className="px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="date"
                            dir="ltr"
                            disabled={!canConfigure}
                            value={r.effectiveTo || ''}
                            onChange={(e) => updateRateField(r.id, 'effectiveTo', e.target.value)}
                            className="px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            disabled={!canConfigure}
                            value={r.minInsurableWage}
                            onChange={(e) => updateRateField(r.id, 'minInsurableWage', Number(e.target.value))}
                            className="w-24 px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            disabled={!canConfigure}
                            value={r.maxInsurableWage}
                            onChange={(e) => updateRateField(r.id, 'maxInsurableWage', Number(e.target.value))}
                            className="w-24 px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="0.05"
                            disabled={!canConfigure}
                            value={r.companyRatePct}
                            onChange={(e) => updateRateField(r.id, 'companyRatePct', Number(e.target.value))}
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="0.05"
                            disabled={!canConfigure}
                            value={r.employeeRatePct}
                            onChange={(e) => updateRateField(r.id, 'employeeRatePct', Number(e.target.value))}
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg font-mono disabled:bg-transparent disabled:border-transparent"
                          />
                        </td>
                        {canConfigure && (
                          <td className="py-2 px-3 text-end">
                            <button
                              type="button"
                              onClick={() => removeRatePeriod(r.id)}
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {canConfigure && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-black text-slate-700">
                    {isAr ? 'إضافة فترة قانونية جديدة' : 'Add New Rate Period'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <input
                      type="text"
                      placeholder={isAr ? 'اسم الفترة (عربي)' : 'Label (Ar)'}
                      value={newRate.labelAr}
                      onChange={(e) => setNewRate((p) => ({ ...p, labelAr: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="date"
                      dir="ltr"
                      value={newRate.effectiveFrom}
                      onChange={(e) => setNewRate((p) => ({ ...p, effectiveFrom: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      title={isAr ? 'ساري من' : 'Effective from'}
                    />
                    <input
                      type="date"
                      dir="ltr"
                      value={newRate.effectiveTo}
                      onChange={(e) => setNewRate((p) => ({ ...p, effectiveTo: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      title={isAr ? 'ساري حتى (اختياري)' : 'Effective to (optional)'}
                    />
                    <button
                      type="button"
                      onClick={addRatePeriod}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isAr ? 'إضافة فترة' : 'Add Period'}</span>
                    </button>
                    <input
                      type="number"
                      placeholder={isAr ? 'الحد الأدنى' : 'Min Wage'}
                      value={newRate.minInsurableWage}
                      onChange={(e) => setNewRate((p) => ({ ...p, minInsurableWage: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                    <input
                      type="number"
                      placeholder={isAr ? 'الحد الأقصى' : 'Max Wage'}
                      value={newRate.maxInsurableWage}
                      onChange={(e) => setNewRate((p) => ({ ...p, maxInsurableWage: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                    <input
                      type="number"
                      step="0.05"
                      placeholder={isAr ? 'نسبة الشركة %' : 'Company %'}
                      value={newRate.companyRatePct}
                      onChange={(e) => setNewRate((p) => ({ ...p, companyRatePct: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                    <input
                      type="number"
                      step="0.05"
                      placeholder={isAr ? 'نسبة الموظف %' : 'Employee %'}
                      value={newRate.employeeRatePct}
                      onChange={(e) => setNewRate((p) => ({ ...p, employeeRatePct: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* GL LINKS TAB */}
          {subTab === 'gl_links' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {GL_LINK_FIELDS.map((field) => (
                <div key={field.key} className="border border-slate-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900" title={field.hintAr}>
                      {isAr ? field.labelAr : field.labelEn}
                    </span>
                    <CopyableCode code={config.glLinks[field.key]} />
                  </div>
                  <SearchableSelect
                    options={accountOptions}
                    value={config.glLinks[field.key]}
                    disabled={!canConfigure}
                    isAr={isAr}
                    allowWrap
                    placeholder={isAr ? 'اختر الحساب...' : 'Select account...'}
                    onChange={(val) =>
                      setConfig((prev) => ({
                        ...prev,
                        glLinks: { ...prev.glLinks, [field.key]: val },
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Per-Employee Working Hours Override Shortcut Modal */}
      {hoursModalOpen && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setHoursModalOpen(false)}
          title={isAr ? 'تخصيص مواعيد العمل للموظفين' : 'Employee Working Hours Assignments'}
          maxWidthClass="sm:max-w-3xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                {isAr
                  ? 'المواعيد الافتراضية (تُطبق عند ترك الحقول فارغة):'
                  : 'Default standard hours (used when custom fields are blank):'}
              </span>
              <span className="font-mono font-black text-slate-900" dir="ltr">
                {config.workPolicies.workStartTime || '09:00'} – {config.workPolicies.workEndTime || '17:00'}
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-96 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'الحالة' : 'Assignment'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'البداية' : 'Start'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'النهاية' : 'End'}</th>
                    {canConfigure && <th className="py-2 px-3 text-end">{isAr ? 'إعادة' : 'Reset'}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {employees.map((emp) => {
                    const d = hoursDrafts[emp.id] || { workStartTime: '', workEndTime: '' };
                    const isCustom = Boolean(d.workStartTime || d.workEndTime);
                    return (
                      <tr key={emp.id} className={isCustom ? 'bg-indigo-50/40' : 'hover:bg-slate-50/70'}>
                        <td className="py-1.5 px-3">
                          <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                          <CopyableCode code={emp.employeeCode || emp.id} />
                        </td>
                        <td className="py-1.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              isCustom
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {isCustom ? (isAr ? 'مخصص' : 'Custom') : (isAr ? 'افتراضي' : 'Standard')}
                          </span>
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="time"
                            dir="ltr"
                            disabled={!canConfigure}
                            value={d.workStartTime}
                            onChange={(e) =>
                              setHoursDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...d, workStartTime: e.target.value },
                              }))
                            }
                            className="px-2 py-1 border border-slate-300 rounded-lg font-mono bg-white disabled:bg-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="time"
                            dir="ltr"
                            disabled={!canConfigure}
                            value={d.workEndTime}
                            onChange={(e) =>
                              setHoursDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...d, workEndTime: e.target.value },
                              }))
                            }
                            className="px-2 py-1 border border-slate-300 rounded-lg font-mono bg-white disabled:bg-slate-100"
                          />
                        </td>
                        {canConfigure && (
                          <td className="py-1.5 px-3 text-end">
                            {isCustom && (
                              <button
                                type="button"
                                onClick={() =>
                                  setHoursDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: { workStartTime: '', workEndTime: '' },
                                  }))
                                }
                                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                              >
                                {isAr ? 'افتراضي' : 'Standard'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setHoursModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
              {canConfigure && (
                <button
                  type="button"
                  disabled={savingHours}
                  onClick={saveEmployeeHours}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {savingHours && <PeacockLoader size="xxs" inline />}
                  <span>{isAr ? 'حفظ المواعيد' : 'Save Working Hours'}</span>
                </button>
              )}
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* Manage Per-Employee Leave Validity Periods Modal */}
      {periodsModalEmp && (
        <ResponsiveModal
          isOpen={Boolean(periodsModalEmp)}
          onClose={() => {
            setPeriodsModalEmpId('');
            setPeriodForm(null);
          }}
          isAr={isAr}
          maxWidthClass="sm:max-w-3xl"
          title={isAr ? 'فترات صلاحية الإجازات' : 'Leave Validity Periods'}
          subtitle={`${isAr ? periodsModalEmp.nameAr || periodsModalEmp.nameEn : periodsModalEmp.nameEn || periodsModalEmp.nameAr} (${periodsModalEmp.employeeCode || periodsModalEmp.id})`}
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            {(() => {
              const periods = normalizeLeaveEntitlementPeriods(periodsModalEmp);
              const co = normalizeOpeningLeaveCarryover(periodsModalEmp);
              const yr = new Date().getFullYear();
              return (
                <>
                  {co.days > 0 && (
                    <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-between text-[11px]">
                      <span className="font-bold text-purple-900">
                        {isAr ? `رصيد إجازة سنوية افتتاحي مرحّل (${co.year}) — للتعويض فقط` : `Opening Annual Carryover (${co.year}) — Encash-only`}
                      </span>
                      <span className="font-mono font-black text-purple-900">
                        {co.remainingDays} / {co.days} d
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-800">
                      {isAr ? `الفترات المسجلة (${periods.length})` : `Configured Periods (${periods.length})`}
                    </span>
                    {canManageLeavePeriods && !periodForm && (
                      <button
                        type="button"
                        onClick={() =>
                          setPeriodForm({
                            id: '',
                            startDate: `${yr}-01-01`,
                            endDate: `${yr}-12-31`,
                            annual: 21,
                            casual: 6,
                            sick: 0,
                            note: '',
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{isAr ? 'إضافة فترة' : 'Add Period'}</span>
                      </button>
                    )}
                  </div>

                  {periodForm && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-300 space-y-3">
                      <div className="font-black text-slate-800">
                        {periodForm.id && !periodForm.id.startsWith('LEGACY_')
                          ? (isAr ? 'تعديل فترة' : 'Edit Period')
                          : (isAr ? 'إضافة فترة جديدة' : 'New Validity Period')}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'من تاريخ' : 'Start Date'}</label>
                          <input
                            type="date"
                            value={periodForm.startDate}
                            onChange={(e) => setPeriodForm((p) => ({ ...p, startDate: e.target.value }))}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'إلى تاريخ' : 'End Date'}</label>
                          <input
                            type="date"
                            value={periodForm.endDate}
                            onChange={(e) => setPeriodForm((p) => ({ ...p, endDate: e.target.value }))}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-sky-700 mb-1">{isAr ? 'سنوية (يوم)' : 'Annual (d)'}</label>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={periodForm.annual}
                            onChange={(e) => setPeriodForm((p) => ({ ...p, annual: e.target.value }))}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-indigo-700 mb-1">{isAr ? 'عارضة (يوم)' : 'Casual (d)'}</label>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={periodForm.casual}
                            onChange={(e) => setPeriodForm((p) => ({ ...p, casual: e.target.value }))}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-amber-700 mb-1">{isAr ? 'مرضية (يوم)' : 'Sick (d)'}</label>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={periodForm.sick}
                            onChange={(e) => setPeriodForm((p) => ({ ...p, sick: e.target.value }))}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                        </div>
                      </div>
                      <div>
                        <input
                          type="text"
                          value={periodForm.note}
                          onChange={(e) => setPeriodForm((p) => ({ ...p, note: e.target.value }))}
                          placeholder={isAr ? 'ملاحظة / سبب التعديل...' : 'Optional note / reason...'}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPeriodForm(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold cursor-pointer"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          disabled={savingPeriod}
                          onClick={handleSaveLeavePeriod}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          {savingPeriod && <PeacockLoader size="xxs" inline />}
                          <span>{isAr ? 'حفظ الفترة' : 'Save Period'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    {periods.length === 0 ? (
                      <div className="p-6 text-center text-slate-400">
                        {isAr ? 'لا توجد فترات مسجلة بعد.' : 'No validity periods configured yet.'}
                      </div>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                          <tr>
                            <th className="py-2 px-3 text-start">{isAr ? 'الفترة' : 'Date Range'}</th>
                            <th className="py-2 px-3 text-start">{isAr ? 'سنوية' : 'Annual'}</th>
                            <th className="py-2 px-3 text-start">{isAr ? 'عارضة' : 'Casual'}</th>
                            <th className="py-2 px-3 text-start">{isAr ? 'مرضية' : 'Sick'}</th>
                            <th className="py-2 px-3 text-start">{isAr ? 'مُعوَّض' : 'Encashed'}</th>
                            <th className="py-2 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {periods.map((p) => (
                            <tr key={p.id}>
                              <td className="py-2 px-3 font-mono font-bold" dir="ltr">
                                {p.startDate} → {p.endDate}
                                {p.isLegacyFallback && (
                                  <span className="ms-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-sans">
                                    {isAr ? 'افتراضي' : 'Legacy'}
                                  </span>
                                )}
                                {p.note && <div className="text-[10px] font-sans font-normal text-slate-500">{p.note}</div>}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold text-sky-800">{p.annual}</td>
                              <td className="py-2 px-3 font-mono font-bold text-indigo-800">{p.casual}</td>
                              <td className="py-2 px-3 font-mono font-bold text-amber-800">{p.sick}</td>
                              <td className="py-2 px-3 font-mono text-emerald-700">
                                {p.encashedAnnualDays > 0 ? `${p.encashedAnnualDays}d` : '—'}
                                {p.pendingEncashDays > 0 && <span className="ms-1 text-amber-700">(+{p.pendingEncashDays}?)</span>}
                              </td>
                              <td className="py-2 px-3 text-end">
                                {canManageLeavePeriods && (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPeriodForm({
                                          id: p.id,
                                          startDate: p.startDate,
                                          endDate: p.endDate,
                                          annual: p.annual,
                                          casual: p.casual,
                                          sick: p.sick,
                                          note: p.note || '',
                                        })
                                      }
                                      className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      title={isAr ? 'تعديل' : 'Edit'}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    {!p.isLegacyFallback && (
                                      <button
                                        type="button"
                                        disabled={savingPeriod}
                                        onClick={() => handleDeleteLeavePeriod(periodsModalEmp.id, p)}
                                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40"
                                        title={isAr ? 'حذف' : 'Delete'}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </ResponsiveModal>
      )}

      {/* Leave Policy Audit Trail Modal */}
      {auditModal && (
        <ResponsiveModal
          isOpen={Boolean(auditModal)}
          onClose={() => setAuditModal(null)}
          isAr={isAr}
          maxWidthClass="sm:max-w-2xl"
          title={isAr ? 'سجل تدقيق أرصدة الإجازات' : 'Leave Entitlement Audit Trail'}
          subtitle={auditModal.title}
        >
          <div className="space-y-2 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            {auditModal.loading ? (
              <div className="p-8 flex justify-center"><PeacockLoader size="sm" /></div>
            ) : auditModal.entries.length === 0 ? (
              <div className="p-8 text-center text-slate-400">{isAr ? 'لا توجد سجلات تدقيق.' : 'No audit trail entries found.'}</div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-96 overflow-y-auto">
                {auditModal.entries.map((entry) => (
                  <div key={entry.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{entry.action}</span>
                      <span className="font-mono text-[10px] text-slate-500">{String(entry.timestamp || '').replace('T', ' ').slice(0, 19)}</span>
                    </div>
                    <div className="text-[11px] text-slate-700">{entry.summary || entry.details || '—'}</div>
                    <div className="text-[10px] text-slate-400">{entry.userName || entry.actorName || entry.userId || ''}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </ResponsiveModal>
      )}
    </div>
  );
}

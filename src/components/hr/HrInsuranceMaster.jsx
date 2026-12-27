import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Shield,
  HeartPulse,
  Percent,
  Plus,
  Pencil,
  Trash2,
  Search,
  AlertTriangle,
  CheckCircle2,
  Download,
  Upload,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { canAccessAction } from '../../config/appArchitecture';
import { useNotification } from '../../context/NotificationContext';
import { exportSheetsToXlsx, readXlsxBufferToRows } from '../../utils/excelWorkbook';
import FolderTabs from '../FolderTabs';
import SearchableSelect from '../SearchableSelect';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import ResponsiveModal from '../ResponsiveModal';
import {
  DEFAULT_HR_CONFIG,
  normalizeHrConfig,
  computeSocialInsuranceContribution,
  computeSalaryTaxPreview,
  summarizeMonthlySocialInsurance,
} from '../../utils/hrDrop2And3Helpers';
import { getTodayIsoDate, formatEmployeeCodeWithCollar, normalizeHrProfile } from '../../utils/hrHelpers';

function getInitialSubTab() {
  if (typeof window === 'undefined') return 'social';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const sp = new URLSearchParams(hash.slice(qIdx + 1));
    const st = sp.get('subTab');
    if (['social', 'medical', 'salary_tax'].includes(st)) return st;
  }
  return 'social';
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function daysUntil(expiryDate, todayIso) {
  const e = Date.parse(`${String(expiryDate || '').slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${String(todayIso || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(e) || Number.isNaN(t)) return null;
  return Math.round((e - t) / 86400_000);
}

export default function HrInsuranceMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const canManageSocial = canAccessAction(permissions, 'hr_insurance', 'canManageSocialInsurance', currentUser);
  const canViewMedical =
    canAccessAction(permissions, 'hr_insurance', 'canManageMedicalInsurance', currentUser) ||
    canAccessAction(permissions, 'employees', 'canViewMedicalInsurance', currentUser) ||
    currentUser?.isGeneralAdmin;
  const canEditMedical =
    canAccessAction(permissions, 'hr_insurance', 'canManageMedicalInsurance', currentUser) ||
    canAccessAction(permissions, 'employees', 'canEditMedicalInsurance', currentUser);

  const [subTab, setSubTab] = useState(getInitialSubTab);
  const [monthKey, setMonthKey] = useState(() => getTodayIsoDate().slice(0, 7));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [medicalFilter, setMedicalFilter] = useState('all');

  const [hrConfig, setHrConfig] = useState(() => normalizeHrConfig(DEFAULT_HR_CONFIG));
  const [employees, setEmployees] = useState([]);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);

  const [socialModal, setSocialModal] = useState(null);
  const [medicalModal, setMedicalModal] = useState(null);
  const [importModal, setImportModal] = useState(null); // { rows, errors }
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onHash = () => setSubTab(getInitialSubTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const unsubCfg = onSnapshot(
      doc(db, 'system_config', 'hr_config'),
      (snap) => setHrConfig(normalizeHrConfig(snap.exists() ? snap.data() || {} : DEFAULT_HR_CONFIG)),
      () => {}
    );
    const unsubEmp = onSnapshot(
      collection(db, 'employees'),
      (snap) => {
        setEmployees(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
      },
      () => {}
    );
    const unsubRec = onSnapshot(
      collection(db, 'hr_insurance_records'),
      (snap) => {
        setRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => {
      unsubCfg();
      unsubEmp();
      unsubRec();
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

  const monthlySummary = useMemo(
    () => summarizeMonthlySocialInsurance(records, hrConfig, monthKey),
    [records, hrConfig, monthKey]
  );

  const filteredSocial = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .map((r) => ({
        ...r,
        calc: computeSocialInsuranceContribution(r, hrConfig, monthKey),
      }))
      .filter((r) => {
        if (statusFilter === 'active_month' && !r.calc.activeInMonth) return false;
        if (statusFilter !== 'all' && statusFilter !== 'active_month' && r.status !== statusFilter) return false;
        if (!q) return true;
        return (
          String(r.employeeNameAr || '').toLowerCase().includes(q) ||
          String(r.employeeNameEn || '').toLowerCase().includes(q) ||
          String(r.employeeCode || '').toLowerCase().includes(q) ||
          String(r.insuranceNumber || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(a.employeeNameAr || '').localeCompare(String(b.employeeNameAr || '')));
  }, [records, hrConfig, monthKey, search, statusFilter]);

  const todayIso = getTodayIsoDate();

  const medicalRows = useMemo(() => {
    return employees
      .filter((e) => e.status !== 'inactive' && e.isActive !== false)
      .map((e) => {
        const med = e?.hrProfile?.medicalInsurance || {};
        const dLeft = med.enrolled && med.expiryDate ? daysUntil(med.expiryDate, todayIso) : null;
        let state = 'not_enrolled';
        if (med.enrolled) {
          if (dLeft !== null && dLeft < 0) state = 'expired';
          else if (dLeft !== null && dLeft <= 30) state = 'expiring';
          else state = 'active';
        }
        return { emp: e, med, daysLeft: dLeft, state };
      });
  }, [employees, todayIso]);

  const medicalStats = useMemo(
    () => ({
      enrolled: medicalRows.filter((r) => r.med.enrolled).length,
      expiring: medicalRows.filter((r) => r.state === 'expiring').length,
      expired: medicalRows.filter((r) => r.state === 'expired').length,
      notEnrolled: medicalRows.filter((r) => r.state === 'not_enrolled').length,
    }),
    [medicalRows]
  );

  const filteredMedical = useMemo(() => {
    const q = search.trim().toLowerCase();
    return medicalRows.filter((r) => {
      if (medicalFilter !== 'all' && r.state !== medicalFilter) return false;
      if (!q) return true;
      return (
        String(r.emp.nameAr || '').toLowerCase().includes(q) ||
        String(r.emp.nameEn || '').toLowerCase().includes(q) ||
        String(r.emp.employeeCode || '').toLowerCase().includes(q) ||
        String(r.med.provider || '').toLowerCase().includes(q) ||
        String(r.med.policyNumber || '').toLowerCase().includes(q)
      );
    });
  }, [medicalRows, medicalFilter, search]);

  const openNewSocial = () => {
    setSocialModal({
      isNew: true,
      id: '',
      employeeId: '',
      insuranceNumber: '',
      startDate: `${monthKey}-01`,
      endDate: '',
      insurableWage: '',
      status: 'active',
      form1Submitted: false,
      form1Date: '',
      form6Submitted: false,
      form6Date: '',
      notes: '',
    });
  };

  const openEditSocial = (r) => {
    setSocialModal({
      isNew: false,
      id: r.id,
      employeeId: r.employeeId,
      insuranceNumber: r.insuranceNumber || '',
      startDate: r.startDate || '',
      endDate: r.endDate || '',
      insurableWage: String(r.insurableWage ?? ''),
      status: r.status || 'active',
      form1Submitted: Boolean(r.form1Submitted),
      form1Date: r.form1Date || '',
      form6Submitted: Boolean(r.form6Submitted),
      form6Date: r.form6Date || '',
      notes: r.notes || '',
    });
  };

  const saveSocial = async () => {
    if (!socialModal?.employeeId || !socialModal?.startDate) {
      toast.error(isAr ? 'اختر الموظف وتاريخ البداية.' : 'Select employee and start date.');
      return;
    }
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpsertSocialInsuranceRecord');
      await fn({
        recordId: socialModal.isNew ? '' : socialModal.id,
        record: {
          ...socialModal,
          insurableWage: Number(socialModal.insurableWage) || 0,
        },
        currentUser,
      });
      toast.success(isAr ? 'تم حفظ سجل التأمينات الاجتماعية.' : 'Social insurance record saved.');
      setSocialModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ السجل.' : 'Failed to save record.'));
    } finally {
      setSaving(false);
    }
  };

  const deleteSocial = async (recordId) => {
    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف السجل' : 'Delete Record',
      message: isAr ? 'حذف سجل التأمينات الاجتماعية؟' : 'Delete this social insurance record?',
      confirmText: isAr ? 'حذف' : 'Delete',
    });
    if (!ok) return;
    try {
      const fn = httpsCallable(functions, 'hrDeleteSocialInsuranceRecord');
      await fn({ recordId, currentUser });
      toast.success(isAr ? 'تم حذف السجل.' : 'Record deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحذف.' : 'Failed to delete.'));
    }
  };

  const handleDownloadInsuranceTemplate = async () => {
    try {
      const empById = Object.fromEntries(employees.map((e) => [e.id, e]));
      const rows = records.map((r) => {
        const emp = empById[r.employeeId];
        const cat = emp ? normalizeHrProfile(emp).employeeCategory : 'basic';
        return {
          id: r.id || '',
          employeeId: r.employeeId || '',
          employeeCode: formatEmployeeCodeWithCollar(r.employeeCode || emp?.employeeCode || r.employeeId, cat),
          collar: cat === 'pro' ? 'white_collar' : 'blue_collar',
          employeeNameAr: r.employeeNameAr || '',
          insuranceNumber: r.insuranceNumber || '',
          startDate: r.startDate || '',
          endDate: r.endDate || '',
          insurableWage: Number(r.insurableWage || 0),
          status: r.status || 'active',
          form1Submitted: Boolean(r.form1Submitted),
          form6Submitted: Boolean(r.form6Submitted),
          notes: r.notes || '',
        };
      });
      const empRefRows = employees
        .map((e) => {
          const cat = normalizeHrProfile(e).employeeCategory;
          return {
            employeeCode: formatEmployeeCodeWithCollar(e.employeeCode || e.id, cat),
            collar: cat === 'pro' ? 'white_collar' : 'blue_collar',
            nameAr: e.nameAr || '',
            nameEn: e.nameEn || '',
            status: e.status || 'active',
            employeeId: e.id, // Internal Firestore key (Do not edit)
          };
        })
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
      await exportSheetsToXlsx({
        fileName: `social_insurance_template_${monthKey}.xlsx`,
        sheets: [
          {
            name: 'Social_Insurance',
            rows: rows.length > 0 ? rows : [{ id: '', employeeId: '', employeeCode: '', employeeNameAr: '', insuranceNumber: '', startDate: `${monthKey}-01`, endDate: '', insurableWage: 0, status: 'active', form1Submitted: false, form6Submitted: false, notes: '' }],
            rtl: isAr,
          },
          { name: 'Employees_Ref', rows: empRefRows, rtl: isAr },
        ],
      });
      toast.success(isAr ? 'تم تنزيل قالب الإكسيل بجميع البيانات الحالية.' : 'Excel template downloaded with current data.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر تنزيل القالب.' : 'Failed to download template.'));
    }
  };

  const handleUploadInsuranceFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const rawRows = await readXlsxBufferToRows(buf);
      const validRows = rawRows.filter(
        (r) => String(r.employeeId || r.employeeCode || '').trim() && String(r.startDate || '').trim()
      );
      const parsed = validRows.map((r, idx) => {
        const key = String(r.employeeId || r.employeeCode || '').trim();
        const emp = employees.find(
          (em) => em.id === key || String(em.employeeCode || '').trim().toUpperCase() === key.toUpperCase()
        );
        const startDate = String(r.startDate || '').trim().slice(0, 10);
        const endDate = String(r.endDate || '').trim().slice(0, 10);
        const insurableWage = Number(r.insurableWage ?? 0);
        let error = '';
        if (!emp) error = isAr ? `موظف غير موجود (${key})` : `Employee not found (${key})`;
        else if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) error = isAr ? 'تاريخ بداية غير صالح' : 'Invalid startDate';
        else if (endDate && endDate < startDate) error = isAr ? 'تاريخ النهاية قبل البداية' : 'endDate < startDate';
        else if (!Number.isFinite(insurableWage) || insurableWage < 0) error = isAr ? 'أجر غير صالح' : 'Invalid wage';
        return {
          idx: idx + 1,
          id: String(r.id || '').trim(),
          employeeId: emp?.id || key,
          employeeCode: emp?.employeeCode || String(r.employeeCode || ''),
          employeeNameAr: emp?.nameAr || String(r.employeeNameAr || key),
          insuranceNumber: String(r.insuranceNumber || '').trim(),
          startDate,
          endDate,
          insurableWage,
          status: ['active', 'ended', 'cancelled'].includes(String(r.status || 'active').toLowerCase())
            ? String(r.status || 'active').toLowerCase()
            : 'active',
          form1Submitted: r.form1Submitted === true || String(r.form1Submitted).toLowerCase() === 'true',
          form6Submitted: r.form6Submitted === true || String(r.form6Submitted).toLowerCase() === 'true',
          notes: String(r.notes || '').trim(),
          error,
        };
      });
      setImportModal({
        rows: parsed,
        errorCount: parsed.filter((r) => Boolean(r.error)).length,
      });
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر قراءة ملف الإكسيل.' : 'Failed to parse Excel file.'));
    }
  };

  const confirmInsuranceImport = async () => {
    if (!importModal || importModal.errorCount > 0) return;
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrImportSocialInsuranceBatch');
      const res = await fn({
        rows: importModal.rows,
        currentUser,
      });
      toast.success(
        isAr
          ? `تم استبدال السجلات (${res?.data?.importedCount || 0} صف).`
          : `Replaced records with ${res?.data?.importedCount || 0} Excel row(s).`
      );
      setImportModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر استيراد الملف.' : 'Failed to import Excel.'));
    } finally {
      setSaving(false);
    }
  };

  const saveMedical = async () => {
    if (!medicalModal?.employeeId) return;
    setSaving(true);
    try {
      const fn = httpsCallable(functions, 'hrUpdateMedicalInsurance');
      await fn({
        employeeId: medicalModal.employeeId,
        medicalInsurance: {
          enrolled: medicalModal.enrolled,
          provider: medicalModal.provider,
          policyNumber: medicalModal.policyNumber,
          cardNumber: medicalModal.cardNumber,
          expiryDate: medicalModal.expiryDate,
          notes: medicalModal.notes,
        },
        currentUser,
      });
      toast.success(isAr ? 'تم تحديث التأمين الطبي.' : 'Medical insurance updated.');
      setMedicalModal(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر التحديث.' : 'Update failed.'));
    } finally {
      setSaving(false);
    }
  };

  const modalPreview = useMemo(() => {
    if (!socialModal) return null;
    return computeSocialInsuranceContribution(
      { ...socialModal, insurableWage: Number(socialModal.insurableWage) || 0 },
      hrConfig,
      monthKey
    );
  }, [socialModal, hrConfig, monthKey]);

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
          <h2 className="text-lg font-black text-slate-900">{isAr ? 'التأمينات' : 'Insurance'}</h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'متابعة التأمينات الاجتماعية (2020204) ودليل التأمين الطبي للموظفين.'
              : 'Social insurance contributions (2020204) and medical insurance directory.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {subTab === 'social' && (
            <input
              type="month"
              dir="ltr"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
            />
          )}
          {subTab === 'social' && canManageSocial && (
            <>
              <button
                type="button"
                onClick={handleDownloadInsuranceTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                title={isAr ? 'تنزيل قالب Excel بجميع البيانات الحالية' : 'Download Excel template with all current records'}
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isAr ? 'قالب Excel' : 'Excel Template'}</span>
              </button>
              <label
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                title={isAr ? 'رفع ملف Excel لاستبدال البيانات القديمة' : 'Upload Excel to replace existing records'}
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
                <input type="file" accept=".xlsx" className="hidden" onChange={handleUploadInsuranceFile} />
              </label>
              <button
                type="button"
                onClick={openNewSocial}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة فترة تأمينية' : 'Add Period'}</span>
              </button>
            </>
          )}

          {subTab === 'salary_tax' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-black">
                    {isAr ? 'ضريبة العمل — هيكل مبدئي (0 ج.م حالياً)' : 'Salary Tax — Scaffold Mode (0.00 EGP)'}
                  </div>
                  <div className="text-[11px] text-amber-800/90">
                    {isAr
                      ? 'يتم احتساب ضريبة العمل بقيمة 0 حالياً حتى يتم اعتماد قواعد وشرائح الاحتساب النهائية في إعدادات الموارد البشرية (#hr_config).'
                      : 'Salary tax currently computes as 0.00 EGP until final calculation rules are aligned in #hr_config.'}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-bold text-[11px]">
                  {isAr ? 'غير مفعّلة' : 'Inactive'}
                </span>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'إجمالي الراتب الشهري' : 'Monthly Gross'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'حصة الموظف للتأمينات' : 'Employee SI Share'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الوعاء الضريبي السنوي (تقديري)' : 'Est. Annual Taxable Base'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'ضريبة العمل الشهرية' : 'Monthly Tax'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.map((emp) => {
                      const struct = emp?.hrProfile?.salaryStructure || {};
                      const monthlyGross =
                        (Number(struct.baseSalary) || 0) +
                        (Number(struct.incentives) || 0) +
                        (Number(struct.bonuses) || 0) +
                        (Number(struct.allowances) || 0);
                      const activeSi = socialRecords.find(
                        (r) => String(r.employeeId) === String(emp.id) && String(r.status || 'active').toLowerCase() === 'active'
                      );
                      const siCalc = activeSi
                        ? computeSocialInsuranceContribution(activeSi, hrConfig, monthKey)
                        : { employeeShare: 0 };
                      const tax = computeSalaryTaxPreview({
                        monthlyGross,
                        monthlyEmployeeSi: siCalc.employeeShare || 0,
                        salaryTaxConfig: hrConfig.salaryTax,
                      });
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3">
                            <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </td>
                          <td className="py-2 px-3 font-mono">{fmtMoney(monthlyGross)}</td>
                          <td className="py-2 px-3 font-mono text-sky-700">{fmtMoney(siCalc.employeeShare || 0)}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{fmtMoney(tax.annualTaxableBase)}</td>
                          <td className="py-2 px-3 font-mono font-black text-slate-900">{fmtMoney(tax.monthlyTax)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام التأمينات' : 'Insurance tabs'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'social', icon: Shield, label: isAr ? 'التأمينات الاجتماعية' : 'Social Insurance' },
            { id: 'medical', icon: HeartPulse, label: isAr ? 'التأمين الطبي' : 'Medical Insurance' },
            { id: 'salary_tax', icon: Percent, label: isAr ? 'ضريبة العمل' : 'Salary Tax' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          {subTab === 'social' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'المشتركون بالشهر' : 'Active Insured'}</div>
                  <div className="text-xl font-black font-mono text-slate-900 mt-0.5">{monthlySummary.activeCount}</div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="text-[11px] font-bold text-indigo-700">{isAr ? 'حصة الشركة' : 'Company Share'}</div>
                  <div className="text-lg font-black font-mono text-indigo-900 mt-0.5">{fmtMoney(monthlySummary.totalCompanyShare)}</div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
                  <div className="text-[11px] font-bold text-sky-700">{isAr ? 'حصة الموظف' : 'Employee Share'}</div>
                  <div className="text-lg font-black font-mono text-sky-900 mt-0.5">{fmtMoney(monthlySummary.totalEmployeeShare)}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'إجمالي المستحق (2020204)' : 'Total Due (2020204)'}</div>
                  <div className="text-lg font-black font-mono text-emerald-900 mt-0.5">{fmtMoney(monthlySummary.totalPayableAuthority)}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={isAr ? 'بحث بالاسم أو الكود أو الرقم التأميني...' : 'Search name, code, or insurance #...'}
                    className="w-full ps-9 pe-3 py-2 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="all">{isAr ? 'الكل' : 'All'}</option>
                  <option value="active_month">{isAr ? 'ساري بالشهر المختار' : 'Active in Month'}</option>
                  <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                  <option value="ended">{isAr ? 'منتهي' : 'Ended'}</option>
                  <option value="cancelled">{isAr ? 'ملغى' : 'Cancelled'}</option>
                </select>
              </div>

              {filteredSocial.length === 0 ? (
                <HairlineEmptyState
                  isAr={isAr}
                  title={isAr ? 'لا توجد سجلات تأمينات' : 'No social insurance records'}
                  actionLabel={canManageSocial ? (isAr ? 'إضافة فترة تأمينية' : 'Add Period') : ''}
                  onAction={canManageSocial ? openNewSocial : null}
                />
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الفترة' : 'Period'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الأجر التأميني' : 'Insurable Wage'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الشركة' : 'Company'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الإجمالي' : 'Total'}</th>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'الاستمارات' : 'Forms'}</th>
                        {canManageSocial && <th className="py-2.5 px-3 text-end">{isAr ? 'إجراء' : 'Actions'}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSocial.map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{isAr ? r.employeeNameAr : r.employeeNameEn}</div>
                            <div className="flex flex-wrap items-center gap-1 mt-0.5">
                              <CopyableCode code={r.employeeCode || r.employeeId} />
                              {r.insuranceNumber && <CopyableCode code={r.insuranceNumber} prefix="SI:" />}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                            <div>{r.startDate} → {r.endDate || '∞'}</div>
                            <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold border ${
                              r.calc.activeInMonth
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}>
                              {r.calc.activeInMonth ? (isAr ? 'ساري' : 'Active') : r.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono">
                            <div className="font-bold text-slate-900">{fmtMoney(r.calc.activeInMonth ? r.calc.clampedWage : r.insurableWage)}</div>
                            {r.calc.isClamped && (
                              <span
                                className="text-[10px] text-amber-700 font-semibold block"
                                title={isAr ? `الأجر الأصلي ${fmtMoney(r.insurableWage)} تم ضبطه لحدود القانون` : `Raw ${fmtMoney(r.insurableWage)} clamped to Law 148 cap`}
                              >
                                {r.calc.clampedReason === 'below_min' ? (isAr ? 'حد أدنى' : 'Min cap') : (isAr ? 'حد أقصى' : 'Max cap')}
                              </span>
                            )}
                            {r.calc.usedFallbackLawPeriod && (
                              <span
                                className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[9px] font-bold"
                                title={isAr ? 'التاريخ خارج الفترات القانونية المعرفة — تم استخدام أحدث فترة' : 'Outside configured law periods — using latest period'}
                              >
                                {isAr ? 'أحدث شريحة (تلقائي)' : 'Latest Law Fallback'}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-indigo-700 font-semibold">{fmtMoney(r.calc.companyShare)}</td>
                          <td className="py-2.5 px-3 font-mono text-sky-700 font-semibold">{fmtMoney(r.calc.employeeShare)}</td>
                          <td className="py-2.5 px-3 font-mono text-emerald-800 font-black">{fmtMoney(r.calc.totalDue)}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${r.form1Submitted ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-400 border-slate-200'}`}>
                                F1
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${r.form6Submitted ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-50 text-slate-400 border-slate-200'}`}>
                                F6
                              </span>
                            </div>
                          </td>
                          {canManageSocial && (
                            <td className="py-2.5 px-3 text-end">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditSocial(r)}
                                  className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteSocial(r.id)}
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {subTab === 'medical' && (
            <>
              {!canViewMedical ? (
                <div className="p-6 text-center text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl">
                  {isAr
                    ? 'بيانات التأمين الطبي محمية — يتطلب صلاحية canViewMedicalInsurance.'
                    : 'Medical insurance data is restricted — requires canViewMedicalInsurance.'}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                      <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'مشتركون' : 'Enrolled'}</div>
                      <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">{medicalStats.enrolled}</div>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                      <div className="text-[11px] font-bold text-amber-700">{isAr ? 'تنتهي خلال 30 يوم' : 'Expiring ≤30d'}</div>
                      <div className="text-xl font-black font-mono text-amber-900 mt-0.5">{medicalStats.expiring}</div>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                      <div className="text-[11px] font-bold text-rose-700">{isAr ? 'منتهية' : 'Expired'}</div>
                      <div className="text-xl font-black font-mono text-rose-900 mt-0.5">{medicalStats.expired}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="text-[11px] font-bold text-slate-500">{isAr ? 'غير مشتركين' : 'Not Enrolled'}</div>
                      <div className="text-xl font-black font-mono text-slate-800 mt-0.5">{medicalStats.notEnrolled}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={isAr ? 'بحث بالموظف أو شركة التأمين أو الوثيقة...' : 'Search employee, provider, policy...'}
                        className="w-full ps-9 pe-3 py-2 border border-slate-300 rounded-xl text-xs"
                      />
                    </div>
                    <select
                      value={medicalFilter}
                      onChange={(e) => setMedicalFilter(e.target.value)}
                      className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'الكل' : 'All'}</option>
                      <option value="active">{isAr ? 'ساري' : 'Active'}</option>
                      <option value="expiring">{isAr ? 'قريب الانتهاء' : 'Expiring ≤30d'}</option>
                      <option value="expired">{isAr ? 'منتهي' : 'Expired'}</option>
                      <option value="not_enrolled">{isAr ? 'غير مشترك' : 'Not Enrolled'}</option>
                    </select>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'شركة التأمين' : 'Provider'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الوثيقة / البطاقة' : 'Policy / Card'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'تاريخ الانتهاء' : 'Expiry'}</th>
                          <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                          {canEditMedical && <th className="py-2.5 px-3 text-end">{isAr ? 'تعديل' : 'Edit'}</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredMedical.map(({ emp, med, daysLeft, state }) => (
                          <tr key={emp.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                              <CopyableCode code={emp.employeeCode || emp.id} />
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-700">{med.provider || '—'}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                              <div>{med.policyNumber || '—'}</div>
                              {med.cardNumber && <div className="text-slate-400">{med.cardNumber}</div>}
                            </td>
                            <td className="py-2.5 px-3 font-mono" dir="ltr">
                              <div>{med.expiryDate || '—'}</div>
                              {daysLeft !== null && (
                                <span className={`text-[10px] font-bold ${daysLeft < 0 ? 'text-rose-600' : daysLeft <= 30 ? 'text-amber-700' : 'text-slate-400'}`}>
                                  {daysLeft < 0 ? `${daysLeft}d` : `+${daysLeft}d`}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              {state === 'active' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                                  <CheckCircle2 className="w-3 h-3" /> {isAr ? 'ساري' : 'Active'}
                                </span>
                              )}
                              {state === 'expiring' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10px]">
                                  <AlertTriangle className="w-3 h-3" /> {isAr ? 'قريب التجديد' : 'Expiring'}
                                </span>
                              )}
                              {state === 'expired' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                                  <AlertTriangle className="w-3 h-3" /> {isAr ? 'منتهي' : 'Expired'}
                                </span>
                              )}
                              {state === 'not_enrolled' && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200 font-bold text-[10px]">
                                  {isAr ? 'غير مشترك' : 'Not Enrolled'}
                                </span>
                              )}
                            </td>
                            {canEditMedical && (
                              <td className="py-2.5 px-3 text-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMedicalModal({
                                      employeeId: emp.id,
                                      employeeName: isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr,
                                      enrolled: Boolean(med.enrolled),
                                      provider: med.provider || '',
                                      policyNumber: med.policyNumber || '',
                                      cardNumber: med.cardNumber || '',
                                      expiryDate: med.expiryDate || '',
                                      notes: med.notes || '',
                                    })
                                  }
                                  className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}

          {subTab === 'salary_tax' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-black">
                    {isAr ? 'ضريبة العمل — هيكل مبدئي (0 ج.م حالياً)' : 'Salary Tax — Scaffold Mode (0.00 EGP)'}
                  </div>
                  <div className="text-[11px] text-amber-800/90">
                    {isAr
                      ? 'يتم احتساب ضريبة العمل بقيمة 0 حالياً حتى يتم اعتماد قواعد وشرائح الاحتساب النهائية في إعدادات الموارد البشرية (#hr_config).'
                      : 'Salary tax currently computes as 0.00 EGP until final calculation rules are aligned in #hr_config.'}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-bold text-[11px]">
                  {isAr ? 'غير مفعّلة' : 'Inactive'}
                </span>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'إجمالي الراتب الشهري' : 'Monthly Gross'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'حصة الموظف للتأمينات' : 'Employee SI Share'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الوعاء الضريبي السنوي (تقديري)' : 'Est. Annual Taxable Base'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'ضريبة العمل الشهرية' : 'Monthly Tax'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.map((emp) => {
                      const struct = emp?.hrProfile?.salaryStructure || {};
                      const monthlyGross =
                        (Number(struct.baseSalary) || 0) +
                        (Number(struct.incentives) || 0) +
                        (Number(struct.bonuses) || 0) +
                        (Number(struct.allowances) || 0);
                      const activeSi = socialRecords.find(
                        (r) => String(r.employeeId) === String(emp.id) && String(r.status || 'active').toLowerCase() === 'active'
                      );
                      const siCalc = activeSi
                        ? computeSocialInsuranceContribution(activeSi, hrConfig, monthKey)
                        : { employeeShare: 0 };
                      const tax = computeSalaryTaxPreview({
                        monthlyGross,
                        monthlyEmployeeSi: siCalc.employeeShare || 0,
                        salaryTaxConfig: hrConfig.salaryTax,
                      });
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3">
                            <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </td>
                          <td className="py-2 px-3 font-mono">{fmtMoney(monthlyGross)}</td>
                          <td className="py-2 px-3 font-mono text-sky-700">{fmtMoney(siCalc.employeeShare || 0)}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{fmtMoney(tax.annualTaxableBase)}</td>
                          <td className="py-2 px-3 font-mono font-black text-slate-900">{fmtMoney(tax.monthlyTax)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SOCIAL INSURANCE MODAL */}
      {socialModal && (
        <ResponsiveModal
          isOpen
          onClose={() => setSocialModal(null)}
          title={socialModal.isNew ? (isAr ? 'إضافة فترة تأمينية' : 'Add Social Insurance Period') : (isAr ? 'تعديل فترة تأمينية' : 'Edit Social Insurance Period')}
          maxWidthClass="max-w-xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">{isAr ? 'الموظف' : 'Employee'}</label>
              <SearchableSelect
                options={employeeOptions}
                value={socialModal.employeeId}
                disabled={!socialModal.isNew}
                isAr={isAr}
                onChange={(val) => setSocialModal((p) => ({ ...p, employeeId: val }))}
                placeholder={isAr ? 'اختر الموظف...' : 'Select employee...'}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الرقم التأميني' : 'Insurance #'}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={socialModal.insuranceNumber}
                  onChange={(e) => setSocialModal((p) => ({ ...p, insuranceNumber: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الأجر التأميني' : 'Insurable Wage'}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={socialModal.insurableWage}
                  onChange={(e) => setSocialModal((p) => ({ ...p, insurableWage: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'تاريخ البداية' : 'Start Date'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={socialModal.startDate}
                  onChange={(e) => setSocialModal((p) => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'تاريخ الانتهاء (اختياري)' : 'End Date (optional)'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={socialModal.endDate}
                  onChange={(e) => setSocialModal((p) => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
            </div>

            {modalPreview && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">{isAr ? `الشركة (${modalPreview.companyRatePct}%)` : `Company (${modalPreview.companyRatePct}%)`}</div>
                  <div className="font-mono font-black text-indigo-700">{fmtMoney(modalPreview.companyShare)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">{isAr ? `الموظف (${modalPreview.employeeRatePct}%)` : `Employee (${modalPreview.employeeRatePct}%)`}</div>
                  <div className="font-mono font-black text-sky-700">{fmtMoney(modalPreview.employeeShare)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">{isAr ? 'الإجمالي' : 'Total'}</div>
                  <div className="font-mono font-black text-emerald-700">{fmtMoney(modalPreview.totalDue)}</div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'الحالة' : 'Status'}</span>
                <select
                  value={socialModal.status}
                  onChange={(e) => setSocialModal((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                  <option value="ended">{isAr ? 'منتهي' : 'Ended'}</option>
                  <option value="cancelled">{isAr ? 'ملغى' : 'Cancelled'}</option>
                </select>
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 pt-4">
                <input
                  type="checkbox"
                  checked={socialModal.form1Submitted}
                  onChange={(e) => setSocialModal((p) => ({ ...p, form1Submitted: e.target.checked }))}
                />
                <span>{isAr ? 'تقديم استمارة 1' : 'Form 1 Submitted'}</span>
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 pt-4">
                <input
                  type="checkbox"
                  checked={socialModal.form6Submitted}
                  onChange={(e) => setSocialModal((p) => ({ ...p, form6Submitted: e.target.checked }))}
                />
                <span>{isAr ? 'تقديم استمارة 6' : 'Form 6 Submitted'}</span>
              </label>
            </div>

            <textarea
              rows={2}
              placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
              value={socialModal.notes}
              onChange={(e) => setSocialModal((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSocialModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveSocial}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {saving ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ' : 'Save')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* EXCEL IMPORT PREVIEW MODAL */}
      {importModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setImportModal(null)}
          title={isAr ? `معاينة استيراد التأمينات (استبدال كامل — ${importModal.rows.length} صف)` : `Preview Insurance Excel Import (Replace All — ${importModal.rows.length} rows)`}
          maxWidthClass="sm:max-w-3xl"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-900 font-semibold">
              {isAr
                ? 'تحذير: عند التأكيد سيتم استبدال جميع سجلات التأمينات الاجتماعية الحالية بالصفوف الموجودة في ملف الإكسيل.'
                : 'Warning: Confirming will replace all existing social insurance records with the uploaded rows.'}
            </div>
            <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2 text-start">#</th>
                    <th className="py-2 px-2 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                    <th className="py-2 px-2 text-start">{isAr ? 'الفترة' : 'Period'}</th>
                    <th className="py-2 px-2 text-start">{isAr ? 'الأجر' : 'Wage'}</th>
                    <th className="py-2 px-2 text-start">{isAr ? 'الحالة' : 'Check'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importModal.rows.map((r) => (
                    <tr key={r.idx} className={r.error ? 'bg-rose-50/70' : ''}>
                      <td className="py-1.5 px-2 font-mono">{r.idx}</td>
                      <td className="py-1.5 px-2 font-bold">{r.employeeNameAr} ({r.employeeCode || r.employeeId})</td>
                      <td className="py-1.5 px-2 font-mono" dir="ltr">{r.startDate} → {r.endDate || '∞'}</td>
                      <td className="py-1.5 px-2 font-mono">{fmtMoney(r.insurableWage)}</td>
                      <td className="py-1.5 px-2">
                        {r.error ? (
                          <span className="text-rose-700 font-bold">{r.error}</span>
                        ) : (
                          <span className="text-emerald-700 font-bold">OK</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setImportModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving || importModal.errorCount > 0}
                onClick={confirmInsuranceImport}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {saving
                  ? (isAr ? 'جارٍ الاستبدال...' : 'Replacing...')
                  : (isAr ? `استبدال الكل (${importModal.rows.length})` : `Replace All (${importModal.rows.length})`)}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {/* MEDICAL INSURANCE MODAL */}
      {medicalModal && (
        <ResponsiveModal
          isOpen
          onClose={() => setMedicalModal(null)}
          title={`${isAr ? 'التأمين الطبي — ' : 'Medical Insurance — '}${medicalModal.employeeName}`}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-3 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <label className="flex items-center gap-2 font-bold text-slate-800">
              <input
                type="checkbox"
                checked={medicalModal.enrolled}
                onChange={(e) => setMedicalModal((p) => ({ ...p, enrolled: e.target.checked }))}
              />
              <span>{isAr ? 'مشترك في التأمين الطبي' : 'Enrolled in Medical Insurance'}</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'شركة التأمين' : 'Provider'}</span>
                <input
                  type="text"
                  value={medicalModal.provider}
                  onChange={(e) => setMedicalModal((p) => ({ ...p, provider: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'رقم الوثيقة' : 'Policy #'}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={medicalModal.policyNumber}
                  onChange={(e) => setMedicalModal((p) => ({ ...p, policyNumber: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'رقم البطاقة' : 'Card #'}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={medicalModal.cardNumber}
                  onChange={(e) => setMedicalModal((p) => ({ ...p, cardNumber: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isAr ? 'تاريخ الانتهاء' : 'Expiry Date'}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={medicalModal.expiryDate}
                  onChange={(e) => setMedicalModal((p) => ({ ...p, expiryDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </label>
            </div>
            <textarea
              rows={2}
              placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
              value={medicalModal.notes}
              onChange={(e) => setMedicalModal((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setMedicalModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveMedical}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {saving ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ' : 'Save')}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}
    </div>
  );
}

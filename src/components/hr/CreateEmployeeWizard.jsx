import React, { useState, useMemo } from 'react';
import { doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Save,
  User,
  Building2,
  ListChecks,
  FileText,
  UserCheck,
  HardHat,
  KeyRound,
  Eye,
  EyeOff,
  X,
  Layers,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import { getNextSequentialId, assertDocDoesNotExist } from '../../utils/sequentialId';
import {
  OPERATIONAL_TAGS,
  DEPARTMENT_COLOR_MAP,
  normalizeUserEmails,
  findEmailConflictUser,
} from '../../utils/personnelDirectory';
import {
  detectNonGoogleEmails,
  getDefaultPasswordProvisionEmail,
} from '../../schemas/personnelSchema';
import {
  normalizeHrProfile,
  EMPLOYEE_CATEGORIES,
  HR_PAYMENT_METHODS,
  HR_GENDER_OPTIONS,
  HR_MARITAL_STATUS_OPTIONS,
  HR_MILITARY_STATUS_OPTIONS,
  getEmployeeCategoryMeta,
  formatEmployeeCodeWithCollar,
} from '../../utils/hrHelpers';
import SearchableSelect from '../SearchableSelect';
import PeacockLoader from '../PeacockLoader';
import MultiLoginEmailsEditor from './MultiLoginEmailsEditor';

const STEPS = [
  { id: 1, icon: User, labelAr: 'البيانات الأساسية والوظيفية', labelEn: 'Identity & Employment' },
  { id: 2, icon: ListChecks, labelAr: 'الظهور بالقوائم والدخول', labelEn: 'Dropdown Visibility & Access' },
  { id: 3, icon: FileText, labelAr: 'المستندات والبنك والتأمين', labelEn: 'Docs, Bank & Insurance' },
];

export default function CreateEmployeeWizard({
  allEmployees = [],
  departments = [],
  users = [],
  currentUser = {},
  permissions = null,
  isAr = true,
  onCancel,
  onCreated,
}) {
  const { showAlert, toast } = useNotification();
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const deptById = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.id, d])),
    [departments]
  );

  const suggestedBaseCode = useMemo(
    () => getNextSequentialId(allEmployees, { prefix: 'EMP-', field: ['employeeCode', 'id'], pad: 3 }),
    [allEmployees]
  );

  const [step, setStep] = useState(1);
  const [isSaving, setIsSaving] = useState(false);
  const [showPwd, setShowPwd] = useState(false);

  const [form, setForm] = useState(() => {
    const initialHr = normalizeHrProfile({});
    return {
      employeeCode: formatEmployeeCodeWithCollar(suggestedBaseCode, initialHr.employeeCategory),
      nameAr: '',
      nameEn: '',
      phone: '',
      departmentIds: [],
      managerIds: [],
      operationalTags: [],
      isSystemUser: false,
      email: '',
      secondaryEmail: '',
      loginEmails: [],
      role: 'standard',
      initialPassword: '',
      passwordTargetEmail: '',
      status: 'active',
      hrProfile: initialHr,
    };
  });

  const activeCategoryMeta = getEmployeeCategoryMeta(form.hrProfile.employeeCategory);
  const computedCode = formatEmployeeCodeWithCollar(
    form.employeeCode || suggestedBaseCode,
    form.hrProfile.employeeCategory
  );

  const activeManagersPool = useMemo(
    () => allEmployees.filter((e) => e.status !== 'inactive' && e.isActive !== false),
    [allEmployees]
  );

  const managerOptions = useMemo(
    () =>
      activeManagersPool
        .filter((m) => !(form.managerIds || []).includes(m.id))
        .map((m) => ({
          value: m.id,
          label: isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr,
          sublabel: [m.jobTitle, m.employeeCode].filter(Boolean).join(' · '),
        })),
    [activeManagersPool, form.managerIds, isAr]
  );

  const detectedNonGoogleEmails = useMemo(
    () =>
      detectNonGoogleEmails({
        email: form.email,
        secondaryEmail: form.secondaryEmail,
        loginEmails: form.loginEmails,
      }),
    [form.email, form.secondaryEmail, form.loginEmails]
  );

  // Strictly required Step 1 validation
  const missingStep1Fields = useMemo(() => {
    const missing = [];
    if (!form.nameAr.trim()) missing.push(isAr ? 'الاسم بالعربية' : 'Arabic Name');
    if (!form.hrProfile.nationalId.trim()) missing.push(isAr ? 'الرقم القومي' : 'National ID');
    if (!form.phone.trim()) missing.push(isAr ? 'رقم الهاتف' : 'Phone');
    if (!Array.isArray(form.departmentIds) || form.departmentIds.length === 0) {
      missing.push(isAr ? 'القسم' : 'Department');
    }
    if (!String(form.hrProfile.joinDate || '').trim()) missing.push(isAr ? 'تاريخ الالتحاق' : 'Join Date');
    return missing;
  }, [form, isAr]);

  const canSave = missingStep1Fields.length === 0;

  const toggleDept = (deptId) => {
    setForm((prev) => {
      const exists = prev.departmentIds.includes(deptId);
      return {
        ...prev,
        departmentIds: exists
          ? prev.departmentIds.filter((id) => id !== deptId)
          : [...prev.departmentIds, deptId],
      };
    });
  };

  const toggleTag = (tagId) => {
    setForm((prev) => {
      const exists = prev.operationalTags.includes(tagId);
      return {
        ...prev,
        operationalTags: exists
          ? prev.operationalTags.filter((t) => t !== tagId)
          : [...prev.operationalTags, tagId],
      };
    });
  };

  const handleSave = async () => {
    if (!canSave) {
      showAlert({
        variant: 'warning',
        title: isAr ? 'بيانات أساسية ناقصة' : 'Missing Required Fields',
        message: isAr
          ? `يرجى استكمال: ${missingStep1Fields.join('، ')}`
          : `Please complete: ${missingStep1Fields.join(', ')}`,
      });
      setStep(1);
      return;
    }

    let normalizedEmails;
    try {
      normalizedEmails = normalizeUserEmails({
        email: form.email,
        secondaryEmail: form.secondaryEmail,
        loginEmails: form.loginEmails,
      });
    } catch (emailErr) {
      showAlert({ variant: 'error', message: emailErr.message });
      setStep(2);
      return;
    }

    const isSys = Boolean(form.isSystemUser);
    if (isSys && normalizedEmails.loginEmails.length === 0) {
      showAlert({
        variant: 'warning',
        message: isAr
          ? 'يرجى إدخال بريد إلكتروني واحد على الأقل لتفعيل دخول مستخدم النظام.'
          : 'Enter at least one email address to enable system login.',
      });
      setStep(2);
      return;
    }

    const trimmedInitPwd = String(form.initialPassword || '').trim();
    if (isSys && trimmedInitPwd.length > 0 && trimmedInitPwd.length < 6) {
      showAlert({
        variant: 'warning',
        message: isAr ? 'كلمة المرور الأولية لا تقل عن 6 أحرف.' : 'Initial password must be at least 6 characters.',
      });
      setStep(2);
      return;
    }

    const empId = computedCode.trim().toUpperCase();
    const linkedUid = isSys ? getNextSequentialId(users, { prefix: 'USR-', field: ['id'], pad: 3 }) : null;

    const conflictUser = findEmailConflictUser(users, normalizedEmails.loginEmails, linkedUid || '', empId);
    if (conflictUser) {
      showAlert({
        variant: 'error',
        message: isAr
          ? `البريد الإلكتروني مستخدم بالفعل لحساب (${conflictUser.nameAr || conflictUser.name || conflictUser.id}).`
          : `Email is already used by (${conflictUser.name || conflictUser.nameAr || conflictUser.id}).`,
      });
      setStep(2);
      return;
    }

    setIsSaving(true);
    try {
      await assertDocDoesNotExist(db, 'employees', empId, {
        isAr,
        labelAr: 'موظف',
        labelEn: 'employee',
      });

      const selectedDepts = form.departmentIds.map((id) => deptById[id]).filter(Boolean);
      const primaryDept = selectedDepts[0] || null;
      const joinedDeptNamesAr = selectedDepts.map((d) => d.nameAr).filter(Boolean).join(' + ');
      const isAdminRole = form.role === 'general_admin';
      const cleanHr = normalizeHrProfile({ hrProfile: form.hrProfile });

      const batch = writeBatch(db);
      const empPayload = {
        id: empId,
        employeeCode: empId,
        nameAr: form.nameAr.trim(),
        nameEn: form.nameEn.trim() || form.nameAr.trim(),
        phone: form.phone.trim(),
        email: normalizedEmails.primaryEmail,
        secondaryEmail: normalizedEmails.secondaryEmail,
        loginEmails: normalizedEmails.loginEmails,
        departmentId: primaryDept?.id || '',
        departmentIds: form.departmentIds,
        departmentNameAr: joinedDeptNamesAr,
        managerIds: form.managerIds,
        managerId: form.managerIds[0] || '',
        employeeCategory: cleanHr.employeeCategory,
        jobTitle: cleanHr.jobTitle,
        operationalTags: form.operationalTags,
        isSystemUser: isSys,
        linkedUserId: linkedUid,
        role: isAdminRole ? 'general_admin' : 'standard',
        isGeneralAdmin: isSys && isAdminRole,
        status: form.status,
        hrProfile: cleanHr,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      batch.set(doc(db, 'employees', empId), empPayload);

      if (isSys && linkedUid) {
        batch.set(doc(db, 'users', linkedUid), {
          id: linkedUid,
          employeeId: empId,
          nameAr: empPayload.nameAr,
          name: empPayload.nameEn,
          email: normalizedEmails.primaryEmail,
          secondaryEmail: normalizedEmails.secondaryEmail,
          loginEmails: normalizedEmails.loginEmails,
          phone: empPayload.phone,
          departmentId: empPayload.departmentId,
          departmentIds: empPayload.departmentIds,
          department: empPayload.departmentNameAr,
          jobTitle: empPayload.jobTitle,
          role: isAdminRole ? 'general_admin' : 'standard',
          isGeneralAdmin: isAdminRole,
          status: 'active',
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (isSys && linkedUid && trimmedInitPwd.length >= 6 && isGeneralAdmin) {
        const defaultTarget = getDefaultPasswordProvisionEmail({
          email: normalizedEmails.primaryEmail,
          secondaryEmail: normalizedEmails.secondaryEmail,
        });
        const resolvedPwdEmail =
          form.passwordTargetEmail && detectedNonGoogleEmails.includes(form.passwordTargetEmail)
            ? form.passwordTargetEmail
            : detectedNonGoogleEmails[0] || defaultTarget;
        if (resolvedPwdEmail) {
          try {
            const provisionFn = httpsCallable(functions, 'createEmployeeAuthAccount');
            await provisionFn({
              email: resolvedPwdEmail,
              password: trimmedInitPwd,
              userId: linkedUid,
            });
          } catch (pwdErr) {
            console.warn('Password provisioning notice:', pwdErr?.message);
          }
        }
      }

      toast.success(isAr ? `تم إضافة الموظف ${empPayload.nameAr} بنجاح` : `Added ${empPayload.nameEn}`);
      onCreated?.(empId);
    } catch (err) {
      console.error('Failed creating employee:', err);
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر حفظ سجل الموظف.' : 'Failed to create employee.'),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full p-4 sm:p-6 max-w-6xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          <span>{isAr ? 'إلغاء والعودة' : 'Cancel & Back'}</span>
        </button>

        <div className="flex items-center gap-2">
          {!canSave && (
            <span className="text-[11px] font-bold text-amber-700 hidden sm:inline">
              {isAr ? `مطلوب: ${missingStep1Fields.join('، ')}` : `Required: ${missingStep1Fields.join(', ')}`}
            </span>
          )}
          <button
            type="button"
            disabled={isSaving || !canSave}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold cursor-pointer"
          >
            {isSaving ? <PeacockLoader size="xxs" variant="white" inline /> : <Save className="w-3.5 h-3.5" />}
            <span>{isAr ? 'حفظ الموظف' : 'Save Employee'}</span>
          </button>
        </div>
      </div>

      {/* Stepper */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 grid grid-cols-3 gap-2">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const active = step === s.id;
          const done = step > s.id || (s.id === 1 && canSave);
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                active
                  ? 'bg-brand-50 border-brand-300 text-brand-800'
                  : done
                    ? 'bg-emerald-50/60 border-emerald-200 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${
                  active
                    ? 'bg-brand-600 text-white'
                    : done
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}
              >
                {done && !active ? <Check className="w-3.5 h-3.5" /> : s.id}
              </span>
              <Icon className="w-3.5 h-3.5 hidden sm:inline shrink-0" />
              <span className="truncate">{isAr ? s.labelAr : s.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Step Content */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5 text-xs">
        {/* STEP 1: IDENTITY & EMPLOYMENT */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <div>
                <div className="font-black text-slate-900">
                  {isAr ? 'تصنيف الموظف (ياقة بيضاء EMP / ياقة زرقاء WOR)' : 'Collar Type (White Collar EMP / Blue Collar WOR)'}
                </div>
                <div className="text-[11px] font-medium text-slate-500">
                  {isAr
                    ? 'يحدد بادئة الكود الوظيفي (EMP / WOR) ويُستخدم لاحقاً في حساب الإضافي واللوائح.'
                    : 'Sets the Employee Code prefix (EMP / WOR) and drives overtime/policy rules.'}
                </div>
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-extrabold">
                {EMPLOYEE_CATEGORIES.map((cat) => {
                  const active = form.hrProfile.employeeCategory === cat.value;
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          employeeCode: formatEmployeeCodeWithCollar(p.employeeCode || suggestedBaseCode, cat.value),
                          hrProfile: { ...p.hrProfile, employeeCategory: cat.value },
                        }))
                      }
                      className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer ${
                        active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? cat.labelAr : cat.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الاسم الكامل (عربي)' : 'Full Name (Arabic)'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={form.nameAr}
                  onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
                  placeholder={isAr ? 'مثال: أحمد محمود علي' : 'Arabic full name'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الاسم الكامل (إنجليزي)' : 'Full Name (English)'}
                </label>
                <input
                  type="text"
                  value={form.nameEn}
                  onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                  placeholder="English full name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الكود الوظيفي (تلقائي — غير قابل للتعديل)' : 'Employee Code (Auto — Read-only)'}
                </label>
                <div
                  dir="ltr"
                  className={`w-full px-3 py-2 border rounded-xl font-mono font-extrabold flex items-center justify-between ${activeCategoryMeta.codeClass}`}
                >
                  <span>{computedCode}</span>
                  <span className="text-[10px] font-bold opacity-75">
                    {isAr ? activeCategoryMeta.shortAr : activeCategoryMeta.shortEn}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الرقم القومي' : 'National ID'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.hrProfile.nationalId}
                  onChange={(e) => setForm({ ...form, hrProfile: { ...form.hrProfile, nationalId: e.target.value } })}
                  placeholder="29001011234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'رقم الهاتف' : 'Phone Number'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="01001234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'تاريخ الالتحاق بالعمل' : 'Join Date'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={form.hrProfile.joinDate}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      hrProfile: { ...form.hrProfile, joinDate: e.target.value, hireDate: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المسمى الوظيفي' : 'Job Title'}</label>
                <input
                  type="text"
                  value={form.hrProfile.jobTitle}
                  onChange={(e) => setForm({ ...form, hrProfile: { ...form.hrProfile, jobTitle: e.target.value } })}
                  placeholder={isAr ? 'سائق / فني خط / محاسب...' : 'Driver / Operator / Accountant...'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نوع التعاقد' : 'Contract Type'}</label>
                <select
                  value={form.hrProfile.contractType || 'full_time'}
                  onChange={(e) => setForm({ ...form, hrProfile: { ...form.hrProfile, contractType: e.target.value } })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold bg-white cursor-pointer"
                >
                  <option value="full_time">{isAr ? 'دوام كامل' : 'Full Time'}</option>
                  <option value="part_time">{isAr ? 'دوام جزئي' : 'Part Time'}</option>
                  <option value="contract">{isAr ? 'عقد محدد المدة' : 'Fixed-Term Contract'}</option>
                  <option value="daily">{isAr ? 'يومية / مؤقت' : 'Daily / Temporary'}</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الوردية' : 'Shift'}</label>
                <input
                  type="text"
                  value={form.hrProfile.shiftType}
                  onChange={(e) => setForm({ ...form, hrProfile: { ...form.hrProfile, shiftType: e.target.value } })}
                  placeholder={isAr ? 'صباحية / مسائية' : 'Morning / Night'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            {/* Departments Multi-Select */}
            <div className="space-y-1.5">
              <label className="block font-bold text-slate-700">
                {isAr ? 'الأقسام / الإدارات (اختر قسم واحد على الأقل)' : 'Department(s) (select at least 1)'}{' '}
                <span className="text-rose-500">*</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {departments.map((dept) => {
                  const selected = form.departmentIds.includes(dept.id);
                  const theme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
                  return (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => toggleDept(dept.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        selected ? `${theme.badge} ring-2 ring-brand-500` : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>{isAr ? dept.nameAr : dept.nameEn || dept.nameAr}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Direct Managers (Optional, Multi-Manager) */}
            <div className="space-y-1.5">
              <label className="block font-bold text-slate-700">
                {isAr ? 'المديرون المباشرون (اختياري)' : 'Direct Manager(s) (optional)'}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {form.managerIds.map((mid) => {
                  const m = activeManagersPool.find((x) => x.id === mid);
                  return (
                    <span
                      key={mid}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold"
                    >
                      {form.managerIds.length > 1 && <Layers className="w-3 h-3" />}
                      <span>{m ? (isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr) : mid}</span>
                      <button
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, managerIds: p.managerIds.filter((id) => id !== mid) }))}
                        className="text-indigo-400 hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
                {managerOptions.length > 0 && (
                  <div className="w-60">
                    <SearchableSelect
                      value=""
                      onChange={(val) => {
                        if (val && !form.managerIds.includes(val)) {
                          setForm((p) => ({ ...p, managerIds: [...p.managerIds, val] }));
                        }
                      }}
                      options={managerOptions}
                      placeholder={isAr ? '+ إضافة مدير مباشر...' : '+ Add direct manager...'}
                      isAr={isAr}
                      allowWrap={true}
                    />
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الوصف الوظيفي' : 'Job Description'}</label>
              <textarea
                rows={2}
                value={form.hrProfile.jobDescription}
                onChange={(e) => setForm({ ...form, hrProfile: { ...form.hrProfile, jobDescription: e.target.value } })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl resize-y"
              />
            </div>
          </div>
        )}

        {/* STEP 2: DROPDOWN VISIBILITY & SYSTEM ACCESS */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    {isAr ? 'أين يظهر اسم الموظف داخل قوائم النظام؟' : 'Where should this employee appear in app dropdowns?'}
                  </h4>
                  <p className="text-[11px] font-medium text-slate-500">
                    {isAr
                      ? 'حدد الأدوار التشغيلية ليظهر اسم الموظف/العامل تلقائياً في القوائم المنسدلة المرتبطة بها.'
                      : 'Check the operational roles so this employee automatically appears in the linked ERP dropdown lists.'}
                  </p>
                </div>
                <div className="flex gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, operationalTags: OPERATIONAL_TAGS.map((t) => t.id) }))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, operationalTags: [] }))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    {isAr ? 'مسح الكل' : 'Clear'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {OPERATIONAL_TAGS.map((tag) => {
                  const checked = form.operationalTags.includes(tag.id);
                  return (
                    <label
                      key={tag.id}
                      className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer transition ${
                        checked
                          ? 'bg-brand-50/60 border-brand-400 ring-1 ring-brand-200'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTag(tag.id)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <div className="font-extrabold text-slate-900">
                          {isAr ? tag.labelAr : tag.labelEn}
                        </div>
                        <div className="text-[10px] font-semibold text-slate-500 mt-0.5 leading-snug">
                          {isAr ? tag.usedInAr : tag.usedInEn}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* System Access Toggle */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <label className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 bg-slate-50 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  {form.isSystemUser ? (
                    <UserCheck className="w-5 h-5 text-emerald-600" />
                  ) : (
                    <HardHat className="w-5 h-5 text-slate-500" />
                  )}
                  <div>
                    <div className="font-black text-slate-900">
                      {isAr ? 'مستخدم للنظام (يمتلك حساب دخول)' : 'System User (can log into the ERP)'}
                    </div>
                    <div className="text-[11px] font-medium text-slate-500">
                      {isAr
                        ? 'اتركه غير مفعّل للعمالة والسائقين الذين لا يحتاجون الدخول للنظام.'
                        : 'Leave unchecked for workers/drivers who do not need ERP login access.'}
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.isSystemUser}
                  onChange={(e) => setForm({ ...form, isSystemUser: e.target.checked })}
                  className="w-4 h-4"
                />
              </label>

              {form.isSystemUser && (
                <div className="space-y-3 p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40">
                  <MultiLoginEmailsEditor
                    emails={form.loginEmails}
                    onChange={(nextList) =>
                      setForm((prev) => ({
                        ...prev,
                        loginEmails: nextList,
                        email: nextList[0] || '',
                        secondaryEmail: nextList[1] || '',
                      }))
                    }
                    isAr={isAr}
                  />
                  <div className="max-w-xs">
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نوع الحساب' : 'Role'}</label>
                    <select
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold cursor-pointer"
                    >
                      <option value="standard">{isAr ? 'مستخدم قياسي (يرث صلاحيات القسم)' : 'Standard User'}</option>
                      <option value="general_admin">{isAr ? 'مدير عام' : 'General Admin'}</option>
                    </select>
                  </div>

                  {isGeneralAdmin && detectedNonGoogleEmails.length > 0 && (
                    <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-3 pt-2 border-t border-emerald-200/70">
                      <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
                      <div className="relative flex-1 min-w-[200px] max-w-xs">
                        <input
                          type={showPwd ? 'text' : 'password'}
                          dir="ltr"
                          value={form.initialPassword}
                          onChange={(e) => setForm({ ...form, initialPassword: e.target.value })}
                          placeholder={isAr ? 'كلمة مرور أولية (اختياري، ≥6 أحرف)' : 'Initial password (optional, min 6)'}
                          className="w-full ps-3 pe-8 py-1.5 bg-white border border-amber-300 rounded-xl font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPwd((v) => !v)}
                          className="p-1 text-slate-400 hover:text-slate-700 absolute end-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                        >
                          {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: PERSONAL, EMERGENCY, BANK & MEDICAL (No nested tabs inside wizard!) */}
        {step === 3 && (
          <div className="space-y-5">
            <div className="space-y-3">
              <h4 className="font-black text-slate-900">
                {isAr ? 'البيانات الشخصية وبيانات الطوارئ (اختياري)' : 'Personal & Emergency Details (optional)'}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الميلاد' : 'Date of Birth'}</label>
                  <input type="date" dir="ltr" value={form.hrProfile.dateOfBirth || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, dateOfBirth: e.target.value } }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'النوع' : 'Gender'}</label>
                  <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-bold gap-1">
                    {HR_GENDER_OPTIONS.map((opt) => {
                      const active = form.hrProfile.gender === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, gender: active ? '' : opt.value } }))}
                          className={`flex-1 py-1.5 rounded-lg transition cursor-pointer ${
                            active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-white'
                          }`}
                        >
                          {isAr ? opt.labelAr : opt.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الحالة الاجتماعية' : 'Marital Status'}</label>
                  <div className="inline-flex flex-wrap w-full rounded-xl border border-slate-200 bg-slate-50 p-1 text-[11px] font-bold gap-1">
                    {HR_MARITAL_STATUS_OPTIONS.map((opt) => {
                      const active = form.hrProfile.maritalStatus === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, maritalStatus: active ? '' : opt.value } }))}
                          className={`flex-1 px-2 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap ${
                            active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-white'
                          }`}
                        >
                          {isAr ? opt.labelAr : opt.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الموقف التجنيدي' : 'Military Status'}</label>
                  <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-bold gap-1">
                    {HR_MILITARY_STATUS_OPTIONS.map((opt) => {
                      const active = form.hrProfile.militaryStatus === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, militaryStatus: active ? '' : opt.value } }))}
                          className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap ${
                            active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-white'
                          }`}
                        >
                          {isAr ? opt.labelAr : opt.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <input type="text" placeholder={isAr ? 'هاتف إضافي' : 'Secondary Phone'} dir="ltr" value={form.hrProfile.secondaryPhone || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, secondaryPhone: e.target.value } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                <input type="text" placeholder={isAr ? 'المدينة / المنطقة' : 'City / Area'} value={form.hrProfile.cityArea || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, cityArea: e.target.value } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                <input type="text" placeholder={isAr ? 'المؤهل الدراسي' : 'Education'} value={form.hrProfile.education || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, education: e.target.value } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                <input type="text" placeholder={isAr ? 'العنوان التفصيلي' : 'Home Address'} value={form.hrProfile.homeAddress || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, homeAddress: e.target.value } }))} className="sm:col-span-2 lg:col-span-3 px-3 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input type="text" placeholder={isAr ? 'اسم شخص الطوارئ' : 'Emergency Contact Name'} value={form.hrProfile.emergencyContact?.name || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, emergencyContact: { ...(p.hrProfile.emergencyContact || {}), name: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                <input type="text" placeholder={isAr ? 'صلة القرابة' : 'Relationship'} value={form.hrProfile.emergencyContact?.relationship || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, emergencyContact: { ...(p.hrProfile.emergencyContact || {}), relationship: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                <input type="text" dir="ltr" placeholder={isAr ? 'هاتف الطوارئ' : 'Emergency Phone'} value={form.hrProfile.emergencyContact?.phone || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, emergencyContact: { ...(p.hrProfile.emergencyContact || {}), phone: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h4 className="font-black text-slate-900">{isAr ? 'طريقة صرف الراتب والبيانات البنكية' : 'Payment Method & Bank Account'}</h4>
              <select value={form.hrProfile.paymentMethod || 'cash'} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, paymentMethod: e.target.value } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white cursor-pointer">
                {HR_PAYMENT_METHODS.map((pm) => (
                  <option key={pm.value} value={pm.value}>{isAr ? pm.labelAr : pm.labelEn}</option>
                ))}
              </select>
              {form.hrProfile.paymentMethod === 'bank_transfer' && (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    {isAr
                      ? 'تُستكمل بيانات الحساب فقط إذا كان للموظف حساب في بنك QNB (شريك صرف الرواتب).'
                      : 'Bank details are only required if the employee has an account at QNB (payroll partner).'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <input type="text" placeholder={isAr ? 'اسم البنك (QNB)' : 'Bank Name (QNB)'} value={form.hrProfile.bankAccount?.bankName || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), bankName: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input type="text" placeholder={isAr ? 'الفرع (QNB)' : 'Branch (QNB)'} value={form.hrProfile.bankAccount?.branch || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), branch: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input type="text" placeholder={isAr ? 'اسم صاحب الحساب' : 'Account Holder'} value={form.hrProfile.bankAccount?.accountHolderName || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), accountHolderName: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input type="text" dir="ltr" placeholder={isAr ? 'رقم الحساب' : 'Account Number'} value={form.hrProfile.bankAccount?.accountNumber || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), accountNumber: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                    <input type="text" dir="ltr" placeholder="IBAN" value={form.hrProfile.bankAccount?.iban || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), iban: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                    <input type="text" dir="ltr" placeholder="Customer ID" value={form.hrProfile.bankAccount?.customerId || ''} onChange={(e) => setForm((p) => ({ ...p, hrProfile: { ...p.hrProfile, bankAccount: { ...(p.hrProfile.bankAccount || {}), customerId: e.target.value } } }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                  </div>
                </div>
              )}
              <p className="text-[11px] text-slate-500 font-medium">
                {isAr
                  ? 'يمكنك رفع المستندات والصور مباشرة بعد الحفظ من صفحة ملف الموظف الكاملة.'
                  : 'You can upload documents and attachments right after saving inside the full Employee Profile.'}
              </p>
            </div>
          </div>
        )}

        {/* Step Navigation Footer */}
        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-bold cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5 ltr:rotate-180" />
            <span>{isAr ? 'السابق' : 'Previous'}</span>
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(3, s + 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
            >
              <span>{isAr ? 'التالي' : 'Next'}</span>
              <ArrowLeft className="w-3.5 h-3.5 ltr:rotate-180" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isSaving || !canSave}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-extrabold cursor-pointer"
            >
              {isSaving ? <PeacockLoader size="xxs" variant="white" inline /> : <Save className="w-3.5 h-3.5" />}
              <span>{isAr ? 'حفظ الموظف الآن' : 'Save Employee'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

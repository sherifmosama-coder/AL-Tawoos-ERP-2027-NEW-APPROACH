import React, { useState, useEffect, useMemo } from 'react';
import HrNumberInput from './HrNumberInput';
import { createPortal } from 'react-dom';
import { doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  ArrowLeft,
  Save,
  Briefcase,
  ListChecks,
  User,
  FileText,
  Landmark,
  Building2,
  X,
  Layers,
  UserCheck,
  HardHat,
  KeyRound,
  Eye,
  EyeOff,
  Award,
  Plus,
  Trash2,
  Calendar,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  HeartPulse,
  Printer,
} from 'lucide-react';
import { db, functions, fileToDataUrl, openBase64Document } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import SearchableSelect from '../SearchableSelect';
import SplitUploadQrButton from '../SplitUploadQrButton';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import MultiLoginEmailsEditor from './MultiLoginEmailsEditor';
import OnboardingFormPrintSlip from './OnboardingFormPrintSlip';
import {
  OPERATIONAL_TAGS,
  DEPARTMENT_COLOR_MAP,
  getRecordDepartmentIds,
  normalizeUserEmails,
  findEmailConflictUser,
} from '../../utils/personnelDirectory';
import { detectNonGoogleEmails, getDefaultPasswordProvisionEmail } from '../../schemas/personnelSchema';
import {
  EMPLOYEE_CATEGORIES,
  getEmployeeCategoryMeta,
  formatEmployeeCodeWithCollar,
  HR_DOCUMENT_TYPES,
  HR_DOCUMENT_TYPES_MAP,
  HR_PAYMENT_METHODS,
  HR_GENDER_OPTIONS,
  HR_MARITAL_STATUS_OPTIONS,
  HR_MILITARY_STATUS_OPTIONS,
  normalizeHrProfile,
  getEmployeeManagerIds,
  deriveEmploymentStatus,
  evaluateDocumentExpiry,
  getTodayIsoDate,
} from '../../utils/hrHelpers';

function DocStatusBadge({ docItem, isAr }) {
  const { status, daysRemaining } = evaluateDocumentExpiry(docItem);
  if (status === 'expired') {
    return (
      <span
        title={isAr ? `منتهي منذ ${Math.abs(daysRemaining)} يوم` : `Expired ${Math.abs(daysRemaining)}d ago`}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-extrabold whitespace-nowrap"
      >
        <AlertTriangle className="w-3 h-3" />
        {isAr ? 'منتهي' : 'Expired'}
      </span>
    );
  }
  if (status === 'expiring_soon') {
    return (
      <span
        title={isAr ? `ينتهي خلال ${daysRemaining} يوم` : `Expires in ${daysRemaining}d`}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-extrabold whitespace-nowrap"
      >
        <Clock className="w-3 h-3" />
        {isAr ? 'قريب الانتهاء' : 'Expiring Soon'}
      </span>
    );
  }
  if (status === 'valid') {
    return (
      <span
        title={isAr ? `ساري (${daysRemaining} يوم متبقية)` : `Valid (${daysRemaining}d remaining)`}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-extrabold whitespace-nowrap"
      >
        <CheckCircle2 className="w-3 h-3" />
        {isAr ? 'ساري' : 'Valid'}
      </span>
    );
  }
  return (
    <span
      title={isAr ? 'بدون تاريخ انتهاء محدد' : 'No expiry date set'}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-500 text-[10px] font-bold whitespace-nowrap"
    >
      {isAr ? 'دائم' : 'No Expiry'}
    </span>
  );
}

/**
 * Full-page 5-tab Employee Editor / Profile View.
 * Replaces the cramped Edit Modal with clean top-level FolderTabs immediately under the header.
 */
export default function EmployeeFullEditor({
  employee,
  allEmployees = [],
  departments = [],
  users = [],
  currentUser = {},
  permissions = null,
  isAr = true,
  canEdit = true,
  onBack,
}) {
  const { showAlert, toast } = useNotification();
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const checkAction = (key, fallback = true) => {
    if (isGeneralAdmin) return true;
    const val = permissions?.actions?.[`employees.${key}`];
    return val !== undefined ? val === true : fallback;
  };

  const canManageDocs = canEdit && checkAction('canManageDocuments', true);
  const canViewBank = checkAction('canViewBankDetails', false);
  const canEditBank = canEdit && checkAction('canEditBankDetails', false);
  const canViewMedical = checkAction('canViewMedicalInsurance', true);
  const canEditMedical = canEdit && checkAction('canEditMedicalInsurance', true);

  const deptById = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.id, d])),
    [departments]
  );

  const buildInitialForm = (emp) => {
    const email1 = emp?.email || (Array.isArray(emp?.loginEmails) ? emp.loginEmails[0] : '') || '';
    const email2 = emp?.secondaryEmail || (Array.isArray(emp?.loginEmails) ? emp.loginEmails[1] : '') || '';
    const mergedEmails = Array.from(
      new Set(
        [email1, email2, ...(Array.isArray(emp?.loginEmails) ? emp.loginEmails : [])]
          .map((x) => String(x || '').trim().toLowerCase())
          .filter(Boolean)
      )
    );
    return {
      employeeCode: emp?.employeeCode || emp?.id || '',
      nameAr: emp?.nameAr || '',
      nameEn: emp?.nameEn || '',
      phone: emp?.phone || '',
      departmentIds: getRecordDepartmentIds(emp, departments),
      managerIds: getEmployeeManagerIds(emp),
      operationalTags: Array.isArray(emp?.operationalTags) ? emp.operationalTags : [],
      isSystemUser: Boolean(emp?.isSystemUser),
      linkedUserId: emp?.linkedUserId || '',
      loginEmails: mergedEmails,
      role: emp?.isGeneralAdmin || emp?.role === 'general_admin' ? 'general_admin' : 'standard',
      initialPassword: '',
      passwordTargetEmail: '',
      status: emp?.status === 'inactive' ? 'inactive' : 'active',
      hrProfile: normalizeHrProfile(emp),
    };
  };

  const [activeTab, setActiveTab] = useState('basic');
  const [form, setForm] = useState(() => buildInitialForm(employee));
  const [isSaving, setIsSaving] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [uploadingDocId, setUploadingDocId] = useState('');
  const [newDocType, setNewDocType] = useState('national_id');
  const [customDocLabel, setCustomDocLabel] = useState('');
  const [promoDraft, setPromoDraft] = useState({
    date: getTodayIsoDate(),
    fromTitle: '',
    toTitle: '',
    notes: '',
  });
  const [showPrintSlip, setShowPrintSlip] = useState(false);

  useEffect(() => {
    setForm(buildInitialForm(employee));
  }, [employee?.id]);

  const activeManagersPool = useMemo(
    () => allEmployees.filter((e) => e.id !== employee?.id && e.status !== 'inactive' && e.isActive !== false),
    [allEmployees, employee?.id]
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
    () => detectNonGoogleEmails({ loginEmails: form.loginEmails }),
    [form.loginEmails]
  );

  const derivedStatus = deriveEmploymentStatus({
    joinDate: form.hrProfile.joinDate || form.hrProfile.hireDate,
    terminationDate: form.hrProfile.terminationDate,
    statusOverride: form.hrProfile.statusOverride || 'auto',
    legacyStatus: form.status,
  });

  const updateHr = (patch) => {
    setForm((prev) => ({
      ...prev,
      hrProfile: { ...prev.hrProfile, ...patch },
    }));
  };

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

  const handleAddPromotion = () => {
    if (!promoDraft.toTitle.trim()) {
      showAlert({
        variant: 'warning',
        message: isAr ? 'يرجى إدخال المسمى الوظيفي الجديد.' : 'Please enter the new job title.',
      });
      return;
    }
    const nextPromo = {
      id: `PRM-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      date: promoDraft.date || getTodayIsoDate(),
      fromTitle: promoDraft.fromTitle.trim() || form.hrProfile.jobTitle || '',
      toTitle: promoDraft.toTitle.trim(),
      notes: promoDraft.notes.trim(),
    };
    updateHr({
      jobTitle: nextPromo.toTitle,
      promotions: [nextPromo, ...(form.hrProfile.promotions || [])],
    });
    setPromoDraft({ date: getTodayIsoDate(), fromTitle: nextPromo.toTitle, toTitle: '', notes: '' });
  };

  const handleAddDoc = () => {
    const meta = HR_DOCUMENT_TYPES_MAP[newDocType] || HR_DOCUMENT_TYPES_MAP.other;
    const isCustom = meta.id === 'other';
    const trimmedCustom = customDocLabel.trim();
    if (isCustom && !trimmedCustom) {
      showAlert({
        variant: 'warning',
        message: isAr ? 'يرجى كتابة اسم المستند المخصص.' : 'Please enter a custom label for the document.',
      });
      return;
    }
    const nextDoc = {
      id: `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: meta.id,
      labelAr: isCustom ? trimmedCustom : meta.labelAr,
      labelEn: isCustom ? trimmedCustom : meta.labelEn,
      docNumber: '',
      issueDate: '',
      expiryDate: '',
      requiresRenewal: meta.defaultRequiresRenewal,
      alertDaysBefore: meta.defaultAlertDays,
      fileDataUrl: '',
      fileName: '',
      uploadedAt: '',
      notes: '',
    };
    updateHr({ documents: [...(form.hrProfile.documents || []), nextDoc] });
    if (isCustom) setCustomDocLabel('');
  };

  const handleUploadDoc = async (docId, file) => {
    if (!file) return;
    setUploadingDocId(docId);
    try {
      const dataUrl = await fileToDataUrl(file);
      updateHr({
        documents: (form.hrProfile.documents || []).map((d) =>
          d.id === docId
            ? { ...d, fileDataUrl: dataUrl, fileName: file.name || 'document', uploadedAt: new Date().toISOString() }
            : d
        ),
      });
    } catch (err) {
      console.error('HR doc upload error:', err);
      showAlert({ variant: 'error', message: isAr ? 'تعذر ضغط أو رفع الملف.' : 'Failed to upload file.' });
    } finally {
      setUploadingDocId('');
    }
  };

  const handleSave = async () => {
    if (!canEdit || !employee?.id) return;
    if (!form.nameAr.trim()) {
      showAlert({ variant: 'warning', message: isAr ? 'الاسم بالعربية مطلوب.' : 'Arabic name is required.' });
      setActiveTab('basic');
      return;
    }

    let normalizedEmails;
    try {
      normalizedEmails = normalizeUserEmails({ loginEmails: form.loginEmails });
    } catch (err) {
      showAlert({ variant: 'error', message: err.message });
      setActiveTab('access');
      return;
    }

    const isSys = Boolean(form.isSystemUser);
    if (isSys && normalizedEmails.loginEmails.length === 0) {
      showAlert({
        variant: 'warning',
        message: isAr
          ? 'يرجى إضافة بريد إلكتروني واحد على الأقل لتفعيل دخول النظام.'
          : 'Add at least one login email to enable system access.',
      });
      setActiveTab('access');
      return;
    }

    const linkedUid = isSys ? form.linkedUserId || `USR-${Date.now()}` : form.linkedUserId || null;
    const conflictUser = findEmailConflictUser(users, normalizedEmails.loginEmails, linkedUid || '', employee.id);
    if (conflictUser) {
      showAlert({
        variant: 'error',
        message: isAr
          ? `البريد الإلكتروني مستخدم بالفعل لحساب (${conflictUser.nameAr || conflictUser.name || conflictUser.id}).`
          : `Email is already linked to (${conflictUser.name || conflictUser.nameAr || conflictUser.id}).`,
      });
      setActiveTab('access');
      return;
    }

    setIsSaving(true);
    try {
      const selectedDepts = form.departmentIds.map((id) => deptById[id]).filter(Boolean);
      const primaryDept = selectedDepts[0] || null;
      const joinedDeptNamesAr = selectedDepts.map((d) => d.nameAr).filter(Boolean).join(' + ');
      const isAdminRole = form.role === 'general_admin';
      const cleanHr = normalizeHrProfile({ hrProfile: form.hrProfile });

      const empPayload = {
        id: employee.id,
        employeeCode: displayCode,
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
        status: derivedStatus.status,
        hrProfile: cleanHr,
      };

      const userPayload = isSys && linkedUid ? {
        id: linkedUid,
        employeeId: employee.id,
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
        status: derivedStatus.status,
        isActive: derivedStatus.status === 'active',
      } : null;

      const upsertEmpFn = httpsCallable(functions, 'hrUpsertEmployeeAndUser');
      await upsertEmpFn({
        empId: employee.id,
        isNew: false,
        empPayload,
        userPayload,
        deactivateLinkedUserId: !isSys && linkedUid ? linkedUid : null,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      const trimmedPwd = String(form.initialPassword || '').trim();
      if (isSys && linkedUid && trimmedPwd.length >= 6 && isGeneralAdmin) {
        const defaultTarget = getDefaultPasswordProvisionEmail({
          loginEmails: normalizedEmails.loginEmails,
        });
        const resolvedPwdEmail =
          form.passwordTargetEmail && detectedNonGoogleEmails.includes(form.passwordTargetEmail)
            ? form.passwordTargetEmail
            : detectedNonGoogleEmails[0] || defaultTarget;
        if (resolvedPwdEmail) {
          try {
            const provisionFn = httpsCallable(functions, 'createEmployeeAuthAccount');
            await provisionFn({ email: resolvedPwdEmail, password: trimmedPwd, userId: linkedUid });
          } catch (pwdErr) {
            console.warn('Password provisioning notice:', pwdErr?.message);
          }
        }
      }

      toast.success(isAr ? 'تم حفظ ملف الموظف بنجاح' : 'Employee profile saved');
    } catch (err) {
      console.error('Error saving employee profile:', err);
      showAlert({ variant: 'error', message: err?.message || (isAr ? 'تعذر الحفظ.' : 'Failed to save.') });
    } finally {
      setIsSaving(false);
    }
  };

  if (!employee) return null;

  const docs = form.hrProfile.documents || [];
  const docAlertCount = docs.filter((d) => {
    if (d.requiresRenewal === false) return false;
    const s = evaluateDocumentExpiry(d).status;
    return s === 'expired' || s === 'expiring_soon';
  }).length;

  const categoryMeta = getEmployeeCategoryMeta(form.hrProfile.employeeCategory);
  const displayCode = formatEmployeeCodeWithCollar(
    form.employeeCode || employee?.id,
    form.hrProfile.employeeCategory
  );

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Sticky Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            <span>{isAr ? 'العودة' : 'Back'}</span>
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-black text-slate-900 truncate">
                {isAr ? form.nameAr || form.nameEn : form.nameEn || form.nameAr}
              </h2>
              <span
                dir="ltr"
                className={`px-2 py-0.5 rounded-md border ${categoryMeta.codeClass}`}
              >
                <CopyableCode code={displayCode} className="!text-[11px] !font-extrabold !text-current" />
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                  derivedStatus.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {derivedStatus.status === 'active' ? (isAr ? 'نشط' : 'Active') : (isAr ? 'موقوف' : 'Inactive')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrintSlip(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-brand-600" />
            <span>{isAr ? 'استمارة التعيين' : 'Onboarding Form'}</span>
          </button>
          {canEdit && (
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSave}
              title={isAr ? 'حفظ التعديلات' : 'Save changes'}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
            >
              {isSaving ? <PeacockLoader size="xxs" variant="white" inline /> : <Save className="w-3.5 h-3.5" />}
              <span>{isAr ? 'حفظ' : 'Save'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Top-Level 5 FolderTabs (Cleanly at the VERY TOP!) */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام ملف الموظف' : 'Employee Profile Tabs'}
          activeId={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'basic', icon: Briefcase, label: isAr ? 'الأساسية' : 'Basic' },
            { id: 'access', icon: ListChecks, label: isAr ? 'القوائم والدخول' : 'Access' },
            { id: 'personal', icon: User, label: isAr ? 'شخصي' : 'Personal' },
            {
              id: 'docs',
              icon: FileText,
              label: isAr
                ? `المستندات${docAlertCount > 0 ? ` (${docAlertCount})` : ''}`
                : `Documents${docAlertCount > 0 ? ` (${docAlertCount})` : ''}`,
            },
            { id: 'bank_medical', icon: Landmark, label: isAr ? 'البنك والتأمين' : 'Bank & Medical' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5 relative z-10 text-xs">
          {/* TAB 1: BASIC & EMPLOYMENT */}
          {activeTab === 'basic' && (
            <div className="space-y-4">
              {/* Collar Type Toggle (EMP / WOR prefix) */}
              <div
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200"
                title={
                  isAr
                    ? 'يغيّر بادئة الكود الوظيفي (EMP / WOR) ويُستخدم لاحقاً في حساب العمل الإضافي واللوائح.'
                    : 'Updates the Employee Code prefix (EMP / WOR) and drives overtime/policy rules.'
                }
              >
                <div className="font-black text-slate-900">
                  {isAr ? 'تصنيف الموظف' : 'Collar Type'}
                </div>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-extrabold">
                  {EMPLOYEE_CATEGORIES.map((cat) => {
                    const active = form.hrProfile.employeeCategory === cat.value;
                    return (
                      <button
                        key={cat.value}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            employeeCode: formatEmployeeCodeWithCollar(prev.employeeCode || employee?.id, cat.value),
                            hrProfile: { ...prev.hrProfile, employeeCategory: cat.value },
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
                  <label
                    className="block font-bold text-slate-700 mb-1"
                    title={isAr ? 'غير قابل للتعديل' : 'Read-only'}
                  >
                    {isAr ? 'الكود الوظيفي' : 'Employee Code'}
                  </label>
                  <div
                    dir="ltr"
                    title={isAr ? 'غير قابل للتعديل' : 'Read-only'}
                    className={`w-full px-3 py-2 border rounded-xl font-mono font-extrabold flex items-center justify-between ${categoryMeta.codeClass}`}
                  >
                    <CopyableCode code={displayCode} className="!text-xs !font-extrabold !text-current" />
                    <span className="text-[10px] font-bold opacity-75">
                      {isAr ? categoryMeta.shortAr : categoryMeta.shortEn}
                    </span>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية' : 'Arabic Name'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.nameAr}
                    onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم بالإنجليزية' : 'English Name'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    disabled={!canEdit}
                    value={form.nameEn}
                    onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الرقم القومي' : 'National ID'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    disabled={!canEdit}
                    value={form.hrProfile.nationalId || ''}
                    onChange={(e) => updateHr({ nationalId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الهاتف' : 'Phone'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    disabled={!canEdit}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المسمى الوظيفي' : 'Job Title'}</label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.hrProfile.jobTitle || ''}
                    onChange={(e) => updateHr({ jobTitle: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الالتحاق' : 'Join Date'}</label>
                  <input
                    type="date"
                    dir="ltr"
                    disabled={!canEdit}
                    value={form.hrProfile.joinDate || form.hrProfile.hireDate || ''}
                    onChange={(e) => updateHr({ joinDate: e.target.value, hireDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نهاية الخدمة' : 'End Date'}</label>
                  <input
                    type="date"
                    dir="ltr"
                    disabled={!canEdit}
                    value={form.hrProfile.terminationDate || ''}
                    onChange={(e) => updateHr({ terminationDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الحالة' : 'Status'}</label>
                  <select
                    disabled={!canEdit}
                    value={form.hrProfile.statusOverride || 'auto'}
                    onChange={(e) => updateHr({ statusOverride: e.target.value })}
                    title={
                      isAr
                        ? 'تلقائي حسب تاريخ الالتحاق ونهاية الخدمة أو تثبيت يدوي'
                        : 'Auto by join/end dates or manual override'
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-bold cursor-pointer"
                  >
                    <option value="auto">{isAr ? 'تلقائي' : 'Auto'}</option>
                    <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                    <option value="inactive">{isAr ? 'موقوف' : 'Inactive'}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نوع التعاقد' : 'Contract Type'}</label>
                  <select
                    disabled={!canEdit}
                    value={form.hrProfile.contractType || 'full_time'}
                    onChange={(e) => updateHr({ contractType: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-semibold cursor-pointer"
                  >
                    <option value="full_time">{isAr ? 'دوام كامل' : 'Full Time'}</option>
                    <option value="part_time">{isAr ? 'دوام جزئي' : 'Part Time'}</option>
                    <option value="contract">{isAr ? 'عقد محدد' : 'Fixed-Term'}</option>
                    <option value="daily">{isAr ? 'يومية' : 'Daily'}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الوردية' : 'Shift'}</label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.hrProfile.shiftType || ''}
                    onChange={(e) => updateHr({ shiftType: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              {/* Per-Employee Working Hours Override & Leave Entitlements */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                  <div className="text-[11px] font-black text-slate-800">
                    {isAr ? 'تخصيص مواعيد العمل (اختياري — يتجاوز الإعداد العام)' : 'Working Hours Override (optional)'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[11px] font-bold text-slate-700">
                      <span>{isAr ? 'بداية العمل' : 'Start Time'}</span>
                      <input
                        type="time"
                        dir="ltr"
                        disabled={!canEdit}
                        value={form.hrProfile.workStartTime || ''}
                        onChange={(e) => updateHr({ workStartTime: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] font-bold text-slate-700">
                      <span>{isAr ? 'نهاية العمل' : 'End Time'}</span>
                      <input
                        type="time"
                        dir="ltr"
                        disabled={!canEdit}
                        value={form.hrProfile.workEndTime || ''}
                        onChange={(e) => updateHr({ workEndTime: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                      />
                    </label>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                  <div className="text-[11px] font-black text-slate-800">
                    {isAr ? 'أرصدة الإجازات السنوية (أيام)' : 'Annual Leave Entitlements (days)'}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { key: 'annual', labelAr: 'سنوية', labelEn: 'Annual' },
                      { key: 'casual', labelAr: 'عارضة', labelEn: 'Casual' },
                      { key: 'sick', labelAr: 'مرضية', labelEn: 'Sick' },
                    ].map((lt) => (
                      <label key={lt.key} className="space-y-1 text-[11px] font-bold text-slate-700">
                        <span>{isAr ? lt.labelAr : lt.labelEn}</span>
                        <HrNumberInput
                          min="0"
                          max="180"
                          disabled={!canEdit}
                          value={form.hrProfile.leaveEntitlements?.[lt.key] ?? ''}
                          onChange={(e) =>
                            updateHr({
                              leaveEntitlements: {
                                annual: Number(form.hrProfile.leaveEntitlements?.annual ?? 0),
                                casual: Number(form.hrProfile.leaveEntitlements?.casual ?? 0),
                                sick: Number(form.hrProfile.leaveEntitlements?.sick ?? 0),
                                [lt.key]: Math.max(0, Number(e.target.value) || 0),
                              },
                            })
                          }
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Departments */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700">{isAr ? 'الأقسام' : 'Departments'}</label>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const selected = form.departmentIds.includes(d.id);
                    const theme = DEPARTMENT_COLOR_MAP[d.color] || DEPARTMENT_COLOR_MAP.slate;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleDept(d.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                          selected ? `${theme.badge} ring-2 ring-brand-500` : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>{isAr ? d.nameAr : d.nameEn || d.nameAr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Direct Managers */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700">{isAr ? 'المديرون المباشرون' : 'Direct Managers'}</label>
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
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setForm((p) => ({ ...p, managerIds: p.managerIds.filter((id) => id !== mid) }))}
                            className="text-indigo-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    );
                  })}
                  {canEdit && managerOptions.length > 0 && (
                    <div className="w-60">
                      <SearchableSelect
                        value=""
                        onChange={(val) => {
                          if (val && !form.managerIds.includes(val)) {
                            setForm((p) => ({ ...p, managerIds: [...p.managerIds, val] }));
                          }
                        }}
                        options={managerOptions}
                        placeholder={isAr ? 'إضافة مدير' : 'Add manager'}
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
                  disabled={!canEdit}
                  value={form.hrProfile.jobDescription || ''}
                  onChange={(e) => updateHr({ jobDescription: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl resize-y"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات' : 'Notes'}</label>
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  value={form.hrProfile.notes || ''}
                  onChange={(e) => updateHr({ notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl resize-y"
                />
              </div>
            </div>
          )}

          {/* TAB 2: DROPDOWN VISIBILITY & LOGIN GMAILS */}
          {activeTab === 'access' && (
            <div className="space-y-5">
              {/* System Login & Multi-Gmail (Always Prominent at TOP of this tab!) */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-4">
                <label
                  className="flex items-center justify-between gap-3 cursor-pointer"
                  title={
                    isAr
                      ? 'فعّل لإضافة إيميلات Gmail أو الشركة والسماح بالدخول.'
                      : 'Enable to link multiple Gmail or company emails for ERP sign-in.'
                  }
                >
                  <div className="flex items-center gap-2.5">
                    {form.isSystemUser ? (
                      <UserCheck className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <HardHat className="w-5 h-5 text-slate-500" />
                    )}
                    <div className="font-black text-slate-900">
                      {isAr ? 'حساب دخول للنظام' : 'System Login'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={form.isSystemUser}
                    onChange={(e) => setForm({ ...form, isSystemUser: e.target.checked })}
                    className="w-4 h-4"
                  />
                </label>

                <div className="pt-3 border-t border-slate-200">
                  <MultiLoginEmailsEditor
                    emails={form.loginEmails}
                    disabled={!canEdit}
                    onChange={(nextList) => setForm((p) => ({ ...p, loginEmails: nextList }))}
                    isAr={isAr}
                  />
                </div>

                {form.isSystemUser && (
                  <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-200">
                    <div className="w-60">
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نوع الحساب' : 'Role'}</label>
                      <select
                        disabled={!canEdit}
                        value={form.role}
                        onChange={(e) => setForm({ ...form, role: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold cursor-pointer"
                      >
                        <option value="standard">{isAr ? 'مستخدم قياسي' : 'Standard User'}</option>
                        <option value="general_admin">{isAr ? 'مدير عام' : 'General Admin'}</option>
                      </select>
                    </div>
                    {isGeneralAdmin && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 inline-flex items-center gap-1.5 font-semibold">
                        <KeyRound className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isAr
                            ? 'تم نقل إعادة تعيين كلمة المرور إلى تبويب: الهيكل والمستخدمون ← مستخدمو النظام.'
                            : 'Password resets are now managed from Org & Users → System Users.'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Dropdown Visibility Cards */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4
                    className="text-sm font-black text-slate-900"
                    title={
                      isAr
                        ? 'حدد الأدوار التشغيلية المرتبطة بالقوائم المنسدلة.'
                        : 'Select operational roles to include this person in linked dropdowns.'
                    }
                  >
                    {isAr ? 'الظهور بالقوائم' : 'Dropdown Visibility'}
                  </h4>
                  {canEdit && (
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
                        {isAr ? 'مسح' : 'Clear'}
                      </button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {OPERATIONAL_TAGS.map((tag) => {
                    const checked = form.operationalTags.includes(tag.id);
                    return (
                      <label
                        key={tag.id}
                        title={isAr ? tag.usedInAr : tag.usedInEn}
                        className={`flex items-center gap-2.5 p-3 rounded-2xl border cursor-pointer transition ${
                          checked ? 'bg-brand-50/60 border-brand-400 ring-1 ring-brand-200' : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input type="checkbox" disabled={!canEdit} checked={checked} onChange={() => toggleTag(tag.id)} />
                        <span className="font-extrabold text-slate-900 truncate">{isAr ? tag.labelAr : tag.labelEn}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: PERSONAL & EMERGENCY */}
          {activeTab === 'personal' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الميلاد' : 'Birth Date'}</label>
                  <input type="date" dir="ltr" disabled={!canEdit} value={form.hrProfile.dateOfBirth || ''} onChange={(e) => updateHr({ dateOfBirth: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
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
                          disabled={!canEdit}
                          onClick={() => updateHr({ gender: active ? '' : opt.value })}
                          className={`flex-1 py-1.5 rounded-lg transition cursor-pointer disabled:opacity-60 ${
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
                          disabled={!canEdit}
                          onClick={() => updateHr({ maritalStatus: active ? '' : opt.value })}
                          className={`flex-1 px-2 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap disabled:opacity-60 ${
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
                          disabled={!canEdit}
                          onClick={() => updateHr({ militaryStatus: active ? '' : opt.value })}
                          className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap disabled:opacity-60 ${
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
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'هاتف إضافي' : 'Secondary Phone'}</label>
                  <input type="text" dir="ltr" disabled={!canEdit} value={form.hrProfile.secondaryPhone || ''} onChange={(e) => updateHr({ secondaryPhone: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المدينة' : 'City'}</label>
                  <input type="text" disabled={!canEdit} value={form.hrProfile.cityArea || ''} onChange={(e) => updateHr({ cityArea: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المؤهل' : 'Education'}</label>
                  <input type="text" disabled={!canEdit} value={form.hrProfile.education || ''} onChange={(e) => updateHr({ education: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العنوان' : 'Address'}</label>
                  <input type="text" disabled={!canEdit} value={form.hrProfile.homeAddress || ''} onChange={(e) => updateHr({ homeAddress: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="font-extrabold text-slate-800">{isAr ? 'بيانات الطوارئ' : 'Emergency Contact'}</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input type="text" disabled={!canEdit} placeholder={isAr ? 'الاسم' : 'Name'} value={form.hrProfile.emergencyContact?.name || ''} onChange={(e) => updateHr({ emergencyContact: { ...(form.hrProfile.emergencyContact || {}), name: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input type="text" disabled={!canEdit} placeholder={isAr ? 'صلة القرابة' : 'Relationship'} value={form.hrProfile.emergencyContact?.relationship || ''} onChange={(e) => updateHr({ emergencyContact: { ...(form.hrProfile.emergencyContact || {}), relationship: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input type="text" dir="ltr" disabled={!canEdit} placeholder={isAr ? 'الهاتف' : 'Phone'} value={form.hrProfile.emergencyContact?.phone || ''} onChange={(e) => updateHr({ emergencyContact: { ...(form.hrProfile.emergencyContact || {}), phone: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: DOCUMENTS & PROMOTIONS */}
          {activeTab === 'docs' && (
            <div className="space-y-6">
              {/* Documents */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4
                    className="font-black text-slate-900 inline-flex items-center gap-1.5"
                    title={isAr ? 'المستندات والتجديد الدوري' : 'Documents and periodic renewals'}
                  >
                    <FileText className="w-4 h-4 text-brand-600" />
                    {isAr ? 'المستندات' : 'Documents'}
                  </h4>
                  {canManageDocs && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={newDocType}
                        onChange={(e) => setNewDocType(e.target.value)}
                        className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-bold cursor-pointer"
                      >
                        {HR_DOCUMENT_TYPES.map((t) => (
                          <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
                        ))}
                      </select>
                      {newDocType === 'other' && (
                        <input
                          type="text"
                          value={customDocLabel}
                          onChange={(e) => setCustomDocLabel(e.target.value)}
                          placeholder={isAr ? 'اسم المستند' : 'Document name'}
                          className="px-2.5 py-1.5 bg-white border border-brand-300 rounded-lg font-semibold w-48 focus:outline-none focus:ring-1 focus:ring-brand-400"
                        />
                      )}
                      <button type="button" onClick={handleAddDoc} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer">
                        <Plus className="w-3.5 h-3.5" />
                        <span>{isAr ? 'إضافة' : 'Add'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {docs.length === 0 ? (
                  <p className="text-slate-400 font-semibold py-4 text-center">{isAr ? 'لا توجد مستندات مسجلة بعد.' : 'No documents yet.'}</p>
                ) : (
                  <div className="space-y-2">
                    {docs.map((d) => (
                      <div key={d.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            {d.type === 'other' && canManageDocs ? (
                              <input
                                type="text"
                                value={isAr ? d.labelAr : d.labelEn}
                                onChange={(e) =>
                                  updateHr({
                                    documents: docs.map((x) =>
                                      x.id === d.id
                                        ? { ...x, labelAr: e.target.value, labelEn: e.target.value }
                                        : x
                                    ),
                                  })
                                }
                                placeholder={isAr ? 'اسم المستند' : 'Document label'}
                                className="px-2 py-0.5 bg-white border border-slate-300 rounded-md font-extrabold text-slate-900"
                              />
                            ) : (
                              <span className="font-extrabold text-slate-900">{isAr ? d.labelAr : d.labelEn}</span>
                            )}
                            {(d.type === 'work_contract' || d.type === 'insurance_form_1') && (
                              <span className="px-1.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[9.5px] font-bold">
                                {isAr ? 'مرفق داخلي' : 'HR Attached'}
                              </span>
                            )}
                            <DocStatusBadge docItem={d} isAr={isAr} />
                          </div>
                          <div className="flex items-center gap-1.5">
                            {d.fileDataUrl && (
                              <button
                                type="button"
                                onClick={() => openBase64Document({ url: d.fileDataUrl, name: d.fileName || d.labelEn || 'document' })}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-brand-700 font-bold text-[10px] hover:bg-brand-50 cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                                {d.fileName || (isAr ? 'عرض' : 'View')}
                              </button>
                            )}
                            {canManageDocs && (
                              <SplitUploadQrButton
                                isAr={isAr}
                                size="sm"
                                isUploading={uploadingDocId === d.id}
                                accept="image/*,application/pdf"
                                onFileSelect={(file) => handleUploadDoc(d.id, file)}
                                currentUser={currentUser}
                                sessionLabel={`${isAr ? d.labelAr : d.labelEn} (${form.employeeCode})`}
                                onMobileDataReceived={(items) => {
                                  const first = Array.isArray(items) ? items[0] : null;
                                  if (first?.url) {
                                    updateHr({
                                      documents: docs.map((x) =>
                                        x.id === d.id ? { ...x, fileDataUrl: first.url, fileName: first.name || 'mobile-capture', uploadedAt: new Date().toISOString() } : x
                                      ),
                                    });
                                  }
                                }}
                              />
                            )}
                            {canManageDocs && (
                              <button
                                type="button"
                                onClick={() => updateHr({ documents: docs.filter((x) => x.id !== d.id) })}
                                title={isAr ? 'حذف المستند' : 'Delete document'}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px] items-end">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              {isAr ? 'رقم المستند' : 'Doc #'}
                            </label>
                            <input type="text" dir="ltr" disabled={!canManageDocs} placeholder={isAr ? 'رقم المستند' : 'Doc #'} value={d.docNumber || ''} onChange={(e) => updateHr({ documents: docs.map((x) => (x.id === d.id ? { ...x, docNumber: e.target.value } : x)) })} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono" />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              {isAr ? 'تاريخ الإصدار' : 'Issue Date'}
                            </label>
                            <input type="date" dir="ltr" disabled={!canManageDocs} value={d.issueDate || ''} onChange={(e) => updateHr({ documents: docs.map((x) => (x.id === d.id ? { ...x, issueDate: e.target.value } : x)) })} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono" />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              {isAr ? 'تاريخ الانتهاء' : 'Expiry Date'}
                            </label>
                            <input type="date" dir="ltr" disabled={!canManageDocs} value={d.expiryDate || ''} onChange={(e) => updateHr({ documents: docs.map((x) => (x.id === d.id ? { ...x, expiryDate: e.target.value } : x)) })} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono" />
                          </div>
                          <label className="inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer pb-1">
                            <input type="checkbox" disabled={!canManageDocs} checked={d.requiresRenewal !== false} onChange={(e) => updateHr({ documents: docs.map((x) => (x.id === d.id ? { ...x, requiresRenewal: e.target.checked } : x)) })} />
                            {isAr ? 'يتجدد دورياً' : 'Renewable'}
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Promotions History */}
              <div className="pt-4 border-t border-slate-200 space-y-2.5">
                <h4 className="font-black text-slate-900 inline-flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-brand-600" />
                  {isAr ? 'سجل الترقيات' : 'Promotions History'}
                </h4>
                {canManageDocs && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5 items-end">
                    <input type="date" dir="ltr" value={promoDraft.date} onChange={(e) => setPromoDraft((p) => ({ ...p, date: e.target.value }))} className="sm:col-span-3 px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px]" />
                    <input type="text" placeholder={form.hrProfile.jobTitle || (isAr ? 'من مسمى' : 'From Title')} value={promoDraft.fromTitle} onChange={(e) => setPromoDraft((p) => ({ ...p, fromTitle: e.target.value }))} className="sm:col-span-3 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]" />
                    <input type="text" placeholder={isAr ? 'المسمى الجديد' : 'New Title'} value={promoDraft.toTitle} onChange={(e) => setPromoDraft((p) => ({ ...p, toTitle: e.target.value }))} className="sm:col-span-3 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]" />
                    <div className="sm:col-span-3 flex gap-1.5">
                      <input type="text" placeholder={isAr ? 'ملاحظة' : 'Notes'} value={promoDraft.notes} onChange={(e) => setPromoDraft((p) => ({ ...p, notes: e.target.value }))} className="flex-1 min-w-0 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]" />
                      <button type="button" onClick={handleAddPromotion} title={isAr ? 'إضافة ترقية' : 'Add promotion'} className="px-2.5 py-1.5 rounded-lg bg-brand-600 text-white font-bold cursor-pointer"><Plus className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                )}
                {(form.hrProfile.promotions || []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-600"><Calendar className="w-3 h-3" />{p.date}</span>
                      {p.fromTitle && <span className="text-slate-500">{p.fromTitle} →</span>}
                      <span className="font-extrabold text-brand-700">{p.toTitle}</span>
                      {p.notes && <span className="text-slate-500">({p.notes})</span>}
                    </div>
                    {canManageDocs && (
                      <button type="button" onClick={() => updateHr({ promotions: form.hrProfile.promotions.filter((x) => x.id !== p.id) })} title={isAr ? 'حذف الترقية' : 'Delete promotion'} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: BANK & MEDICAL INSURANCE */}
          {activeTab === 'bank_medical' && (
            <div className="space-y-6">
              {/* Confidential Bank Account */}
              <div className="space-y-3">
                <h4
                  className="font-black text-slate-900 inline-flex items-center gap-1.5"
                  title={
                    isAr
                      ? 'طريقة صرف الراتب والبيانات البنكية السرية — تُستكمل فقط إذا كان للموظف حساب في بنك QNB.'
                      : 'Confidential payment method and bank details — only required for QNB accounts.'
                  }
                >
                  <Landmark className="w-4 h-4 text-brand-600" />
                  {isAr ? 'الحساب البنكي' : 'Bank Account'}
                </h4>
                {!canViewBank && !canEditBank ? (
                  <div className="flex items-center gap-2 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                    <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                    <span>{isAr ? 'بيانات الحساب البنكي محمية بصلاحية مستقلة.' : 'Bank details are protected by a separate permission.'}</span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <select disabled={!canEditBank} value={form.hrProfile.paymentMethod || 'cash'} onChange={(e) => updateHr({ paymentMethod: e.target.value })} className="px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white cursor-pointer">
                      {HR_PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>{isAr ? pm.labelAr : pm.labelEn}</option>
                      ))}
                    </select>
                    {form.hrProfile.paymentMethod === 'bank_transfer' && (
                      <div
                        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
                        title={
                          isAr
                            ? 'تُستكمل بيانات الحساب فقط إذا كان للموظف حساب في بنك QNB (شريك صرف الرواتب).'
                            : 'Bank details are only required if the employee has an account at QNB (payroll partner).'
                        }
                      >
                        <input type="text" disabled={!canEditBank} placeholder={isAr ? 'اسم البنك' : 'Bank Name'} value={form.hrProfile.bankAccount?.bankName || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), bankName: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                        <input type="text" disabled={!canEditBank} placeholder={isAr ? 'الفرع' : 'Branch'} value={form.hrProfile.bankAccount?.branch || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), branch: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                        <input type="text" disabled={!canEditBank} placeholder={isAr ? 'صاحب الحساب' : 'Account Holder'} value={form.hrProfile.bankAccount?.accountHolderName || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), accountHolderName: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                        <input type="text" dir="ltr" disabled={!canEditBank} placeholder={isAr ? 'رقم الحساب' : 'Account Number'} value={form.hrProfile.bankAccount?.accountNumber || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), accountNumber: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                        <input type="text" dir="ltr" disabled={!canEditBank} placeholder="IBAN" value={form.hrProfile.bankAccount?.iban || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), iban: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                        <input type="text" dir="ltr" disabled={!canEditBank} placeholder="Customer ID" value={form.hrProfile.bankAccount?.customerId || ''} onChange={(e) => updateHr({ bankAccount: { ...(form.hrProfile.bankAccount || {}), customerId: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Medical Insurance */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h4
                  className="font-black text-slate-900 inline-flex items-center gap-1.5"
                  title={isAr ? 'بيانات التأمين الطبي (قسم مبدئي قابل للتوسع)' : 'Medical insurance details (basic section)'}
                >
                  <HeartPulse className="w-4 h-4 text-rose-500" />
                  {isAr ? 'التأمين الطبي' : 'Medical Insurance'}
                </h4>
                {!canViewMedical && !canEditMedical ? (
                  <div className="flex items-center gap-2 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                    <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                    <span>{isAr ? 'ليس لديك صلاحية الاطلاع على التأمين الطبي.' : 'No permission to view medical insurance.'}</span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label
                      className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer"
                      title={isAr ? 'مشترك في التأمين الطبي' : 'Enrolled in medical insurance'}
                    >
                      <input type="checkbox" disabled={!canEditMedical} checked={Boolean(form.hrProfile.medicalInsurance?.enrolled)} onChange={(e) => updateHr({ medicalInsurance: { ...(form.hrProfile.medicalInsurance || {}), enrolled: e.target.checked } })} />
                      {isAr ? 'مشترك بالتأمين' : 'Enrolled'}
                    </label>
                    {form.hrProfile.medicalInsurance?.enrolled && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <input type="text" disabled={!canEditMedical} placeholder={isAr ? 'شركة التأمين' : 'Provider'} value={form.hrProfile.medicalInsurance?.provider || ''} onChange={(e) => updateHr({ medicalInsurance: { ...(form.hrProfile.medicalInsurance || {}), provider: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl" />
                        <input type="text" dir="ltr" disabled={!canEditMedical} placeholder={isAr ? 'رقم الوثيقة' : 'Policy #'} value={form.hrProfile.medicalInsurance?.policyNumber || ''} onChange={(e) => updateHr({ medicalInsurance: { ...(form.hrProfile.medicalInsurance || {}), policyNumber: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                        <input type="text" dir="ltr" disabled={!canEditMedical} placeholder={isAr ? 'رقم البطاقة' : 'Card #'} value={form.hrProfile.medicalInsurance?.cardNumber || ''} onChange={(e) => updateHr({ medicalInsurance: { ...(form.hrProfile.medicalInsurance || {}), cardNumber: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                        <input type="date" dir="ltr" disabled={!canEditMedical} value={form.hrProfile.medicalInsurance?.expiryDate || ''} onChange={(e) => updateHr({ medicalInsurance: { ...(form.hrProfile.medicalInsurance || {}), expiryDate: e.target.value } })} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <OnboardingFormPrintSlip
        isOpen={showPrintSlip}
        onClose={() => setShowPrintSlip(false)}
        employee={{ ...employee, ...form, hrProfile: form.hrProfile }}
        initialIsAr={isAr}
      />
    </div>
  );
}

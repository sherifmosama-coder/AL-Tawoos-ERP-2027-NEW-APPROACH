import React, { useState } from 'react';
import {
  Briefcase,
  FileText,
  Landmark,
  HeartPulse,
  Plus,
  Trash2,
  Award,
  ShieldAlert,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Calendar,
  User,
} from 'lucide-react';
import FolderTabs from '../FolderTabs';
import HrNumberInput from './HrNumberInput';
import SplitUploadQrButton from '../SplitUploadQrButton';
import { fileToDataUrl, openBase64Document } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import {
  HR_DOCUMENT_TYPES,
  HR_DOCUMENT_TYPES_MAP,
  HR_PAYMENT_METHODS,
  evaluateDocumentExpiry,
  deriveEmploymentStatus,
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

export default function EmployeeProfileSections({
  hrProfile,
  onChangeHrProfile,
  isAr = true,
  currentUser = {},
  permissions = {},
  employeeId = '',
  showPromotionEntry = true,
  initialSection = 'job',
}) {
  const { showAlert } = useNotification();
  const [activeSection, setActiveSection] = useState(initialSection);
  const [uploadingDocId, setUploadingDocId] = useState('');

  // Quick add promotion draft
  const [promoDraft, setPromoDraft] = useState({
    date: getTodayIsoDate(),
    fromTitle: '',
    toTitle: '',
    notes: '',
  });

  // Quick add document draft
  const [newDocType, setNewDocType] = useState('national_id');

  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';
  const checkAction = (key, defaultVal = true) => {
    if (isGeneralAdmin) return true;
    const val = permissions?.actions?.[`employees.${key}`];
    return val !== undefined ? val === true : defaultVal;
  };

  const canManageDocs = checkAction('canManageDocuments', true);
  const canViewBank = checkAction('canViewBankDetails', false);
  const canEditBank = checkAction('canEditBankDetails', false);
  const canViewMedical = checkAction('canViewMedicalInsurance', true);
  const canEditMedical = checkAction('canEditMedicalInsurance', true);

  const updateField = (key, value) => {
    onChangeHrProfile({ ...hrProfile, [key]: value });
  };

  const updateBank = (key, value) => {
    onChangeHrProfile({
      ...hrProfile,
      bankAccount: { ...(hrProfile.bankAccount || {}), [key]: value },
    });
  };

  const updateMedical = (key, value) => {
    onChangeHrProfile({
      ...hrProfile,
      medicalInsurance: { ...(hrProfile.medicalInsurance || {}), [key]: value },
    });
  };

  // Promotions handlers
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
      fromTitle: promoDraft.fromTitle.trim() || hrProfile.jobTitle || '',
      toTitle: promoDraft.toTitle.trim(),
      notes: promoDraft.notes.trim(),
    };
    const nextList = [nextPromo, ...(hrProfile.promotions || [])];
    onChangeHrProfile({
      ...hrProfile,
      jobTitle: nextPromo.toTitle,
      promotions: nextList,
    });
    setPromoDraft({ date: getTodayIsoDate(), fromTitle: nextPromo.toTitle, toTitle: '', notes: '' });
  };

  const handleRemovePromotion = (promoId) => {
    onChangeHrProfile({
      ...hrProfile,
      promotions: (hrProfile.promotions || []).filter((p) => p.id !== promoId),
    });
  };

  // Documents handlers
  const handleAddDocument = () => {
    const meta = HR_DOCUMENT_TYPES_MAP[newDocType] || HR_DOCUMENT_TYPES_MAP.other;
    const nextDoc = {
      id: `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: meta.id,
      labelAr: meta.labelAr,
      labelEn: meta.labelEn,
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
    onChangeHrProfile({
      ...hrProfile,
      documents: [...(hrProfile.documents || []), nextDoc],
    });
  };

  const updateDocument = (docId, patch) => {
    onChangeHrProfile({
      ...hrProfile,
      documents: (hrProfile.documents || []).map((d) =>
        d.id === docId ? { ...d, ...patch } : d
      ),
    });
  };

  const removeDocument = (docId) => {
    onChangeHrProfile({
      ...hrProfile,
      documents: (hrProfile.documents || []).filter((d) => d.id !== docId),
    });
  };

  const handleUploadDocFile = async (docId, file) => {
    if (!file) return;
    setUploadingDocId(docId);
    try {
      const dataUrl = await fileToDataUrl(file);
      updateDocument(docId, {
        fileDataUrl: dataUrl,
        fileName: file.name || 'document',
        uploadedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('HR doc upload error:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'تعذر ضغط أو رفع الملف.' : 'Failed to process or upload file.',
      });
    } finally {
      setUploadingDocId('');
    }
  };

  const updateEmergency = (key, value) => {
    onChangeHrProfile({
      ...hrProfile,
      emergencyContact: { ...(hrProfile.emergencyContact || {}), [key]: value },
    });
  };

  const derivedStatus = deriveEmploymentStatus({
    joinDate: hrProfile.joinDate || hrProfile.hireDate,
    terminationDate: hrProfile.terminationDate,
    statusOverride: hrProfile.statusOverride || 'auto',
  });

  const docs = hrProfile.documents || [];
  const expiredOrSoonCount = docs.filter((d) => {
    if (d.requiresRenewal === false) return false;
    const st = evaluateDocumentExpiry(d).status;
    return st === 'expired' || st === 'expiring_soon';
  }).length;

  return (
    <div className="space-y-3 pt-2 border-t border-slate-200">
      <FolderTabs
        size="sm"
        ariaLabel={isAr ? 'أقسام الملف الوظيفي' : 'Employee Profile Sections'}
        activeId={activeSection}
        onChange={setActiveSection}
        tabs={[
          {
            id: 'job',
            icon: Briefcase,
            label: isAr ? 'الوظيفة' : 'Job',
          },
          {
            id: 'personal',
            icon: User,
            label: isAr ? 'شخصي' : 'Personal',
          },
          {
            id: 'documents',
            icon: FileText,
            label: isAr
              ? `المستندات${expiredOrSoonCount > 0 ? ` (${expiredOrSoonCount})` : ''}`
              : `Documents${expiredOrSoonCount > 0 ? ` (${expiredOrSoonCount})` : ''}`,
          },
          {
            id: 'bank',
            icon: Landmark,
            label: isAr ? 'البنك' : 'Bank',
          },
          {
            id: 'medical',
            icon: HeartPulse,
            label: isAr ? 'التأمين' : 'Medical',
          },
        ]}
      />

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        {/* 1. JOB INFO & PROMOTIONS */}
        {activeSection === 'job' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'المسمى الوظيفي' : 'Job Title'}
                </label>
                <input
                  type="text"
                  value={hrProfile.jobTitle || ''}
                  onChange={(e) => updateField('jobTitle', e.target.value)}
                  placeholder={isAr ? 'مثال: مشرف خط' : 'e.g. Supervisor'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'تاريخ الالتحاق' : 'Join Date'}
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={hrProfile.joinDate || hrProfile.hireDate || ''}
                  onChange={(e) =>
                    onChangeHrProfile({
                      ...hrProfile,
                      joinDate: e.target.value,
                      hireDate: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الرقم القومي' : 'National ID'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={hrProfile.nationalId || ''}
                  onChange={(e) => updateField('nationalId', e.target.value)}
                  placeholder="29001011234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'نوع التعاقد' : 'Contract Type'}
                </label>
                <select
                  value={hrProfile.contractType || 'full_time'}
                  onChange={(e) => updateField('contractType', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold bg-white cursor-pointer"
                >
                  <option value="full_time">{isAr ? 'دوام كامل' : 'Full Time'}</option>
                  <option value="part_time">{isAr ? 'دوام جزئي' : 'Part Time'}</option>
                  <option value="contract">{isAr ? 'عقد محدد' : 'Fixed-Term'}</option>
                  <option value="daily">{isAr ? 'يومية' : 'Daily'}</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الوردية' : 'Shift'}
                </label>
                <input
                  type="text"
                  value={hrProfile.shiftType || ''}
                  onChange={(e) => updateField('shiftType', e.target.value)}
                  placeholder={isAr ? 'صباحية / مسائية' : 'Morning / Night'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label
                  className="block font-bold text-slate-700 mb-1"
                  title={isAr ? 'اختياري' : 'Optional'}
                >
                  {isAr ? 'نهاية الخدمة' : 'End Date'}
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={hrProfile.terminationDate || ''}
                  onChange={(e) => updateField('terminationDate', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الحالة' : 'Status'}
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={hrProfile.statusOverride || 'auto'}
                    onChange={(e) => updateField('statusOverride', e.target.value)}
                    title={
                      isAr
                        ? 'تلقائي حسب التواريخ أو تثبيت يدوي'
                        : 'Auto by dates or manual override'
                    }
                    className="flex-1 px-2.5 py-2 border border-slate-300 rounded-xl font-semibold bg-white cursor-pointer"
                  >
                    <option value="auto">{isAr ? 'تلقائي' : 'Auto'}</option>
                    <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                    <option value="inactive">{isAr ? 'موقوف' : 'Inactive'}</option>
                  </select>
                  <span
                    className={`px-2 py-1 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${
                      derivedStatus.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {derivedStatus.status === 'active' ? (isAr ? 'نشط' : 'Active') : (isAr ? 'موقوف' : 'Inactive')}
                  </span>
                </div>
              </div>

              {hrProfile.terminationDate && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'سبب الإنهاء' : 'End Reason'}
                  </label>
                  <input
                    type="text"
                    value={hrProfile.terminationReason || ''}
                    onChange={(e) => updateField('terminationReason', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isAr ? 'الوصف الوظيفي' : 'Job Description'}
              </label>
              <textarea
                rows={3}
                value={hrProfile.jobDescription || ''}
                onChange={(e) => updateField('jobDescription', e.target.value)}
                placeholder={isAr ? 'المهام والمسؤوليات' : 'Key duties'}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium resize-y"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isAr ? 'ملاحظات' : 'Notes'}
              </label>
              <textarea
                rows={2}
                value={hrProfile.notes || ''}
                onChange={(e) => updateField('notes', e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium resize-y"
              />
            </div>

            {/* Promotions History Timeline */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                <Award className="w-4 h-4 text-brand-600" />
                <span>{isAr ? 'سجل الترقيات' : 'Promotions History'}</span>
              </div>

              {canManageDocs && showPromotionEntry && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5 items-end">
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'التاريخ' : 'Date'}
                    </label>
                    <input
                      type="date"
                      dir="ltr"
                      value={promoDraft.date}
                      onChange={(e) => setPromoDraft((p) => ({ ...p, date: e.target.value }))}
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'من مسمى' : 'From Title'}
                    </label>
                    <input
                      type="text"
                      value={promoDraft.fromTitle}
                      onChange={(e) => setPromoDraft((p) => ({ ...p, fromTitle: e.target.value }))}
                      placeholder={hrProfile.jobTitle || ''}
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'المسمى الجديد' : 'New Title'}
                    </label>
                    <input
                      type="text"
                      value={promoDraft.toTitle}
                      onChange={(e) => setPromoDraft((p) => ({ ...p, toTitle: e.target.value }))}
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]"
                    />
                  </div>
                  <div className="sm:col-span-3 flex gap-1.5">
                    <input
                      type="text"
                      value={promoDraft.notes}
                      onChange={(e) => setPromoDraft((p) => ({ ...p, notes: e.target.value }))}
                      placeholder={isAr ? 'ملاحظة' : 'Notes'}
                      className="flex-1 min-w-0 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleAddPromotion}
                      className="px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer shrink-0"
                      title={isAr ? 'إضافة ترقية' : 'Add promotion'}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {(hrProfile.promotions || []).length === 0 ? (
                <p className="text-[11px] text-slate-400 font-medium">
                  {isAr ? 'لا توجد ترقيات مسجلة بعد.' : 'No promotions recorded yet.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {(hrProfile.promotions || []).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-600">
                          <Calendar className="w-3 h-3 text-slate-400" />
                          {p.date}
                        </span>
                        {p.fromTitle && <span className="text-slate-500">{p.fromTitle} →</span>}
                        <span className="font-extrabold text-brand-700">{p.toTitle}</span>
                        {p.notes && <span className="text-slate-500">({p.notes})</span>}
                      </div>
                      {canManageDocs && showPromotionEntry && (
                        <button
                          type="button"
                          onClick={() => handleRemovePromotion(p.id)}
                          title={isAr ? 'حذف الترقية' : 'Delete promotion'}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 1B. PERSONAL & EMERGENCY DETAILS (Section B) */}
        {activeSection === 'personal' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الميلاد' : 'Birth Date'}</label>
                <input
                  type="date"
                  dir="ltr"
                  value={hrProfile.dateOfBirth || ''}
                  onChange={(e) => updateField('dateOfBirth', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'النوع' : 'Gender'}</label>
                <select
                  value={hrProfile.gender || ''}
                  onChange={(e) => updateField('gender', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white cursor-pointer"
                >
                  <option value="">{isAr ? 'اختر' : 'Select'}</option>
                  <option value="male">{isAr ? 'ذكر' : 'Male'}</option>
                  <option value="female">{isAr ? 'أنثى' : 'Female'}</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الحالة الاجتماعية' : 'Marital Status'}</label>
                <select
                  value={hrProfile.maritalStatus || ''}
                  onChange={(e) => updateField('maritalStatus', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white cursor-pointer"
                >
                  <option value="">{isAr ? 'اختر' : 'Select'}</option>
                  <option value="single">{isAr ? 'أعزب' : 'Single'}</option>
                  <option value="married">{isAr ? 'متزوج' : 'Married'}</option>
                  <option value="divorced">{isAr ? 'مطلق' : 'Divorced'}</option>
                  <option value="widowed">{isAr ? 'أرمل' : 'Widowed'}</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'هاتف إضافي' : 'Secondary Phone'}</label>
                <input
                  type="text"
                  dir="ltr"
                  value={hrProfile.secondaryPhone || ''}
                  onChange={(e) => updateField('secondaryPhone', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المدينة' : 'City'}</label>
                <input
                  type="text"
                  value={hrProfile.cityArea || ''}
                  onChange={(e) => updateField('cityArea', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المؤهل' : 'Education'}</label>
                <input
                  type="text"
                  value={hrProfile.education || ''}
                  onChange={(e) => updateField('education', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العنوان' : 'Address'}</label>
                <input
                  type="text"
                  value={hrProfile.homeAddress || ''}
                  onChange={(e) => updateField('homeAddress', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="font-extrabold text-slate-800">{isAr ? 'بيانات الطوارئ' : 'Emergency Contact'}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم' : 'Name'}</label>
                  <input
                    type="text"
                    value={hrProfile.emergencyContact?.name || ''}
                    onChange={(e) => updateEmergency('name', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'صلة القرابة' : 'Relationship'}</label>
                  <input
                    type="text"
                    value={hrProfile.emergencyContact?.relationship || ''}
                    onChange={(e) => updateEmergency('relationship', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم الهاتف' : 'Phone'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={hrProfile.emergencyContact?.phone || ''}
                    onChange={(e) => updateEmergency('phone', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. DOCUMENTS & PERIODIC RENEWALS */}
        {activeSection === 'documents' && (
          <div className="space-y-3 text-xs">
            {canManageDocs && (
              <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <select
                  value={newDocType}
                  onChange={(e) => setNewDocType(e.target.value)}
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-bold text-slate-800 cursor-pointer"
                >
                  {HR_DOCUMENT_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {isAr ? t.labelAr : t.labelEn}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddDocument}
                  title={isAr ? 'إضافة مستند' : 'Add document'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إضافة' : 'Add'}</span>
                </button>
              </div>
            )}

            {docs.length === 0 ? (
              <div className="py-8 text-center text-slate-400 font-semibold">
                {isAr ? 'لا توجد مستندات مسجلة لهذا الموظف بعد.' : 'No documents uploaded for this employee yet.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {docs.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-slate-900">
                          {isAr ? d.labelAr : d.labelEn}
                        </span>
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
                            onFileSelect={(file) => handleUploadDocFile(d.id, file)}
                            currentUser={currentUser}
                            sessionLabel={`${isAr ? d.labelAr : d.labelEn}${employeeId ? ` (${employeeId})` : ''}`}
                            onMobileDataReceived={(items) => {
                              const first = Array.isArray(items) ? items[0] : null;
                              if (first?.url) {
                                updateDocument(d.id, {
                                  fileDataUrl: first.url,
                                  fileName: first.name || 'mobile-capture',
                                  uploadedAt: first.uploadedAt || new Date().toISOString(),
                                });
                              }
                            }}
                          />
                        )}
                        {canManageDocs && (
                          <button
                            type="button"
                            onClick={() => removeDocument(d.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title={isAr ? 'حذف المستند' : 'Delete document'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                      <div>
                        <label className="block font-bold text-slate-500 mb-0.5">{isAr ? 'رقم المستند' : 'Doc Number'}</label>
                        <input
                          type="text"
                          dir="ltr"
                          disabled={!canManageDocs}
                          value={d.docNumber || ''}
                          onChange={(e) => updateDocument(d.id, { docNumber: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-500 mb-0.5">{isAr ? 'تاريخ الإصدار' : 'Issue Date'}</label>
                        <input
                          type="date"
                          dir="ltr"
                          disabled={!canManageDocs}
                          value={d.issueDate || ''}
                          onChange={(e) => updateDocument(d.id, { issueDate: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-500 mb-0.5">{isAr ? 'تاريخ الانتهاء' : 'Expiry Date'}</label>
                        <input
                          type="date"
                          dir="ltr"
                          disabled={!canManageDocs}
                          value={d.expiryDate || ''}
                          onChange={(e) => updateDocument(d.id, { expiryDate: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label
                          className="block font-bold text-slate-500 mb-0.5"
                          title={isAr ? 'عدد الأيام للتنبيه قبل الانتهاء' : 'Days before expiry to alert'}
                        >
                          {isAr ? 'التنبيه قبل' : 'Alert Days'}
                        </label>
                        <div className="flex items-center gap-2">
                          <HrNumberInput
                            min="1"
                            dir="ltr"
                            disabled={!canManageDocs || d.requiresRenewal === false}
                            value={d.alertDaysBefore || ''}
                            placeholder="30"
                            onChange={(e) => updateDocument(d.id, { alertDaysBefore: e.target.value ? Number(e.target.value) : 30 })}
                            className="w-20 px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                          />
                          <label className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                            <input
                              type="checkbox"
                              disabled={!canManageDocs}
                              checked={d.requiresRenewal !== false}
                              onChange={(e) => updateDocument(d.id, { requiresRenewal: e.target.checked })}
                            />
                            {isAr ? 'يتجدد دورياً' : 'Renewable'}
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. PAYMENT METHOD & BANK ACCOUNT (CONFIDENTIAL RBAC) */}
        {activeSection === 'bank' && (
          <div className="space-y-4 text-xs">
            {!canViewBank && !canEditBank ? (
              <div className="flex items-center gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                <span>
                  {isAr
                    ? 'بيانات الحساب البنكي للموظف سرية — ليس لديك صلاحية للاطلاع عليها.'
                    : 'Employee bank details are confidential — you do not have permission to view them.'}
                </span>
              </div>
            ) : (
              <>
                <div className="max-w-xs">
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'طريقة الصرف' : 'Payment Method'}
                  </label>
                  <select
                    disabled={!canEditBank}
                    value={hrProfile.paymentMethod || 'cash'}
                    onChange={(e) => updateField('paymentMethod', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white cursor-pointer disabled:bg-slate-100"
                  >
                    {HR_PAYMENT_METHODS.map((pm) => (
                      <option key={pm.value} value={pm.value}>
                        {isAr ? pm.labelAr : pm.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                {hrProfile.paymentMethod === 'bank_transfer' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم البنك' : 'Bank Name'}</label>
                      <input
                        type="text"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.bankName || ''}
                        onChange={(e) => updateBank('bankName', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الفرع' : 'Branch'}</label>
                      <input
                        type="text"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.branch || ''}
                        onChange={(e) => updateBank('branch', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'صاحب الحساب' : 'Account Holder'}</label>
                      <input
                        type="text"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.accountHolderName || ''}
                        onChange={(e) => updateBank('accountHolderName', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم الحساب' : 'Account Number'}</label>
                      <input
                        type="text"
                        dir="ltr"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.accountNumber || ''}
                        onChange={(e) => updateBank('accountNumber', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">IBAN</label>
                      <input
                        type="text"
                        dir="ltr"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.iban || ''}
                        onChange={(e) => updateBank('iban', e.target.value)}
                        placeholder="EG..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Customer ID</label>
                      <input
                        type="text"
                        dir="ltr"
                        disabled={!canEditBank}
                        value={hrProfile.bankAccount?.customerId || ''}
                        onChange={(e) => updateBank('customerId', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* 4. MEDICAL INSURANCE (BASIC PLACEHOLDER SECTION) */}
        {activeSection === 'medical' && (
          <div className="space-y-3 text-xs">
            {!canViewMedical && !canEditMedical ? (
              <div className="flex items-center gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                <span>
                  {isAr
                    ? 'ليس لديك صلاحية للاطلاع على بيانات التأمين الطبي.'
                    : 'You do not have permission to view medical insurance details.'}
                </span>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <label
                    className="inline-flex items-center gap-2 font-extrabold text-slate-800 cursor-pointer"
                    title={isAr ? 'مشترك في التأمين الطبي' : 'Enrolled in medical insurance'}
                  >
                    <input
                      type="checkbox"
                      disabled={!canEditMedical}
                      checked={Boolean(hrProfile.medicalInsurance?.enrolled)}
                      onChange={(e) => updateMedical('enrolled', e.target.checked)}
                    />
                    {isAr ? 'مشترك بالتأمين' : 'Enrolled'}
                  </label>
                  <span
                    title={isAr ? 'قسم مبدئي — قيد التطوير والتوسع لاحقاً' : 'Basic section — expandable later'}
                    className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-500 text-[10px] font-bold"
                  >
                    {isAr ? 'مبدئي' : 'Basic'}
                  </span>
                </div>

                {hrProfile.medicalInsurance?.enrolled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'شركة التأمين' : 'Provider'}</label>
                      <input
                        type="text"
                        disabled={!canEditMedical}
                        value={hrProfile.medicalInsurance?.provider || ''}
                        onChange={(e) => updateMedical('provider', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم الوثيقة' : 'Policy #'}</label>
                      <input
                        type="text"
                        dir="ltr"
                        disabled={!canEditMedical}
                        value={hrProfile.medicalInsurance?.policyNumber || ''}
                        onChange={(e) => updateMedical('policyNumber', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم البطاقة' : 'Card #'}</label>
                      <input
                        type="text"
                        dir="ltr"
                        disabled={!canEditMedical}
                        value={hrProfile.medicalInsurance?.cardNumber || ''}
                        onChange={(e) => updateMedical('cardNumber', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الانتهاء' : 'Expiry Date'}</label>
                      <input
                        type="date"
                        dir="ltr"
                        disabled={!canEditMedical}
                        value={hrProfile.medicalInsurance?.expiryDate || ''}
                        onChange={(e) => updateMedical('expiryDate', e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات التأمين' : 'Insurance Notes'}</label>
                  <textarea
                    rows={2}
                    disabled={!canEditMedical}
                    value={hrProfile.medicalInsurance?.notes || ''}
                    onChange={(e) => updateMedical('notes', e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100 resize-y"
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

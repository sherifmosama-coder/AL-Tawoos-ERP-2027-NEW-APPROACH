import React, { useState, useEffect } from 'react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  ArrowLeft,
  Save,
  Building2,
  User,
  Calendar,
  Briefcase,
  Phone,
  Mail,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { httpsCallable } from 'firebase/functions';
import { useNotification } from '../../context/NotificationContext';
import { normalizeHrProfile } from '../../utils/hrHelpers';
import { getRecordDepartmentIds, DEPARTMENT_COLOR_MAP } from '../../utils/personnelDirectory';
import EmployeeProfileSections from './EmployeeProfileSections';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';

export function formatTenure(joinDateIso, isAr = true) {
  if (!joinDateIso) return '—';
  const start = new Date(`${String(joinDateIso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return '—';
  const now = new Date();
  let months = (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + (now.getUTCMonth() - start.getUTCMonth());
  if (now.getUTCDate() < start.getUTCDate()) months -= 1;
  if (months < 0) return isAr ? 'لم يبدأ بعد' : 'Not started';
  const years = Math.floor(months / 12);
  const rem = months % 12;
  if (years === 0 && rem === 0) return isAr ? 'أقل من شهر' : '< 1 mo';
  if (years === 0) return isAr ? `${rem} شهر` : `${rem}m`;
  if (rem === 0) return isAr ? `${years} سنة` : `${years}y`;
  return isAr ? `${years} سنة و ${rem} شهر` : `${years}y ${rem}m`;
}

export default function EmployeeProfileView({
  employee,
  allEmployees = [],
  departments = [],
  deptById = {},
  onBack,
  onEditBasic,
  currentUser = {},
  permissions = null,
  isAr = true,
  canEdit = true,
}) {
  const { showAlert, toast } = useNotification();
  const [hrProfile, setHrProfile] = useState(() => normalizeHrProfile(employee));
  const [managerId, setManagerId] = useState(employee?.managerId || '');
  const [isSaving, setIsSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setHrProfile(normalizeHrProfile(employee));
    setManagerId(employee?.managerId || '');
    setDirty(false);
  }, [employee?.id]);

  if (!employee) return null;

  const empDeptIds = getRecordDepartmentIds(employee, departments);
  const empDepts = empDeptIds.map((id) => deptById[id]).filter(Boolean);
  const isInactive = employee.status === 'inactive' || employee.isActive === false;
  const joinDate = hrProfile.joinDate || hrProfile.hireDate || '';
  const managerOptions = allEmployees.filter(
    (e) => e.id !== employee.id && e.status !== 'inactive' && e.isActive !== false
  );

  const handleSaveProfile = async () => {
    setIsSaving(true);
    try {
      const upsertEmpFn = httpsCallable(functions, 'hrUpsertEmployeeAndUser');
      await upsertEmpFn({
        empId: employee.id,
        isNew: false,
        empPayload: {
          managerId: managerId || '',
          managerIds: managerId ? [managerId] : [],
          jobTitle: hrProfile.jobTitle?.trim() || employee.jobTitle || '',
          hrProfile: {
            ...normalizeHrProfile({ hrProfile }),
            jobTitle: hrProfile.jobTitle?.trim() || employee.jobTitle || '',
          },
        },
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      setDirty(false);
      toast.success(isAr ? 'تم حفظ الملف الوظيفي بنجاح' : 'Employee profile saved');
    } catch (err) {
      console.error('Error saving employee profile:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'تعذر حفظ الملف الوظيفي.' : 'Failed to save employee profile.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          title={isAr ? 'العودة إلى جدول الموظفين' : 'Back to Employees'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          <span>{isAr ? 'العودة' : 'Back'}</span>
        </button>

        <div className="flex items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={() => onEditBasic?.(employee)}
              title={isAr ? 'تعديل البيانات الأساسية' : 'Edit Basic Info'}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
            >
              {isAr ? 'تعديل البيانات' : 'Edit Info'}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              disabled={isSaving || !dirty}
              onClick={handleSaveProfile}
              title={isAr ? 'حفظ الملف الوظيفي' : 'Save employee profile'}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold cursor-pointer"
            >
              {isSaving ? <PeacockLoader size="xxs" variant="white" inline /> : <Save className="w-3.5 h-3.5" />}
              <span>{isAr ? 'حفظ' : 'Save'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Employee Header Summary Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-start justify-between gap-4 shadow-2xs">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-brand-50 border border-brand-100 text-brand-700 flex items-center justify-center shrink-0">
            <User className="w-6 h-6" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-black text-slate-900">
                {isAr ? employee.nameAr || employee.nameEn : employee.nameEn || employee.nameAr}
              </h2>
              <CopyableCode
                code={employee.employeeCode || employee.id}
                className="!text-[11px] !font-bold"
              />
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                  isInactive
                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {isInactive ? (isAr ? 'موقوف' : 'Inactive') : (isAr ? 'نشط' : 'Active')}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-semibold">
              {hrProfile.jobTitle && (
                <span className="inline-flex items-center gap-1">
                  <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                  {hrProfile.jobTitle}
                </span>
              )}
              {joinDate && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  {joinDate} ({formatTenure(joinDate, isAr)})
                </span>
              )}
              {employee.phone && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                  <Phone className="w-3 h-3 text-slate-400" />
                  {employee.phone}
                </span>
              )}
              {employee.email && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                  <Mail className="w-3 h-3 text-slate-400" />
                  {employee.email}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {empDepts.map((dept) => {
                const theme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
                return (
                  <span
                    key={dept.id}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-bold ${theme.badge}`}
                  >
                    <Building2 className="w-3 h-3" />
                    {isAr ? dept.nameAr : dept.nameEn || dept.nameAr}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Direct Manager Selector */}
        <div className="min-w-[220px]">
          <label className="block text-[11px] font-bold text-slate-500 mb-1">
            {isAr ? 'المدير المباشر' : 'Direct Manager'}
          </label>
          <select
            disabled={!canEdit}
            value={managerId}
            onChange={(e) => {
              setManagerId(e.target.value);
              setDirty(true);
            }}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer disabled:bg-slate-100"
          >
            <option value="">{isAr ? 'بدون مدير' : 'No Manager'}</option>
            {managerOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Modular Tabbed Sections */}
      <EmployeeProfileSections
        hrProfile={hrProfile}
        onChangeHrProfile={(nextHr) => {
          setHrProfile(nextHr);
          setDirty(true);
        }}
        isAr={isAr}
        currentUser={currentUser}
        permissions={permissions}
        employeeId={employee.employeeCode || employee.id}
      />
    </div>
  );
}

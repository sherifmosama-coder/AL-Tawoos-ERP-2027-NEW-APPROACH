import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, setDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import {
  GitBranch,
  UserCheck,
  ShieldCheck,
  Building2,
  Search,
  Mail,
  X,
  Network,
  Layers,
  Copy,
  ClipboardPaste,
  KeyRound,
  Pencil,
  Eye,
  EyeOff,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth, db, functions } from '../../firebase';
import { httpsCallable } from 'firebase/functions';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import FilterToggleButton from '../FilterToggleButton';
import HairlineEmptyState from '../HairlineEmptyState';
import SearchableSelect from '../SearchableSelect';
import ScopedPermissionMatrixModal from '../ScopedPermissionMatrixModal';
import SmartOrgChartModal from './SmartOrgChartModal';
import ResponsiveModal from '../ResponsiveModal';
import MultiLoginEmailsEditor from './MultiLoginEmailsEditor';
import CopyableCode from '../CopyableCode';
import { getRecordDepartmentIds, DEPARTMENT_COLOR_MAP } from '../../utils/personnelDirectory';
import { getEmployeeManagerIds, getVisibleOrgChartEmployeeIds } from '../../utils/hrHelpers';
import { isGoogleEmailAddress } from '../../schemas/personnelSchema';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';

function parseHrOrgHash() {
  const sp = getScopedHashParams(['hr_org']);
  const st = sp.get('subTab') || sp.get('subtab') || '';
  const view = sp.get('view') || '';
  return {
    subTab: ['org_chart', 'app_users'].includes(st) ? st : 'org_chart',
    isChartOpen: view === 'chart',
  };
}

export default function HrOrgAndUsersMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showAlert } = useNotification();
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const canManageHierarchy =
    isGeneralAdmin || permissions?.actions?.['hr_org.canManageHierarchy'] === true;

  const [subTab, setSubTab] = useState(() => parseHrOrgHash().subTab); // 'org_chart' | 'app_users'
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  const [isChartOpen, setIsChartOpen] = useState(() => parseHrOrgHash().isChartOpen);

  useEffect(() => {
    const onHash = () => {
      const parsed = parseHrOrgHash();
      setSubTab(parsed.subTab);
      setIsChartOpen(parsed.isChartOpen);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    syncTabHashParams(['hr_org'], 'hr', (params) => {
      params.set('subTab', subTab);
      if (subTab === 'org_chart' && isChartOpen) {
        params.set('view', 'chart');
      } else {
        params.delete('view');
      }
    });
  }, [subTab, isChartOpen]);
  const [copiedManagers, setCopiedManagers] = useState(null); // { sourceEmpId, sourceName, managerIds: string[] }
  const [emailsModal, setEmailsModal] = useState(null); // { emp, emails: string[] }
  const [pwdModal, setPwdModal] = useState(null); // { emp, email, password, showPwd, mode }
  const [busyUser, setBusyUser] = useState(false);

  useEffect(() => {
    const unsubEmp = onSnapshot(collection(db, 'employees'), (snap) => {
      setEmployees(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubDept = onSnapshot(collection(db, 'departments'), (snap) => {
      setDepartments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      setUsers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      unsubEmp();
      unsubDept();
      unsubUsers();
    };
  }, []);

  const deptById = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.id, d])),
    [departments]
  );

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

  const visibleOrgIdSet = useMemo(() => {
    if (isGeneralAdmin) return null; // null = unrestricted (all visible)
    return new Set(getVisibleOrgChartEmployeeIds(myEmployee?.id, employees, false));
  }, [isGeneralAdmin, myEmployee, employees]);

  const visibleActiveEmployees = useMemo(() => {
    if (!visibleOrgIdSet) return activeEmployees;
    return activeEmployees.filter((e) => visibleOrgIdSet.has(e.id));
  }, [activeEmployees, visibleOrgIdSet]);

  const empById = useMemo(
    () => Object.fromEntries(visibleActiveEmployees.map((e) => [e.id, e])),
    [visibleActiveEmployees]
  );

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return visibleActiveEmployees.filter((emp) => {
      const empDeptIds = getRecordDepartmentIds(emp, departments);
      const matchesDept = deptFilter === 'all' || empDeptIds.includes(deptFilter);
      const matchesQ =
        !q ||
        (emp.nameAr || '').toLowerCase().includes(q) ||
        (emp.nameEn || '').toLowerCase().includes(q) ||
        (emp.jobTitle || '').toLowerCase().includes(q) ||
        (emp.employeeCode || '').toLowerCase().includes(q);
      return matchesDept && matchesQ;
    });
  }, [visibleActiveEmployees, departments, deptFilter, searchTerm]);

  const directReportsCountMap = useMemo(() => {
    const counts = {};
    visibleActiveEmployees.forEach((emp) => {
      const mIds = getEmployeeManagerIds(emp);
      mIds.forEach((mid) => {
        counts[mid] = (counts[mid] || 0) + 1;
      });
    });
    return counts;
  }, [visibleActiveEmployees]);

  const systemUsersList = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return employees.filter((emp) => {
      if (!emp.isSystemUser && !emp.linkedUserId) return false;
      if (visibleOrgIdSet && !visibleOrgIdSet.has(emp.id)) return false;
      const empDeptIds = getRecordDepartmentIds(emp, departments);
      const matchesDept = deptFilter === 'all' || empDeptIds.includes(deptFilter);
      const matchesQ =
        !q ||
        (emp.nameAr || '').toLowerCase().includes(q) ||
        (emp.nameEn || '').toLowerCase().includes(q) ||
        (emp.email || '').toLowerCase().includes(q) ||
        (emp.employeeCode || '').toLowerCase().includes(q);
      return matchesDept && matchesQ;
    });
  }, [employees, visibleOrgIdSet, departments, deptFilter, searchTerm]);

  const canManageAppUsers =
    isGeneralAdmin || permissions?.actions?.['hr_org.canManageAppUsers'] === true;

  const syncSystemUserFields = async (emp, empPatch = {}, userPatch = {}) => {
    try {
      const fn = httpsCallable(functions, 'hrUpsertEmployeeAndUser');
      const linkedUserId = String(emp.linkedUserId || emp.id);
      const empPayload = {
        ...emp,
        ...empPatch,
      };
      const existingUser = users.find((u) => u.id === linkedUserId) || {};
      const userPayload = {
        ...existingUser,
        id: linkedUserId,
        name: emp.nameEn || emp.nameAr || linkedUserId,
        nameAr: emp.nameAr || emp.nameEn || linkedUserId,
        email: empPayload.email || emp.email || '',
        secondaryEmail: empPayload.secondaryEmail || emp.secondaryEmail || '',
        loginEmails: empPayload.loginEmails || emp.loginEmails || [],
        role: empPayload.role || emp.role || 'standard',
        isGeneralAdmin: Boolean(empPayload.isGeneralAdmin ?? (empPayload.role === 'general_admin')),
        isActive: empPayload.isActive !== false && empPayload.status !== 'inactive',
        status: empPayload.status || (empPayload.isActive === false ? 'inactive' : 'active'),
        ...userPatch,
      };
      await fn({
        empId: emp.id,
        isNew: false,
        empPayload,
        userPayload,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      toast.success(isAr ? 'تم تحديث بيانات المستخدم بنجاح' : 'System user updated');
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر تحديث بيانات المستخدم.' : 'Failed to update system user.'),
      });
    }
  };

  const handleToggleUserActive = (emp) => {
    const currentlyActive = emp.isActive !== false && emp.status !== 'inactive';
    const nextActive = !currentlyActive;
    syncSystemUserFields(
      emp,
      { isActive: nextActive, status: nextActive ? 'active' : 'inactive' },
      { isActive: nextActive, status: nextActive ? 'active' : 'inactive' }
    );
  };

  const handleChangeUserRole = (emp, nextRole) => {
    if (!isGeneralAdmin) return;
    const isAdmin = nextRole === 'general_admin';
    syncSystemUserFields(
      emp,
      { role: nextRole, isGeneralAdmin: isAdmin },
      { role: nextRole, isGeneralAdmin: isAdmin }
    );
  };

  const handleSaveEmailsModal = async () => {
    if (!emailsModal?.emp) return;
    const clean = Array.from(
      new Set((emailsModal.emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))
    );
    if (clean.length === 0) {
      toast.error(isAr ? 'يجب إدخال بريد إلكتروني واحد على الأقل.' : 'At least one login email is required.');
      return;
    }
    setBusyUser(true);
    try {
      await syncSystemUserFields(
        emailsModal.emp,
        {
          loginEmails: clean,
          email: clean[0],
          secondaryEmail: clean[1] || '',
        },
        {
          loginEmails: clean,
          email: clean[0],
          secondaryEmail: clean[1] || '',
        }
      );
      setEmailsModal(null);
    } finally {
      setBusyUser(false);
    }
  };

  const handleDirectPasswordReset = async () => {
    if (!isGeneralAdmin || !pwdModal?.emp || !pwdModal.email) return;
    if (!pwdModal.password || pwdModal.password.length < 6) {
      toast.error(isAr ? 'كلمة المرور يجب أن لا تقل عن 6 أحرف.' : 'Password must be at least 6 characters.');
      return;
    }
    setBusyUser(true);
    try {
      const fn = httpsCallable(functions, 'createEmployeeAuthAccount');
      await fn({
        userId: String(pwdModal.emp.linkedUserId || pwdModal.emp.id),
        email: pwdModal.email,
        password: pwdModal.password,
      });
      toast.success(isAr ? 'تم تعيين كلمة المرور الجديدة بنجاح.' : 'Password reset successfully.');
      setPwdModal(null);
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر إعادة تعيين كلمة المرور.' : 'Failed to reset password.'),
      });
    } finally {
      setBusyUser(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (!isGeneralAdmin || !pwdModal?.email) return;
    setBusyUser(true);
    try {
      const fn = httpsCallable(functions, 'prepareErpPasswordReset');
      const res = await fn({
        email: pwdModal.email,
        isAr,
        origin: window.location.origin,
      });
      if (res?.data?.delivery === 'firebase_default_fallback') {
        await sendPasswordResetEmail(auth, pwdModal.email, { url: window.location.origin });
      }
      toast.success(isAr ? `تم إرسال رابط إعادة التعيين إلى ${pwdModal.email}` : `Reset link sent to ${pwdModal.email}`);
      setPwdModal(null);
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر إرسال رابط إعادة التعيين.' : 'Failed to send reset link.'),
      });
    } finally {
      setBusyUser(false);
    }
  };

  const persistManagerIds = async (empId, nextManagerIds) => {
    if (!canManageHierarchy) return;
    const clean = Array.from(new Set(nextManagerIds.filter((id) => id && id !== empId)));
    try {
      const updateOrgFn = httpsCallable(functions, 'hrUpdateOrgHierarchy');
      await updateOrgFn({
        empId,
        managerIds: clean,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      toast.success(isAr ? 'تم تحديث المديرين المباشرين بنجاح' : 'Direct managers updated');
    } catch (err) {
      console.error('Failed to update managers:', err);
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر تحديث المدير المباشر.' : 'Failed to update direct manager.'),
      });
    }
  };

  const handleAddManager = (emp, managerIdToAdd) => {
    if (!managerIdToAdd || managerIdToAdd === emp.id) return;
    const current = getEmployeeManagerIds(emp);
    if (current.includes(managerIdToAdd)) return;
    persistManagerIds(emp.id, [...current, managerIdToAdd]);
  };

  const handleRemoveManager = (emp, managerIdToRemove) => {
    const current = getEmployeeManagerIds(emp);
    persistManagerIds(
      emp.id,
      current.filter((id) => id !== managerIdToRemove)
    );
  };

  const handleCopyManagers = (emp) => {
    const ids = getEmployeeManagerIds(emp);
    if (ids.length === 0) return;
    const sourceName = isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr;
    setCopiedManagers({ sourceEmpId: emp.id, sourceName, managerIds: ids });
    toast.info(
      isAr
        ? `تم نسخ ${ids.length} مدير من ${sourceName}`
        : `Copied ${ids.length} manager(s) from ${sourceName}`
    );
  };

  const handlePasteManagers = (emp) => {
    if (!copiedManagers?.managerIds?.length) return;
    const filtered = copiedManagers.managerIds.filter((id) => id && id !== emp.id);
    if (filtered.length === 0) return;
    persistManagerIds(emp.id, filtered);
  };

  const activeFilterCount = (searchTerm.trim() ? 1 : 0) + (deptFilter !== 'all' ? 1 : 0);

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'الهيكل والمستخدمون' : 'Org & Users'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            {
              id: 'org_chart',
              icon: GitBranch,
              label: isAr ? 'الهيكل الإداري' : 'Org Hierarchy',
            },
            {
              id: 'app_users',
              icon: UserCheck,
              label: isAr ? `مستخدمو النظام (${systemUsersList.length})` : `App Users (${systemUsersList.length})`,
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 relative z-10">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative">
              <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث...' : 'Search...'}
                title={isAr ? 'بحث بالاسم أو المسمى الوظيفي أو الكود' : 'Search by name, title, or code'}
                className="w-60 ps-8 pe-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManageHierarchy && subTab === 'org_chart' && copiedManagers && (
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold"
                  title={
                    isAr
                      ? `منسوخ (${copiedManagers.managerIds.length}) من ${copiedManagers.sourceName}`
                      : `Copied (${copiedManagers.managerIds.length}) from ${copiedManagers.sourceName}`
                  }
                >
                  <Copy className="w-3 h-3 text-indigo-600" />
                  <span>
                    {isAr
                      ? `منسوخ (${copiedManagers.managerIds.length})`
                      : `Copied (${copiedManagers.managerIds.length})`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCopiedManagers(null)}
                    className="ms-0.5 text-indigo-400 hover:text-rose-600 cursor-pointer"
                    title={isAr ? 'مسح' : 'Clear'}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              <FilterToggleButton
                size="sm"
                isOpen={isFiltersOpen}
                onClick={() => setIsFiltersOpen((v) => !v)}
                activeCount={activeFilterCount}
                isAr={isAr}
              />
              {subTab === 'org_chart' && (
                <button
                  type="button"
                  onClick={() => setIsChartOpen(true)}
                  title={isAr ? 'عرض الهيكل الإداري المرئي' : 'Open visual org chart'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold cursor-pointer"
                >
                  <Network className="w-3.5 h-3.5" />
                  <span>{isAr ? 'الهيكل المرئي' : 'Org Chart'}</span>
                </button>
              )}
            </div>
          </div>

          {isFiltersOpen && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-wrap gap-3 text-xs">
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                title={isAr ? 'تصفية حسب القسم' : 'Filter by department'}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold cursor-pointer"
              >
                <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isAr ? d.nameAr : d.nameEn || d.nameAr}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Subtab 1: Managerial Hierarchy Assignment Table */}
          {subTab === 'org_chart' && (
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-extrabold">
                  <tr>
                    <th className="py-2.5 px-4 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                    <th className="py-2.5 px-3 text-start" title={isAr ? 'القسم والمسمى الوظيفي' : 'Department and job title'}>{isAr ? 'القسم / المسمى' : 'Dept / Title'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'المرؤوسون' : 'Reports'}</th>
                    <th className="py-2.5 px-4 text-start min-w-[300px]" title={isAr ? 'المديرون المباشرون للموظف' : 'Employee direct manager(s)'}>
                      {isAr ? 'المدير المباشر' : 'Direct Managers'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEmployees.map((emp) => {
                    const empDepts = getRecordDepartmentIds(emp, departments)
                      .map((id) => deptById[id])
                      .filter(Boolean);
                    const assignedIds = getEmployeeManagerIds(emp);
                    const reportsCount = directReportsCountMap[emp.id] || 0;
                    const availableOptions = visibleActiveEmployees
                      .filter((m) => m.id !== emp.id && !assignedIds.includes(m.id))
                      .map((m) => ({
                        value: m.id,
                        label: isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr,
                        sublabel: [m.jobTitle, m.employeeCode].filter(Boolean).join(' · '),
                      }));

                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-2.5 px-4">
                          <div className="font-black text-slate-900">
                            {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                          </div>
                          <div className="mt-0.5" dir="ltr">
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1">
                            {empDepts.map((dept) => {
                              const theme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
                              return (
                                <span
                                  key={dept.id}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[10px] font-bold ${theme.badge}`}
                                >
                                  <Building2 className="w-2.5 h-2.5" />
                                  {isAr ? dept.nameAr : dept.nameEn || dept.nameAr}
                                </span>
                              );
                            })}
                          </div>
                          {emp.jobTitle && (
                            <div className="text-[11px] text-slate-600 font-semibold mt-0.5">{emp.jobTitle}</div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-center">
                          {reportsCount > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-100 text-[10px] font-extrabold">
                              {reportsCount}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        <td className="py-2.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {assignedIds.length === 0 ? (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-500 text-[10px] font-bold"
                                title={isAr ? 'مستوى قيادي بدون مدير مباشر' : 'Top-level role with no direct manager'}
                              >
                                {isAr ? 'مستوى قيادي' : 'Top Level'}
                              </span>
                            ) : (
                              assignedIds.map((mid) => {
                                const mObj = empById[mid];
                                const label = mObj
                                  ? (isAr ? mObj.nameAr || mObj.nameEn : mObj.nameEn || mObj.nameAr)
                                  : mid;
                                return (
                                  <span
                                    key={mid}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold"
                                  >
                                    {assignedIds.length > 1 && <Layers className="w-3 h-3 text-indigo-500" />}
                                    <span>{label}</span>
                                    {canManageHierarchy && (
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveManager(emp, mid)}
                                        className="ms-0.5 text-indigo-400 hover:text-rose-600 cursor-pointer"
                                        title={isAr ? 'إزالة المدير' : 'Remove manager'}
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </span>
                                );
                              })
                            )}

                            {canManageHierarchy && availableOptions.length > 0 && (
                              <div className="w-52">
                                <SearchableSelect
                                  value=""
                                  onChange={(val) => handleAddManager(emp, val)}
                                  options={availableOptions}
                                  placeholder={isAr ? 'إضافة مدير' : 'Add manager'}
                                  isAr={isAr}
                                  allowWrap={true}
                                />
                              </div>
                            )}

                            {canManageHierarchy && (
                              <div className="inline-flex items-center gap-1 ms-auto">
                                {assignedIds.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleCopyManagers(emp)}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-brand-700 cursor-pointer transition"
                                    title={isAr ? 'نسخ المديرين' : 'Copy managers'}
                                    aria-label={isAr ? 'نسخ المديرين' : 'Copy managers'}
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {copiedManagers && copiedManagers.sourceEmpId !== emp.id && (
                                  <button
                                    type="button"
                                    onClick={() => handlePasteManagers(emp)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-extrabold cursor-pointer transition"
                                    title={isAr ? `لصق (${copiedManagers.managerIds.length}) مدير` : `Paste ${copiedManagers.managerIds.length} manager(s)`}
                                  >
                                    <ClipboardPaste className="w-3 h-3" />
                                    <span>{isAr ? 'لصق' : 'Paste'}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredEmployees.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد نتائج' : 'No Results'}
                          subtitle={
                            isAr
                              ? 'لا يوجد موظفون مطابقون لمعايير البحث'
                              : 'No matching employees found'
                          }
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Subtab 2: App Users & Access */}
          {subTab === 'app_users' && (
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-extrabold">
                  <tr>
                    <th className="py-2.5 px-4 text-start">{isAr ? 'المستخدم' : 'User'}</th>
                    <th className="py-2.5 px-3 text-start" title={isAr ? 'البريد الإلكتروني لتسجيل الدخول' : 'Login email address'}>{isAr ? 'البريد' : 'Emails'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الأقسام' : 'Departments'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'الدور' : 'Role'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    {(canManageAppUsers || isGeneralAdmin) && (
                      <th className="py-2.5 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {systemUsersList.map((emp) => {
                    const isAdmin = emp.isGeneralAdmin || emp.role === 'general_admin';
                    const isActive = emp.isActive !== false && emp.status !== 'inactive';
                    const empDepts = getRecordDepartmentIds(emp, departments)
                      .map((id) => deptById[id])
                      .filter(Boolean);
                    const allEmails = Array.from(
                      new Set([
                        ...(Array.isArray(emp.loginEmails) ? emp.loginEmails : []),
                        emp.email,
                        emp.secondaryEmail,
                      ].map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))
                    );
                    return (
                      <tr key={emp.id} className={`hover:bg-slate-50/70 ${!isActive ? 'opacity-65 bg-slate-50/40' : ''}`}>
                        <td className="py-2.5 px-4">
                          <div className="font-black text-slate-900">
                            {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                          </div>
                          <div className="mt-0.5" dir="ltr">
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-start gap-1.5" dir="ltr">
                            <div className="space-y-0.5">
                              {allEmails.length > 0 ? (
                                allEmails.map((em) => (
                                  <div key={em} className="inline-flex items-center gap-1 me-2">
                                    <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                                    <CopyableCode code={em} className="text-[11px] text-slate-700" />
                                  </div>
                                ))
                              ) : (
                                <span className="font-mono text-[11px] text-slate-400">—</span>
                              )}
                            </div>
                            {canManageAppUsers && (
                              <button
                                type="button"
                                onClick={() => setEmailsModal({ emp, emails: allEmails })}
                                title={isAr ? 'تعديل حسابات البريد' : 'Edit login emails'}
                                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1">
                            {empDepts.map((dept) => {
                              const theme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
                              return (
                                <span
                                  key={dept.id}
                                  className={`px-2 py-0.5 rounded border text-[10px] font-bold ${theme.badge}`}
                                >
                                  {isAr ? dept.nameAr : dept.nameEn || dept.nameAr}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {isGeneralAdmin ? (
                            <select
                              value={isAdmin ? 'general_admin' : 'standard'}
                              onChange={(e) => handleChangeUserRole(emp, e.target.value)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-extrabold border cursor-pointer ${
                                isAdmin
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                  : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              <option value="standard">{isAr ? 'مستخدم' : 'Standard'}</option>
                              <option value="general_admin">{isAr ? 'مدير عام' : 'General Admin'}</option>
                            </select>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                isAdmin
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {isAdmin ? (isAr ? 'مدير عام' : 'General Admin') : (isAr ? 'مستخدم' : 'Standard')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {canManageAppUsers ? (
                            <button
                              type="button"
                              onClick={() => handleToggleUserActive(emp)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border cursor-pointer transition ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                              }`}
                              title={isAr ? 'انقر لتفعيل أو إيقاف الحساب' : 'Click to toggle active status'}
                            >
                              {isActive ? (isAr ? 'نشط' : 'Active') : (isAr ? 'موقوف' : 'Inactive')}
                            </button>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {isActive ? (isAr ? 'نشط' : 'Active') : (isAr ? 'موقوف' : 'Inactive')}
                            </span>
                          )}
                        </td>
                        {(canManageAppUsers || isGeneralAdmin) && (
                          <td className="py-2.5 px-3 text-end">
                            {isGeneralAdmin && allEmails.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nonGoogle = allEmails.find((em) => !isGoogleEmailAddress(em)) || allEmails[0];
                                  setPwdModal({
                                    emp,
                                    emails: allEmails,
                                    email: nonGoogle,
                                    password: '',
                                    showPwd: false,
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold cursor-pointer"
                                title={isAr ? 'إعادة تعيين كلمة المرور' : 'Reset Password'}
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>{isAr ? 'كلمة المرور' : 'Reset Password'}</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {systemUsersList.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا يوجد مستخدمون' : 'No Users'}
                          subtitle={
                            isAr
                              ? 'لا يوجد مستخدمو نظام مسجلون'
                              : 'No app users found'
                          }
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <SmartOrgChartModal
        isOpen={isChartOpen}
        onClose={() => setIsChartOpen(false)}
        employees={visibleActiveEmployees}
        departments={departments}
        deptById={deptById}
        isAr={isAr}
      />

      {isMatrixOpen && (
        <ScopedPermissionMatrixModal
          isOpen={isMatrixOpen}
          onClose={() => setIsMatrixOpen(false)}
          users={users}
          departments={departments}
          currentUser={currentUser}
        />
      )}

      {emailsModal && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setEmailsModal(null)}
          title={`${isAr ? 'تعديل بريد الدخول — ' : 'Edit Login Emails — '}${isAr ? emailsModal.emp.nameAr || emailsModal.emp.nameEn : emailsModal.emp.nameEn || emailsModal.emp.nameAr}`}
          maxWidthClass="sm:max-w-lg"
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <MultiLoginEmailsEditor
              emails={emailsModal.emails}
              onChange={(nextList) => setEmailsModal((p) => ({ ...p, emails: nextList }))}
              isAr={isAr}
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEmailsModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busyUser}
                onClick={handleSaveEmailsModal}
                className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}

      {pwdModal && isGeneralAdmin && (
        <ResponsiveModal
          isOpen
          isAr={isAr}
          onClose={() => setPwdModal(null)}
          title={`${isAr ? 'إعادة تعيين كلمة المرور — ' : 'Reset Password — '}${isAr ? pwdModal.emp.nameAr || pwdModal.emp.nameEn : pwdModal.emp.nameEn || pwdModal.emp.nameAr}`}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
            <label className="block space-y-1 font-bold text-slate-700">
              <span>{isAr ? 'البريد الإلكتروني' : 'Target Email'}</span>
              <select
                dir="ltr"
                value={pwdModal.email}
                onChange={(e) => setPwdModal((p) => ({ ...p, email: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white"
              >
                {pwdModal.emails.map((em) => (
                  <option key={em} value={em}>{em}</option>
                ))}
              </select>
            </label>

            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
              <div className="font-bold text-amber-900">
                {isAr ? 'تعيين كلمة مرور جديدة مباشرة' : 'Set New Password Directly'}
              </div>
              <div className="relative">
                <input
                  type={pwdModal.showPwd ? 'text' : 'password'}
                  dir="ltr"
                  value={pwdModal.password}
                  onChange={(e) => setPwdModal((p) => ({ ...p, password: e.target.value }))}
                  placeholder="••••••••"
                  className="w-full ps-3 pe-9 py-2 bg-white border border-amber-300 rounded-xl font-mono"
                />
                <button
                  type="button"
                  onClick={() => setPwdModal((p) => ({ ...p, showPwd: !p.showPwd }))}
                  className="p-1 text-slate-400 hover:text-slate-700 absolute end-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  {pwdModal.showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                disabled={busyUser || !pwdModal.password}
                onClick={handleDirectPasswordReset}
                className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {isAr ? 'حفظ كلمة المرور الجديدة' : 'Apply New Password'}
              </button>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-2">
              <button
                type="button"
                disabled={busyUser}
                onClick={handleSendResetEmail}
                className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {isAr ? 'إرسال رابط إعادة التعيين عبر البريد' : 'Send Branded Reset Email'}
              </button>
            </div>
          </div>
        </ResponsiveModal>
      )}
    </div>
  );
}

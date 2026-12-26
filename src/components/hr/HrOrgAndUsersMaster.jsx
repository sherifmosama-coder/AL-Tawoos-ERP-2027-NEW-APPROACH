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
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { httpsCallable } from 'firebase/functions';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import FilterToggleButton from '../FilterToggleButton';
import HairlineEmptyState from '../HairlineEmptyState';
import SearchableSelect from '../SearchableSelect';
import ScopedPermissionMatrixModal from '../ScopedPermissionMatrixModal';
import SmartOrgChartModal from './SmartOrgChartModal';
import CopyableCode from '../CopyableCode';
import { getRecordDepartmentIds, DEPARTMENT_COLOR_MAP } from '../../utils/personnelDirectory';
import { getEmployeeManagerIds } from '../../utils/hrHelpers';

export default function HrOrgAndUsersMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showAlert } = useNotification();
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const canManageHierarchy =
    isGeneralAdmin || permissions?.actions?.['hr_org.canManageHierarchy'] === true;

  const [subTab, setSubTab] = useState('org_chart'); // 'org_chart' | 'app_users'
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  const [isChartOpen, setIsChartOpen] = useState(false);
  const [copiedManagers, setCopiedManagers] = useState(null); // { sourceEmpId, sourceName, managerIds: string[] }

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

  const empById = useMemo(
    () => Object.fromEntries(activeEmployees.map((e) => [e.id, e])),
    [activeEmployees]
  );

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeEmployees.filter((emp) => {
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
  }, [activeEmployees, departments, deptFilter, searchTerm]);

  const directReportsCountMap = useMemo(() => {
    const counts = {};
    activeEmployees.forEach((emp) => {
      const mIds = getEmployeeManagerIds(emp);
      mIds.forEach((mid) => {
        counts[mid] = (counts[mid] || 0) + 1;
      });
    });
    return counts;
  }, [activeEmployees]);

  const systemUsersList = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeEmployees.filter((emp) => {
      if (!emp.isSystemUser) return false;
      const empDeptIds = getRecordDepartmentIds(emp, departments);
      const matchesDept = deptFilter === 'all' || empDeptIds.includes(deptFilter);
      const matchesQ =
        !q ||
        (emp.nameAr || '').toLowerCase().includes(q) ||
        (emp.nameEn || '').toLowerCase().includes(q) ||
        (emp.email || '').toLowerCase().includes(q);
      return matchesDept && matchesQ;
    });
  }, [activeEmployees, departments, deptFilter, searchTerm]);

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
                    const availableOptions = activeEmployees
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
                    <th className="py-2.5 px-3 text-start" title={isAr ? 'البريد الإلكتروني لتسجيل الدخول' : 'Login email address'}>{isAr ? 'البريد' : 'Email'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الأقسام' : 'Departments'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'الدور' : 'Role'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {systemUsersList.map((emp) => {
                    const isAdmin = emp.isGeneralAdmin || emp.role === 'general_admin';
                    const empDepts = getRecordDepartmentIds(emp, departments)
                      .map((id) => deptById[id])
                      .filter(Boolean);
                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-black text-slate-900">
                            {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                          </div>
                          <div className="mt-0.5" dir="ltr">
                            <CopyableCode code={emp.employeeCode || emp.id} />
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center gap-1" dir="ltr">
                            <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                            {emp.email ? (
                              <CopyableCode code={emp.email} className="text-[11px] text-slate-700" />
                            ) : (
                              <span className="font-mono text-[11px] text-slate-400">—</span>
                            )}
                          </div>
                          {emp.secondaryEmail && (
                            <div className="mt-0.5" dir="ltr">
                              <CopyableCode code={emp.secondaryEmail} />
                            </div>
                          )}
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
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                              isAdmin
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {isAdmin ? (isAr ? 'مدير عام' : 'General Admin') : (isAr ? 'مستخدم' : 'Standard')}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {systemUsersList.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-4">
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
        employees={activeEmployees}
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
    </div>
  );
}

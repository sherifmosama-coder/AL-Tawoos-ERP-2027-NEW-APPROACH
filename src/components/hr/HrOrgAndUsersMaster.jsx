import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, setDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import {
  GitBranch,
  UserCheck,
  ShieldCheck,
  Building2,
  Users,
  Search,
  Mail,
} from 'lucide-react';
import { db } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import FilterToggleButton from '../FilterToggleButton';
import ScopedPermissionMatrixModal from '../ScopedPermissionMatrixModal';
import { getRecordDepartmentIds, DEPARTMENT_COLOR_MAP } from '../../utils/personnelDirectory';

export default function HrOrgAndUsersMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showAlert } = useNotification();
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const [subTab, setSubTab] = useState('org_chart'); // 'org_chart' | 'app_users'
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);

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

  const directReportsMap = useMemo(() => {
    const map = {};
    activeEmployees.forEach((emp) => {
      const mid = emp.managerId || '__root__';
      if (!map[mid]) map[mid] = [];
      map[mid].push(emp);
    });
    return map;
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

  const handleAssignManager = async (empId, nextManagerId) => {
    if (!isGeneralAdmin && permissions?.actions?.['employees.canEdit'] === false) return;
    if (empId === nextManagerId) return;
    try {
      await setDoc(
        doc(db, 'employees', empId),
        { managerId: nextManagerId || '', updatedAt: serverTimestamp() },
        { merge: true }
      );
      toast({
        variant: 'success',
        message: isAr ? 'تم تحديث المدير المباشر' : 'Direct manager updated',
      });
    } catch (err) {
      console.error('Failed to assign manager:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'تعذر تحديث المدير المباشر.' : 'Failed to update direct manager.',
      });
    }
  };

  const renderTreeNodes = (parentId, depth = 0) => {
    const nodes = (directReportsMap[parentId] || []).filter((n) =>
      filteredEmployees.some((f) => f.id === n.id)
    );
    if (nodes.length === 0 || depth > 5) return null;

    return (
      <div className={depth > 0 ? 'ms-6 ps-3 border-s-2 border-slate-200 space-y-2 mt-2' : 'space-y-2'}>
        {nodes.map((emp) => {
          const childrenCount = (directReportsMap[emp.id] || []).length;
          const empDepts = getRecordDepartmentIds(emp, departments)
            .map((id) => deptById[id])
            .filter(Boolean);

          return (
            <div key={emp.id}>
              <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:border-brand-200 transition">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black text-slate-900">
                      {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-slate-400">
                      {emp.employeeCode || emp.id}
                    </span>
                    {childrenCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-brand-50 text-brand-700 border border-brand-100 text-[10px] font-extrabold">
                        {childrenCount} {isAr ? 'مرؤوس' : 'reports'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-600 font-semibold">
                    {emp.jobTitle && <span>{emp.jobTitle}</span>}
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
                </div>

                <select
                  value={emp.managerId || ''}
                  onChange={(e) => handleAssignManager(emp.id, e.target.value)}
                  className="px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                  aria-label={isAr ? 'المدير المباشر' : 'Direct Manager'}
                >
                  <option value="">{isAr ? 'مستوى قيادي / بدون مدير' : 'Top Level / No Manager'}</option>
                  {activeEmployees
                    .filter((m) => m.id !== emp.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr}
                      </option>
                    ))}
                </select>
              </div>
              {renderTreeNodes(emp.id, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  const activeFilterCount = (searchTerm.trim() ? 1 : 0) + (deptFilter !== 'all' ? 1 : 0);

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'الهيكل الإداري والمستخدمون' : 'Org Hierarchy & App Users'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            {
              id: 'org_chart',
              icon: GitBranch,
              label: isAr ? 'الهيكل الإداري' : 'Managerial Hierarchy',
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
                placeholder={isAr ? 'بحث بالاسم أو المسمى الوظيفي...' : 'Search name or title...'}
                className="w-60 ps-8 pe-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <FilterToggleButton
                size="sm"
                isOpen={isFiltersOpen}
                onClick={() => setIsFiltersOpen((v) => !v)}
                activeCount={activeFilterCount}
                isAr={isAr}
              />
              {isGeneralAdmin && subTab === 'app_users' && (
                <button
                  type="button"
                  onClick={() => setIsMatrixOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'مصفوفة الصلاحيات' : 'Permissions Matrix'}</span>
                </button>
              )}
            </div>
          </div>

          {isFiltersOpen && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-wrap gap-3 text-xs">
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold cursor-pointer"
              >
                <option value="all">{isAr ? 'جميع الأقسام' : 'All Departments'}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isAr ? d.nameAr : d.nameEn || d.nameAr}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Subtab 1: Managerial Hierarchy */}
          {subTab === 'org_chart' && (
            <div className="space-y-2">
              {filteredEmployees.length === 0 ? (
                <div className="py-10 text-center text-slate-400 font-bold text-xs">
                  {isAr ? 'لا يوجد موظفون مطابقون.' : 'No matching employees.'}
                </div>
              ) : (
                renderTreeNodes('__root__', 0)
              )}
            </div>
          )}

          {/* Subtab 2: App Users & Access */}
          {subTab === 'app_users' && (
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-extrabold">
                  <tr>
                    <th className="py-2.5 px-4 text-start">{isAr ? 'المستخدم' : 'User'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'البريد الإلكتروني' : 'Login Email'}</th>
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
                          <div className="font-mono text-[10px] text-slate-400">{emp.employeeCode || emp.id}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                          <div className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 text-slate-400" />
                            <span>{emp.email || '—'}</span>
                          </div>
                          {emp.secondaryEmail && (
                            <div className="text-[10px] text-slate-400">{emp.secondaryEmail}</div>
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
                      <td colSpan={4} className="py-8 text-center text-slate-400 font-bold">
                        {isAr ? 'لا يوجد مستخدمو نظام مسجلون.' : 'No app users found.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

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

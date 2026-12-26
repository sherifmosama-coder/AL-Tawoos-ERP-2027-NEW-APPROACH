import React, { useState, useMemo } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  GitBranch,
  ChevronDown,
  ChevronRight,
  Building2,
  Users,
  Search,
  Layers,
} from 'lucide-react';
import { getEmployeeManagerIds } from '../../utils/hrHelpers';
import { getRecordDepartmentIds, DEPARTMENT_COLOR_MAP } from '../../utils/personnelDirectory';
import CopyableCode from '../CopyableCode';

function OrgNodeCard({
  emp,
  childrenMap,
  deptById,
  departments,
  isAr,
  collapsedSet,
  onToggleCollapse,
  searchTerm,
  ancestors,
  depth,
}) {
  const managerIds = getEmployeeManagerIds(emp);
  const directChildren = (childrenMap[emp.id] || []).filter((c) => !ancestors.has(c.id));
  const isCollapsed = collapsedSet.has(emp.id);
  const hasChildren = directChildren.length > 0 && depth < 6;
  const empDepts = getRecordDepartmentIds(emp, departments)
    .map((id) => deptById[id])
    .filter(Boolean);

  const q = searchTerm.trim().toLowerCase();
  const isMatch =
    Boolean(q) &&
    ((emp.nameAr || '').toLowerCase().includes(q) ||
      (emp.nameEn || '').toLowerCase().includes(q) ||
      (emp.jobTitle || '').toLowerCase().includes(q) ||
      (emp.employeeCode || '').toLowerCase().includes(q));

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(emp.id);

  return (
    <div className="flex flex-col items-center">
      {/* Node Card */}
      <div
        className={`relative min-w-[210px] max-w-[240px] rounded-2xl border bg-white px-3.5 py-3 shadow-xs transition ${
          isMatch
            ? 'border-brand-600 ring-2 ring-brand-200 bg-brand-50/40'
            : depth === 0
              ? 'border-brand-300'
              : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-black text-slate-900 break-words">
              {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
            </div>
            {emp.jobTitle && (
              <div className="text-[11px] font-semibold text-slate-600 mt-0.5 break-words">
                {emp.jobTitle}
              </div>
            )}
            <div className="mt-0.5" dir="ltr">
              <CopyableCode code={emp.employeeCode || emp.id} />
            </div>
          </div>
          {hasChildren && (
            <button
              type="button"
              onClick={() => onToggleCollapse(emp.id)}
              className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
              title={isCollapsed ? (isAr ? 'توسيع' : 'Expand') : (isAr ? 'طي' : 'Collapse')}
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 mt-2">
          {empDepts.slice(0, 2).map((dept) => {
            const theme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
            return (
              <span
                key={dept.id}
                className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[9px] font-bold ${theme.badge}`}
              >
                <Building2 className="w-2.5 h-2.5" />
                {isAr ? dept.nameAr : dept.nameEn || dept.nameAr}
              </span>
            );
          })}
          {directChildren.length > 0 && (
            <span
              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-brand-50 text-brand-700 border border-brand-100 text-[9px] font-extrabold"
              title={isAr ? `عدد المرؤوسين المباشرين: ${directChildren.length}` : `Direct reports: ${directChildren.length}`}
            >
              <Users className="w-2.5 h-2.5" />
              {directChildren.length}
            </span>
          )}
          {managerIds.length > 1 && (
            <span
              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[9px] font-extrabold"
              title={isAr ? `يتبع ${managerIds.length} مديرين` : `Reports to ${managerIds.length} managers`}
            >
              <Layers className="w-2.5 h-2.5" />
              {managerIds.length}
            </span>
          )}
        </div>
      </div>

      {/* Children Connector & Branch */}
      {hasChildren && !isCollapsed && (
        <div className="flex flex-col items-center">
          <div className="w-px h-5 bg-slate-300" />
          <div className="relative flex items-start gap-4 pt-4">
            {directChildren.length > 1 && (
              <div className="absolute top-0 inset-x-12 h-px bg-slate-300" />
            )}
            {directChildren.map((child) => (
              <div key={`${emp.id}->${child.id}`} className="relative flex flex-col items-center">
                <div className="absolute -top-4 w-px h-4 bg-slate-300" />
                <OrgNodeCard
                  emp={child}
                  childrenMap={childrenMap}
                  deptById={deptById}
                  departments={departments}
                  isAr={isAr}
                  collapsedSet={collapsedSet}
                  onToggleCollapse={onToggleCollapse}
                  searchTerm={searchTerm}
                  ancestors={nextAncestors}
                  depth={depth + 1}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function SmartOrgChartModal({
  isOpen,
  onClose,
  employees = [],
  departments = [],
  deptById = {},
  isAr = true,
}) {
  const [zoom, setZoom] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [collapsedSet, setCollapsedSet] = useState(() => new Set());

  const { roots, childrenMap, multiManagerCount } = useMemo(() => {
    const activeIds = new Set(employees.map((e) => e.id));
    const cMap = {};
    const rList = [];
    let multiCount = 0;

    employees.forEach((emp) => {
      const mIds = getEmployeeManagerIds(emp).filter((mid) => activeIds.has(mid));
      if (mIds.length > 1) multiCount += 1;
      if (mIds.length === 0) {
        rList.push(emp);
      } else {
        mIds.forEach((mid) => {
          if (!cMap[mid]) cMap[mid] = [];
          cMap[mid].push(emp);
        });
      }
    });

    return {
      roots: rList.length > 0 ? rList : employees.slice(0, 1),
      childrenMap: cMap,
      multiManagerCount: multiCount,
    };
  }, [employees]);

  if (!isOpen) return null;

  const toggleCollapse = (id) => {
    setCollapsedSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const collapseAll = () => {
    setCollapsedSet(new Set(employees.map((e) => e.id)));
  };

  const expandAll = () => {
    setCollapsedSet(new Set());
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="bg-slate-50 rounded-3xl shadow-2xl border border-slate-200 w-full max-w-[96vw] h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-brand-50 text-brand-700 border border-brand-100">
              <GitBranch className="w-4 h-4" />
            </div>
            <div>
              <h3
                className="text-sm font-black text-slate-900"
                title={isAr ? 'الهيكل الإداري المرئي التفاعلي' : 'Interactive smart managerial org chart'}
              >
                {isAr ? 'الهيكل الإداري' : 'Org Chart'}
              </h3>
              <p
                className="text-[11px] font-semibold text-slate-500"
                title={
                  isAr
                    ? `${employees.length} موظف نشط${multiManagerCount > 0 ? ` · ${multiManagerCount} يتبعون أكثر من مدير` : ''}`
                    : `${employees.length} active staff${multiManagerCount > 0 ? ` · ${multiManagerCount} reporting to multiple managers` : ''}`
                }
              >
                {isAr
                  ? `${employees.length} نشط${multiManagerCount > 0 ? ` · ${multiManagerCount} متعدد المدير` : ''}`
                  : `${employees.length} active${multiManagerCount > 0 ? ` · ${multiManagerCount} multi-mgr` : ''}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث...' : 'Search...'}
                title={isAr ? 'تمييز موظف في الهيكل بالاسم أو الكود أو المسمى' : 'Highlight staff by name, code, or title'}
                className="w-44 ps-8 pe-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden text-[11px] font-bold">
              <button
                type="button"
                onClick={expandAll}
                title={isAr ? 'توسيع جميع الفروع' : 'Expand all branches'}
                className="px-2.5 py-1.5 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                {isAr ? 'توسيع الكل' : 'Expand All'}
              </button>
              <div className="w-px h-4 bg-slate-200" />
              <button
                type="button"
                onClick={collapseAll}
                title={isAr ? 'طي جميع الفروع' : 'Collapse all branches'}
                className="px-2.5 py-1.5 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                {isAr ? 'طي الكل' : 'Collapse All'}
              </button>
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-1.5 py-1 text-xs font-mono font-bold text-slate-700">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.45, Math.round((z - 0.1) * 100) / 100))}
                title={isAr ? 'تصغير' : 'Zoom Out'}
                className="p-1 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="min-w-[42px] text-center">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.1) * 100) / 100))}
                title={isAr ? 'تكبير' : 'Zoom In'}
                className="p-1 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="p-1 hover:bg-slate-100 rounded-lg cursor-pointer"
                title={isAr ? 'إعادة ضبط' : 'Reset'}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              title={isAr ? 'إغلاق' : 'Close'}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Chart Canvas */}
        <div className="flex-1 overflow-auto p-8">
          <div
            className="inline-flex items-start justify-center gap-8 min-w-full origin-top transition-transform duration-150"
            style={{ transform: `scale(${zoom})` }}
          >
            {roots.map((rootEmp) => (
              <OrgNodeCard
                key={rootEmp.id}
                emp={rootEmp}
                childrenMap={childrenMap}
                deptById={deptById}
                departments={departments}
                isAr={isAr}
                collapsedSet={collapsedSet}
                onToggleCollapse={toggleCollapse}
                searchTerm={searchTerm}
                ancestors={new Set()}
                depth={0}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

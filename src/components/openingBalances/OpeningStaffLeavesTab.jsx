import React, { useEffect, useState, useMemo } from 'react';
import { collection, doc, getDocs, query, where, writeBatch, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import { Save, Search, Send, Info, CalendarClock, Lock, Unlock } from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import HrNumberInput from '../hr/HrNumberInput';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_SESSIONS_COLLECTION,
  OPENING_RECORDS_COLLECTION,
  isOpeningAdmin,
} from '../../utils/openingBalancesSchema';
import {
  computeLeaveEncashmentAmount,
  normalizeOpeningLeaveCarryover,
} from '../../utils/hrDrop2And3Helpers';
import { normalizeSalaryStructure } from '../../utils/hrPayrollHelpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Opening Balances — Staff Annual Leave Carryover (`ob_staff_leaves`).
 * - Strictly Annual leave only (NOT casual or sick).
 * - Strictly Encash-Only (cannot be taken as leave days).
 * - Zero GL / Suspense 20105 impact until encashed & disbursed via Payroll.
 */
export default function OpeningStaffLeavesTab({
  session,
  openingConfig,
  currentUser,
  isAr = true,
  isLocked = false,
  isGloballyLocked = false,
}) {
  const { showAlert, showConfirm, showToast } = useNotification();
  const isAdmin = isOpeningAdmin(currentUser);
  const [unlocking, setUnlocking] = useState(false);
  const defaultPriorYear = useMemo(() => {
    const cut = String(openingConfig?.cutoverDate || '');
    const y = Number(cut.slice(0, 4));
    return Number.isFinite(y) && y > 2000 ? y - 1 : new Date().getFullYear() - 1;
  }, [openingConfig?.cutoverDate]);

  const [employees, setEmployees] = useState([]);
  const [departmentsMap, setDepartmentsMap] = useState({});
  const [drafts, setDrafts] = useState({});
  const [dirty, setDirty] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'employees')),
      getDocs(collection(db, 'departments')),
      getDocs(query(collection(db, OPENING_RECORDS_COLLECTION), where('tabId', '==', 'staff_leaves'))),
    ])
      .then(([empSnap, deptSnap, recSnap]) => {
        const dMap = {};
        deptSnap.docs.forEach((d) => {
          dMap[d.id] = { id: d.id, ...(d.data() || {}) };
        });
        setDepartmentsMap(dMap);

        const recRowsMap = {};
        recSnap.docs.forEach((d) => {
          const r = d.data() || {};
          if (r.recordKind === 'staff_leave_carryover' && r.employeeId && !r.isDeleted) {
            recRowsMap[r.employeeId] = r;
          }
        });

        const list = empSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((e) => !e.isDeleted && String(e.status || 'active').toLowerCase() !== 'inactive')
          .sort((a, b) =>
            String(a.employeeCode || a.nameAr || a.id).localeCompare(
              String(b.employeeCode || b.nameAr || b.id)
            )
          );
        setEmployees(list);

        const sessionRowsMap = {};
        if (Array.isArray(session?.draftRows)) {
          session.draftRows.forEach((r) => {
            if (r?.employeeId) sessionRowsMap[r.employeeId] = r;
          });
        }

        const initDrafts = {};
        list.forEach((emp) => {
          const co = normalizeOpeningLeaveCarryover(emp);
          const sRow = recRowsMap[emp.id] || sessionRowsMap[emp.id];
          initDrafts[emp.id] = {
            year: Number(sRow?.year || co.year || defaultPriorYear) || defaultPriorYear,
            days: sRow !== undefined ? String(sRow.days ?? '') : co.days > 0 ? String(co.days) : '',
            note: sRow !== undefined ? String(sRow.note || '') : co.note || '',
            committedDays: Number(co.encashedDays || 0) + Number(co.pendingEncashDays || 0),
          };
        });
        setDrafts(initDrafts);
      })
      .catch((err) => {
        console.warn('Could not load employees for opening leave carryover:', err?.message);
      })
      .finally(() => setLoading(false));
  }, [session?.postedAt, session?.status, defaultPriorYear]);

  const setField = (empId, key, val) => {
    if (isLocked) return;
    setDrafts((prev) => ({
      ...prev,
      [empId]: {
        ...(prev[empId] || { year: defaultPriorYear, days: '', note: '', committedDays: 0 }),
        [key]: val,
      },
    }));
    setDirty(true);
  };

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => {
      const dept = departmentsMap[e.departmentId] || {};
      const hay = `${e.nameAr || ''} ${e.nameEn || ''} ${e.employeeCode || ''} ${dept.nameAr || ''} ${dept.nameEn || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [employees, departmentsMap, searchTerm]);

  const totals = useMemo(() => {
    let empWithDays = 0;
    let totalDays = 0;
    let estValue = 0;
    employees.forEach((e) => {
      const d = Number(drafts[e.id]?.days || 0);
      if (d > 0) {
        empWithDays += 1;
        totalDays += d;
        const base = normalizeSalaryStructure(e?.hrProfile?.salaryStructure).baseSalary;
        estValue += computeLeaveEncashmentAmount(base, d);
      }
    });
    return {
      empWithDays,
      totalDays: Math.round(totalDays * 100) / 100,
      estValue: Math.round(estValue * 100) / 100,
    };
  }, [employees, drafts]);

  const buildRowsPayload = () =>
    employees.map((e) => {
      const row = drafts[e.id] || {};
      return {
        employeeId: e.id,
        year: Number(row.year || defaultPriorYear) || defaultPriorYear,
        days: Math.max(0, Number(row.days || 0) || 0),
        note: String(row.note || '').trim(),
      };
    });

  const handleSaveDraft = async () => {
    if (isLocked || saving) return;
    setSaving(true);
    try {
      const allRows = buildRowsPayload();
      const nonEmptyRows = allRows.filter((r) => r.days > 0 || r.note);
      const empById = new Map(employees.map((e) => [e.id, e]));
      const batch = writeBatch(db);

      batch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'staff_leaves'),
        {
          tabId: 'staff_leaves',
          status: session?.status === 'posted_locked' ? 'posted_locked' : 'in_progress',
          draftRows: nonEmptyRows,
          updatedAt: new Date().toISOString(),
          updatedBy: actorId,
          updatedByName: actorName,
        },
        { merge: true }
      );

      allRows.forEach((r) => {
        const emp = empById.get(r.employeeId);
        if (!emp) return;
        const base = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure).baseSalary;
        const recId = `OBREC-staff_leaves-${r.employeeId}`;
        batch.set(
          doc(db, OPENING_RECORDS_COLLECTION, recId),
          {
            id: recId,
            tabId: 'staff_leaves',
            recordKind: 'staff_leave_carryover',
            entityId: r.employeeId,
            employeeId: r.employeeId,
            employeeNameAr: String(emp.nameAr || emp.nameEn || r.employeeId),
            employeeNameEn: String(emp.nameEn || emp.nameAr || r.employeeId),
            employeeCode: String(emp.employeeCode || r.employeeId),
            year: r.year,
            days: r.days,
            amount: r.days,
            estValue: computeLeaveEncashmentAmount(base, r.days),
            note: r.note,
            isDeleted: r.days <= 0,
            updatedBy: actorId,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      await batch.commit();
      setDirty(false);
      showToast(
        isAr
          ? `تم حفظ المسودة (${nonEmptyRows.length} سجل)`
          : `Saved draft (${nonEmptyRows.length} row${nonEmptyRows.length === 1 ? '' : 's'})`
      );
    } catch (err) {
      showAlert({
        title: isAr ? 'تعذر حفظ المسودة' : 'Save Failed',
        message: err?.message || 'Failed to save draft.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUnlockTab = async () => {
    if (!isAdmin || isGloballyLocked || unlocking) return;
    setUnlocking(true);
    try {
      const fn = httpsCallable(functions, 'openingBalancesPostStaffLeaves');
      await fn({
        action: 'unlock',
        currentUser: { id: currentUser?.id, uid: currentUser?.uid, name: currentUser?.name, nameAr: currentUser?.nameAr },
      });
      showToast(isAr ? 'تم فتح التبويب للتعديل' : 'Tab unlocked for editing');
    } catch (err) {
      showAlert({
        title: isAr ? 'تعذر فتح التبويب' : 'Unlock Failed',
        message: err?.message || 'Failed to unlock tab.',
        variant: 'error',
      });
    } finally {
      setUnlocking(false);
    }
  };

  const handlePost = async () => {
    if (isLocked || posting) return;
    const confirmed = await showConfirm({
      title: isAr ? 'اعتماد وترحيل رصيد الإجازات المرحّل' : 'Post Staff Annual Leave Carryover',
      message: isAr
        ? `سيتم ترحيل إجمالي ${totals.totalDays} يوم لعدد ${totals.empWithDays} موظف (إجازات سنوية فقط، للتعويض المالي فقط، بدون أثر على حساب 20105). هل تريد المتابعة؟`
        : `Post ${totals.totalDays} total Annual carryover day(s) for ${totals.empWithDays} employee(s)? (Encash-only, zero GL/20105 impact.)`,
      confirmLabel: isAr ? 'اعتماد وترحيل' : 'Post Carryover',
      cancelLabel: isAr ? 'إلغاء' : 'Cancel',
      variant: 'warning',
    });
    if (!confirmed) return;

    setPosting(true);
    try {
      const rows = buildRowsPayload();
      const fn = httpsCallable(functions, 'openingBalancesPostStaffLeaves');
      const res = await fn({
        action: 'post',
        rows,
        currentUser: { id: currentUser?.id, uid: currentUser?.uid, name: currentUser?.name, nameAr: currentUser?.nameAr },
      });
      setDirty(false);
      showToast(
        isAr
          ? `تم ترحيل الإجازات المرحّلة بنجاح (${res?.data?.totalDays ?? totals.totalDays} يوم — صفر أثر محاسبي)`
          : `Posted ${res?.data?.totalDays ?? totals.totalDays} day(s) — zero GL impact`
      );
    } catch (err) {
      showAlert({
        title: isAr ? 'فشل الترحيل' : 'Post Failed',
        message: err?.message || 'Failed to post opening leave carryover.',
        variant: 'error',
      });
    } finally {
      setPosting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-10 flex justify-center">
        <PeacockLoader size="sm" />
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 flex items-start gap-2.5 text-sky-900">
        <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-black">
            {isAr
              ? 'إجازات سنوية مرحّلة — للتعويض المالي فقط (صفر أثر على حساب 20105)'
              : 'Annual Leave Carryover — Encash-Only (Zero GL / 20105 Impact)'}
          </div>
          <div className="text-[11px] text-sky-800">
            {isAr
              ? 'هذا الرصيد خاص بالإجازات السنوية فقط (لا يشمل العارضة أو المرضية)، ولا يمكن استخدامه لطلب إجازة — يظهر للقراءة فقط في شاشة الإجازات ويمكن صرفه كمكافأة في الرواتب (الراتب الأساسي ÷ 30 × الأيام) بعد موافقة الإدارة العامة.'
              : 'Valid strictly for Annual leave (not casual or sick). Cannot be used to take leave days — appears read-only under HR → Leaves and can only be encashed via Payroll at (Base Salary ÷ 30 × Days) with General Admin approval.'}
          </div>
        </div>
      </div>

      {/* KPI Summary & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold text-slate-500 block">{isAr ? 'موظفون برصيد' : 'Employees'}</span>
            <span className="font-mono font-black text-slate-900">{totals.empWithDays}</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200">
            <span className="text-[10px] font-bold text-indigo-700 block">{isAr ? 'إجمالي الأيام المرحّلة' : 'Total Carryover Days'}</span>
            <span className="font-mono font-black text-indigo-900">{totals.totalDays} d</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200">
            <span className="text-[10px] font-bold text-emerald-700 block">{isAr ? 'التكلفة التقديرية (الأساسي ÷ 30)' : 'Est. Encashment (Base/30)'}</span>
            <span className="font-mono font-black text-emerald-900">{fmtMoney(totals.estValue)} EGP</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search employee...'}
              className="ps-8 pe-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs w-52"
            />
          </div>
          {!isLocked ? (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-bold cursor-pointer disabled:opacity-45 ${
                  dirty
                    ? 'border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900'
                    : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                }`}
              >
                {saving ? <PeacockLoader size="xxs" inline /> : <Save className="w-3.5 h-3.5" />}
                <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ المسودة' : 'Save Draft')}</span>
              </button>
              <button
                type="button"
                disabled={posting}
                onClick={handlePost}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer disabled:opacity-45"
              >
                {posting ? <PeacockLoader size="xxs" inline /> : <Send className="w-3.5 h-3.5" />}
                <span>{isAr ? 'اعتماد وترحيل' : 'Post Carryover'}</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px]">
                <Lock className="w-3.5 h-3.5" />
                <span>{isGloballyLocked ? (isAr ? 'مقفل نهائياً' : 'Globally Locked') : (isAr ? 'مُرحّل ومقفل' : 'Posted & Locked')}</span>
              </span>
              {isAdmin && !isGloballyLocked && (
                <button
                  type="button"
                  disabled={unlocking}
                  onClick={handleUnlockTab}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold cursor-pointer disabled:opacity-45"
                >
                  {unlocking ? <PeacockLoader size="xxs" inline /> : <Unlock className="w-3.5 h-3.5" />}
                  <span>{isAr ? 'فتح للتعديل' : 'Unlock to Edit'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Employees Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[60vh] overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10">
            <tr>
              <th className="py-2.5 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'الراتب الأساسي' : 'Base Salary'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'السنة السابقة' : 'Prior Year'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'أيام سنوية مرحّلة' : 'Annual Carryover (d)'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'القيمة التقديرية (EGP)' : 'Est. Value (EGP)'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredEmployees.map((emp) => {
              const row = drafts[emp.id] || { year: defaultPriorYear, days: '', note: '', committedDays: 0 };
              const dept = departmentsMap[emp.departmentId] || {};
              const baseSalary = normalizeSalaryStructure(emp?.hrProfile?.salaryStructure).baseSalary;
              const est = computeLeaveEncashmentAmount(baseSalary, Number(row.days || 0));
              return (
                <tr key={emp.id} className="hover:bg-slate-50/70">
                  <td className="py-2 px-3">
                    <div className="font-bold text-slate-900">{isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}</div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                      <CopyableCode code={emp.employeeCode || emp.id} />
                      <span>· {isAr ? dept.nameAr || dept.name || '—' : dept.nameEn || dept.name || '—'}</span>
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono font-bold text-slate-700">{fmtMoney(baseSalary)}</td>
                  <td className="py-2 px-3">
                    <HrNumberInput
                      min="2000"
                      max="2100"
                      disabled={isLocked}
                      allowZero
                      value={row.year}
                      onChange={(e) => setField(emp.id, 'year', Number(e.target.value) || defaultPriorYear)}
                      className="w-20 px-2 py-1 border border-slate-300 rounded-lg font-mono bg-white disabled:bg-slate-100"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-1.5">
                      <HrNumberInput
                        min={row.committedDays || 0}
                        step="0.5"
                        disabled={isLocked}
                        value={row.days}
                        placeholder="0"
                        onChange={(e) => setField(emp.id, 'days', e.target.value)}
                        className="w-20 px-2 py-1 border border-slate-300 rounded-lg font-mono font-bold bg-white disabled:bg-slate-100"
                      />
                      {row.committedDays > 0 && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                          <CalendarClock className="w-2.5 h-2.5" />
                          {isAr ? `مرتبط: ${row.committedDays}` : `Used: ${row.committedDays}`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono font-bold text-emerald-700">{est > 0 ? fmtMoney(est) : '—'}</td>
                  <td className="py-2 px-3">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={row.note}
                      placeholder={isAr ? 'ملاحظة اختيارية...' : 'Optional note...'}
                      onChange={(e) => setField(emp.id, 'note', e.target.value)}
                      className="w-48 px-2 py-1 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

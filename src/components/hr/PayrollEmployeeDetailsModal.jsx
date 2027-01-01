import React, { useMemo, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  Clock,
  Award,
  Wallet,
  Banknote,
  Landmark,
  SplitSquareHorizontal,
  Plus,
  Pencil,
  Trash2,
  Check,
  Lock,
  Printer,
  Calendar,
  AlertTriangle,
} from 'lucide-react';
import { functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import ResponsiveModal from '../ResponsiveModal';
import HrNumberInput from './HrNumberInput';
import {
  HR_ATTENDANCE_TYPES,
  COMMISSION_TYPE_META,
  resolveAdjustmentTypeMeta,
  summarizeEmployeeMonthlyAdjustments,
  checkAttendanceConflict,
  getMonthBounds,
} from '../../utils/hrDrop2And3Helpers';
import { HrEventBadge, HrEventToggleButton } from './HrEventAppearance';
import { getTodayIsoDate } from '../../utils/hrHelpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export default function PayrollEmployeeDetailsModal({
  isOpen,
  onClose,
  line,
  employee,
  monthKey,
  runIsLocked,
  hrConfig,
  attendanceLogs = [],
  leaveRequests = [],
  salaryAdjustments = [],
  canManageAttendance = false,
  canManageAdjustments = false,
  isGeneralAdmin = false,
  currentUser,
  onUpdateOverrides,
  onPrintSlip,
  isAr = true,
}) {
  const { toast, showConfirm } = useNotification();
  const [busy, setBusy] = useState(false);

  // Attendance mini-form state
  const [attForm, setAttForm] = useState(null); // { previousLogId, date, type, minutes, notes }
  // Adjustment mini-form state
  const [adjForm, setAdjForm] = useState(null); // { id, kind, valueMode, value, reason, notes }

  // Loan & payment channel local draft state
  const [loanInput, setLoanInput] = useState(() => String(Number(line?.loanDeduction || 0)));
  const [payMethod, setPayMethod] = useState(() => String(line?.paymentMethod || 'cash'));
  const [bankAmountInput, setBankAmountInput] = useState(() =>
    String(
      line?.paymentMethod === 'split'
        ? Number(line?.bankPayAmount || 0)
        : line?.paymentMethod === 'bank_transfer'
        ? Number(line?.netPay || 0)
        : round2(Number(line?.netPay || 0) / 2)
    )
  );

  // Sync local inputs when switching to another employee line or recalculation
  const lineKey = `${line?.employeeId || ''}-${line?.netPay ?? 0}-${line?.loanDeduction ?? 0}-${line?.paymentMethod || ''}-${line?.bankPayAmount ?? 0}`;
  const [lastSyncedKey, setLastSyncedKey] = useState(lineKey);
  if (lineKey !== lastSyncedKey) {
    setLastSyncedKey(lineKey);
    setLoanInput(String(Number(line?.loanDeduction || 0)));
    setPayMethod(String(line?.paymentMethod || 'cash'));
    setBankAmountInput(
      String(
        line?.paymentMethod === 'split'
          ? Number(line?.bankPayAmount || 0)
          : line?.paymentMethod === 'bank_transfer'
          ? Number(line?.netPay || 0)
          : round2(Number(line?.netPay || 0) / 2)
      )
    );
  }

  const { monthStart, monthEnd } = useMemo(() => getMonthBounds(monthKey), [monthKey]);
  const empId = String(line?.employeeId || '');
  const dailyRate = Number(line?.baseSalary || 0) / 30;
  const maxAffordableLoan = Math.max(
    0,
    round2(Number(line?.netEarnings || 0) - Number(line?.employeeSiShare || 0))
  );
  const availAdv = Math.max(0, round2(Number(line?.availableAdvanceBalance || 0)));
  const maxLoanAllowed = round2(Math.min(availAdv, maxAffordableLoan));

  const empAttLogs = useMemo(
    () =>
      (attendanceLogs || [])
        .filter((l) => l && String(l.employeeId) === empId && l.date >= monthStart && l.date <= monthEnd)
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))),
    [attendanceLogs, empId, monthStart, monthEnd]
  );

  const empLeaves = useMemo(
    () =>
      (leaveRequests || [])
        .filter((r) => {
          if (!r || String(r.employeeId) !== empId) return false;
          if (String(r.status || '').toLowerCase() !== 'approved') return false;
          const s = String(r.startDate || '').slice(0, 10);
          const e = String(r.endDate || r.startDate || '').slice(0, 10);
          return s && e && s <= monthEnd && e >= monthStart;
        })
        .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || ''))),
    [leaveRequests, empId, monthStart, monthEnd]
  );

  const empAdjustments = useMemo(
    () =>
      (salaryAdjustments || [])
        .filter((a) => a && String(a.employeeId) === empId && String(a.monthKey || '').slice(0, 7) === monthKey)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [salaryAdjustments, empId, monthKey]
  );

  if (!isOpen || !line) return null;

  const todayIso = getTodayIsoDate();
  const maxAttDate = monthEnd < todayIso ? monthEnd : todayIso;
  const workPolicies = hrConfig?.workPolicies || {};

  const handleSaveAttendance = async () => {
    if (!attForm) return;
    if (!attForm.date || !attForm.type) {
      toast.error(isAr ? 'اختر التاريخ ونوع الحدث.' : 'Select date and event type.');
      return;
    }
    if (attForm.date > todayIso) {
      toast.error(isAr ? 'لا يمكن تسجيل حضور لتاريخ مستقبلي.' : 'Cannot log attendance for future dates.');
      return;
    }
    const sameDayTypes = empAttLogs
      .filter((x) => x.date === attForm.date && x.id !== attForm.previousLogId)
      .map((x) => x.type);
    const conflict = checkAttendanceConflict(attForm.type, sameDayTypes);
    if (conflict?.conflict) {
      toast.error(isAr ? conflict.reasonAr : conflict.reasonEn);
      return;
    }
    const needsMins = attForm.type === 'late' || attForm.type === 'overtime';
    const mins = needsMins ? Math.max(0, Number(attForm.minutes || 0)) : 0;
    if (needsMins && mins <= 0) {
      toast.error(isAr ? 'أدخل عدد الدقائق.' : 'Enter minutes greater than 0.');
      return;
    }

    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrUpsertAttendanceLog');
      await fn({
        currentUser,
        previousLogId: attForm.previousLogId || '',
        log: {
          employeeId: empId,
          date: attForm.date,
          type: attForm.type,
          lateMinutes: attForm.type === 'late' ? mins : 0,
          overtimeMinutes: attForm.type === 'overtime' ? mins : 0,
          overtimeHours: attForm.type === 'overtime' ? round2(mins / 60) : 0,
          notes: String(attForm.notes || '').trim(),
        },
      });
      toast.success(isAr ? 'تم حفظ سجل الحضور.' : 'Attendance record saved.');
      setAttForm(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ سجل الحضور.' : 'Failed to save attendance record.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAttendance = async (log) => {
    const ok = await showConfirm({
      title: isAr ? 'حذف سجل حضور' : 'Delete Attendance Record',
      message: isAr ? `هل تريد حذف سجل (${log.date})؟` : `Delete attendance log for ${log.date}?`,
      confirmLabel: isAr ? 'حذف' : 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrDeleteAttendanceLog');
      await fn({ currentUser, logId: log.id });
      toast.success(isAr ? 'تم حذف سجل الحضور.' : 'Attendance record deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل الحذف.' : 'Delete failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAdjustment = async () => {
    if (!adjForm) return;
    const val = Number(adjForm.value);
    if (!Number.isFinite(val) || val <= 0) {
      toast.error(isAr ? 'أدخل قيمة أكبر من صفر.' : 'Enter a value greater than zero.');
      return;
    }
    if (!String(adjForm.reason || '').trim()) {
      toast.error(isAr ? 'السبب إلزامي.' : 'Reason is mandatory.');
      return;
    }
    setBusy(true);
    try {
      if (adjForm.id) {
        const fn = httpsCallable(functions, 'hrUpdateSalaryAdjustment');
        await fn({
          currentUser,
          adjustmentId: adjForm.id,
          kind: adjForm.kind,
          valueMode: adjForm.valueMode,
          value: val,
          monthKey,
          reason: String(adjForm.reason || '').trim(),
          notes: String(adjForm.notes || '').trim(),
        });
        toast.success(isAr ? 'تم تحديث البند.' : 'Adjustment updated.');
      } else {
        const fn = httpsCallable(functions, 'hrBatchCreateSalaryAdjustments');
        await fn({
          currentUser,
          employeeIds: [empId],
          kind: adjForm.kind,
          valueMode: adjForm.valueMode,
          value: val,
          monthKey,
          effectiveDate: maxAttDate,
          reason: String(adjForm.reason || '').trim(),
          notes: String(adjForm.notes || '').trim(),
        });
        toast.success(isAr ? 'تمت إضافة البند.' : 'Adjustment added.');
      }
      setAdjForm(null);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر الحفظ.' : 'Save failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAdjustment = async (adj) => {
    const ok = await showConfirm({
      title: isAr ? 'حذف خصم / مكافأة' : 'Delete Deduction / Award',
      message: isAr ? `هل تريد حذف "${adj.reason}"؟` : `Delete "${adj.reason}"?`,
      confirmLabel: isAr ? 'حذف' : 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrDeleteSalaryAdjustment');
      await fn({ currentUser, adjustmentId: adj.id });
      toast.success(isAr ? 'تم الحذف.' : 'Deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل الحذف.' : 'Delete failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyLoanDeduction = async () => {
    if (!isGeneralAdmin || runIsLocked) return;
    const raw = round2(Math.max(0, Number(loanInput || 0)));
    const clamped = round2(Math.min(raw, maxLoanAllowed));
    const ok = await showConfirm({
      title: isAr ? 'تأكيد تعديل خصم السلفة' : 'Confirm Loan Deduction',
      message: isAr
        ? `سيتم خصم ${fmtMoney(clamped)} ج.م من رصيد سلفة الموظف (${fmtMoney(availAdv)} ج.م). الرصيد المتبقي بعد الاعتماد: ${fmtMoney(Math.max(0, availAdv - clamped))} ج.م.`
        : `Deduct ${fmtMoney(clamped)} EGP from employee loan balance (${fmtMoney(availAdv)} EGP). Remaining after approval: ${fmtMoney(Math.max(0, availAdv - clamped))} EGP.`,
      confirmLabel: isAr ? 'تطبيق' : 'Apply',
    });
    if (!ok) return;
    onUpdateOverrides(empId, { loanDeduction: clamped });
    toast.success(isAr ? 'تم تحديث خصم السلفة في المسودة.' : 'Loan deduction updated in draft.');
  };

  const handleApplyPaymentChannel = async () => {
    if (runIsLocked) return;
    const netPay = round2(Number(line.netPay || 0));
    let nextBank = 0;
    let nextCash = 0;
    let nextMethod = payMethod;
    if (payMethod === 'split') {
      nextBank = round2(Math.max(0, Math.min(netPay, Number(bankAmountInput || 0))));
      nextCash = round2(Math.max(0, netPay - nextBank));
      if (nextBank <= 0) nextMethod = 'cash';
      else if (nextCash <= 0) nextMethod = 'bank_transfer';
    } else if (payMethod === 'bank_transfer') {
      nextBank = netPay;
      nextCash = 0;
    } else {
      nextCash = netPay;
      nextBank = 0;
    }

    const label =
      nextMethod === 'split'
        ? (isAr ? `مقسّم (بنك ${fmtMoney(nextBank)} + نقدي ${fmtMoney(nextCash)} ج.م)` : `Split (Bank ${fmtMoney(nextBank)} + Cash ${fmtMoney(nextCash)} EGP)`)
        : nextMethod === 'bank_transfer'
        ? (isAr ? `تحويل بنكي بالكامل (${fmtMoney(nextBank)} ج.م)` : `Full Bank (${fmtMoney(nextBank)} EGP)`)
        : (isAr ? `نقدي بالكامل (${fmtMoney(nextCash)} ج.م)` : `Full Cash (${fmtMoney(nextCash)} EGP)`);

    const ok = await showConfirm({
      title: isAr ? 'تأكيد تغيير طريقة الصرف لهذا المسير' : 'Confirm Payment Channel Override',
      message: isAr
        ? `هل تريد تغيير طريقة الصرف للموظف في مسير ${monthKey} فقط إلى: ${label}؟ (لن يتغير الإعداد الدائم للموظف)`
        : `Change payment channel for ${monthKey} run only to: ${label}? (Employee default remains unchanged.)`,
      confirmLabel: isAr ? 'تأكيد التغيير' : 'Confirm Change',
    });
    if (!ok) return;
    onUpdateOverrides(empId, {
      paymentMethod: nextMethod,
      bankPayAmount: nextBank,
      cashPayAmount: nextCash,
    });
    toast.success(isAr ? 'تم تحديث طريقة الصرف في المسودة.' : 'Payment channel updated in draft.');
  };

  const canEditAtt = !runIsLocked && (isGeneralAdmin || canManageAttendance);
  const canEditAdj = !runIsLocked && (isGeneralAdmin || canManageAdjustments || canManageAttendance);

  const previewSplitBank = round2(
    Math.max(0, Math.min(Number(line.netPay || 0), Number(bankAmountInput || 0)))
  );
  const previewSplitCash = round2(Math.max(0, Number(line.netPay || 0) - previewSplitBank));

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      isAr={isAr}
      maxWidthClass="sm:max-w-4xl"
      title={`${isAr ? line.employeeNameAr : line.employeeNameEn} (${line.employeeCode || empId})`}
      subtitle={`${monthKey} — ${isAr ? 'تفاصيل المسير والحضور والخصومات وطريقة الصرف' : 'Payroll Details, Attendance, Adjustments & Payout Split'}`}
    >
      <div className="space-y-4 text-xs" dir={isAr ? 'rtl' : 'ltr'}>
        {runIsLocked && (
          <div className="rounded-xl bg-slate-100 border border-slate-300 px-3 py-2 flex items-center gap-2 text-slate-700 font-bold">
            <Lock className="w-4 h-4 text-slate-500" />
            <span>
              {isAr
                ? 'هذا المسير معتمد / مغلق — العرض للقراءة فقط.'
                : 'This payroll run is locked (approved/paid) — read-only view.'}
            </span>
          </div>
        )}

        {/* SUMMARY STRIP */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <div className="text-[10px] font-bold text-slate-500">{isAr ? 'الأساسي' : 'Base'}</div>
            <div className="font-mono font-black text-slate-900">{fmtMoney(line.baseSalary)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <div className="text-[10px] font-bold text-slate-500">{isAr ? 'البدلات' : 'Allowances'}</div>
            <div className="font-mono font-black text-slate-900">
              {fmtMoney(Number(line.monthlyAllowancePay || 0) + Number(line.dailyAllowancePay || 0) || line.allowances)}
            </div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-2">
            <div className="text-[10px] font-bold text-indigo-700">{isAr ? 'وقت إضافي / يوم إضافي' : 'OT / Extra'}</div>
            <div className="font-mono font-black text-indigo-800">
              {fmtMoney(Number(line.overtimePay || 0) + Number(line.extraDayPay || 0))}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2">
            <div className="text-[10px] font-bold text-emerald-700">{isAr ? 'مكافآت' : 'Awards'}</div>
            <div className="font-mono font-black text-emerald-800">
              {fmtMoney(
                line.regularAwardsPay !== undefined
                  ? Number(line.regularAwardsPay || 0) + Number(line.bonusAdjustment || 0)
                  : summarizeEmployeeMonthlyAdjustments(salaryAdjustments, line.employeeId, monthKey, dailyRate).regularAwardsTotal +
                    Number(line.bonusAdjustment || 0)
              )}
            </div>
          </div>
          {(() => {
            const liveAdj =
              line.commissionsByType !== undefined
                ? {
                    commissionsTotal: Number(line.commissionsTotal || 0),
                    commissionsByType: line.commissionsByType || {},
                  }
                : summarizeEmployeeMonthlyAdjustments(salaryAdjustments, line.employeeId, monthKey, dailyRate);
            const activeTypes = ['delivery', 'sales', 'loading', 'quality', 'other'].filter(
              (k) => Number(liveAdj.commissionsByType?.[k] || 0) > 0
            );
            return (
              <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-2">
                <div className="text-[10px] font-bold text-teal-800">{isAr ? 'عمولات' : 'Commissions'}</div>
                <div className="font-mono font-black text-teal-900">{fmtMoney(liveAdj.commissionsTotal)}</div>
                {activeTypes.length > 0 && (
                  <div className="mt-0.5 space-y-0.5 text-[9.5px] font-mono text-teal-800">
                    {activeTypes.map((k) => (
                      <div key={k} className="flex justify-between gap-1">
                        <span className="font-sans font-bold">{isAr ? COMMISSION_TYPE_META[k].shortAr : COMMISSION_TYPE_META[k].shortEn}</span>
                        <span>{fmtMoney(liveAdj.commissionsByType[k])}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2">
            <div className="text-[10px] font-bold text-rose-700">{isAr ? 'خصومات' : 'Deductions'}</div>
            <div className="font-mono font-black text-rose-800">
              -{fmtMoney(line.attendanceAndLeaveDeductions)}
            </div>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-2">
            <div className="text-[10px] font-bold text-sky-700">{isAr ? 'تأمين/سلفة' : 'SI / Loan'}</div>
            <div className="font-mono font-black text-sky-900">
              -{fmtMoney(Number(line.employeeSiShare || 0) + Number(line.loanDeduction || 0))}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-400 bg-emerald-600 text-white p-2">
            <div className="text-[10px] font-bold text-emerald-100">{isAr ? 'صافي المستحق' : 'Net Pay'}</div>
            <div className="font-mono font-black">{fmtMoney(line.netPay)}</div>
          </div>
        </div>

        {/* SECTION 1: ATTENDANCE & LEAVES */}
        <section className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 font-black text-slate-800">
              <Clock className="w-4 h-4 text-blue-600" />
              <span>{isAr ? `سجلات الحضور والإجازات (${empAttLogs.length} / ${empLeaves.length})` : `Attendance & Leaves (${empAttLogs.length} / ${empLeaves.length})`}</span>
            </div>
            {canEditAtt && (
              <button
                type="button"
                onClick={() =>
                  setAttForm({
                    previousLogId: '',
                    date: maxAttDate,
                    type: 'late',
                    minutes: '',
                    notes: '',
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة حدث' : 'Add Event'}</span>
              </button>
            )}
          </div>

          <div className="p-3 space-y-2.5">
            {attForm && canEditAtt && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {HR_ATTENDANCE_TYPES.filter((t) => t.value !== 'approved_leave').map((t) => (
                    <HrEventToggleButton
                      key={t.value}
                      type={t.value}
                      active={attForm.type === t.value}
                      workPolicies={workPolicies}
                      isAr={isAr}
                      size="sm"
                      onClick={() => setAttForm((p) => ({ ...p, type: t.value }))}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="date"
                    dir="ltr"
                    min={monthStart}
                    max={maxAttDate}
                    value={attForm.date}
                    onChange={(e) => setAttForm((p) => ({ ...p, date: e.target.value }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                  />
                  {(attForm.type === 'late' || attForm.type === 'overtime') && (
                    <HrNumberInput
                      min="1"
                      placeholder={isAr ? 'الدقائق' : 'Minutes'}
                      value={attForm.minutes}
                      onChange={(e) => setAttForm((p) => ({ ...p, minutes: e.target.value }))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                    />
                  )}
                  <input
                    type="text"
                    placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
                    value={attForm.notes}
                    onChange={(e) => setAttForm((p) => ({ ...p, notes: e.target.value }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:col-span-1"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAttForm(null)}
                    className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-bold text-[11px] cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveAttendance}
                    className="px-3 py-1 rounded-lg bg-blue-600 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    {isAr ? 'حفظ الحضور' : 'Save Attendance'}
                  </button>
                </div>
              </div>
            )}

            {empAttLogs.length === 0 && empLeaves.length === 0 ? (
              <div className="text-slate-400 text-center py-3">
                {isAr ? 'لا توجد استثناءات حضور أو إجازات مسجلة لهذا الشهر.' : 'No attendance exceptions or leaves for this month.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {empAttLogs.map((log) => {
                  const mins = log.type === 'late' ? log.lateMinutes : log.type === 'overtime' ? (log.overtimeMinutes || Math.round(Number(log.overtimeHours || 0) * 60)) : 0;
                  return (
                    <div key={log.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-700" dir="ltr">{log.date}</span>
                        <HrEventBadge type={log.type} workPolicies={workPolicies} isAr={isAr} />
                        {mins > 0 && <span className="font-mono text-slate-600">{mins}m</span>}
                        {log.notes && <span className="text-slate-500">— {log.notes}</span>}
                      </div>
                      {canEditAtt && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setAttForm({
                                previousLogId: log.id,
                                date: log.date,
                                type: log.type,
                                minutes: mins || '',
                                notes: log.notes || '',
                              })
                            }
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title={isAr ? 'تعديل' : 'Edit'}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAttendance(log)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                            title={isAr ? 'حذف' : 'Delete'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {empLeaves.map((lv) => (
                  <div key={lv.id} className="py-2 flex flex-wrap items-center justify-between gap-2 bg-emerald-50/30 px-2 rounded-lg">
                    <div className="flex flex-wrap items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="font-mono font-bold text-slate-700" dir="ltr">
                        {lv.startDate} → {lv.endDate || lv.startDate}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        {isAr ? 'إجازة معتمدة' : 'Approved Leave'} ({lv.leaveType})
                      </span>
                      {lv.reason && <span className="text-slate-500">— {lv.reason}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 2: DEDUCTIONS & AWARDS */}
        <section className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 font-black text-slate-800">
              <Award className="w-4 h-4 text-emerald-600" />
              <span>{isAr ? `الخصومات والمكافآت (${empAdjustments.length})` : `Deductions & Awards (${empAdjustments.length})`}</span>
            </div>
            {canEditAdj && (
              <button
                type="button"
                onClick={() =>
                  setAdjForm({
                    id: '',
                    kind: 'award',
                    valueMode: 'fixed_egp',
                    value: '',
                    reason: '',
                    notes: '',
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة بند' : 'Add Entry'}</span>
              </button>
            )}
          </div>

          <div className="p-3 space-y-2.5">
            {adjForm && canEditAdj && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Pill 1: Deduction | Award */}
                  <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                    {[
                      { k: 'deduction', label: isAr ? 'خصم' : 'Deduction', activeCls: 'bg-rose-600 text-white shadow-xs' },
                      { k: 'award', label: isAr ? 'مكافأة' : 'Award', activeCls: 'bg-emerald-600 text-white shadow-xs' },
                    ].map((opt) => {
                      const active = adjForm.kind === opt.k;
                      return (
                        <button
                          key={opt.k}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setAdjForm((p) => ({ ...p, kind: opt.k }))}
                          className={`inline-flex items-center justify-center px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                            active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {/* Pill 2: Days | Fixed EGP */}
                  <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5 shadow-2xs overflow-hidden">
                    {[
                      { k: 'days', label: isAr ? 'أيام' : 'Days', activeCls: 'bg-indigo-600 text-white shadow-xs' },
                      { k: 'fixed_egp', label: isAr ? 'مبلغ (EGP)' : 'Fixed EGP', activeCls: 'bg-sky-600 text-white shadow-xs' },
                    ].map((opt) => {
                      const active = adjForm.valueMode === opt.k;
                      return (
                        <button
                          key={opt.k}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setAdjForm((p) => ({ ...p, valueMode: opt.k }))}
                          className={`inline-flex items-center justify-center px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                            active ? opt.activeCls : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <HrNumberInput
                      min="0.01"
                      step="0.01"
                      placeholder={adjForm.valueMode === 'days' ? (isAr ? 'عدد الأيام' : 'Days') : (isAr ? 'المبلغ ج.م' : 'Amount EGP')}
                      value={adjForm.value}
                      onChange={(e) => setAdjForm((p) => ({ ...p, value: e.target.value }))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                    />
                    {adjForm.valueMode === 'days' && Number(adjForm.value) > 0 && (
                      <div className="text-[10px] text-indigo-700 font-mono mt-0.5">
                        = {fmtMoney(Number(adjForm.value) * dailyRate)} EGP
                      </div>
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder={isAr ? 'السبب (إلزامي) *' : 'Reason (mandatory) *'}
                    value={adjForm.reason}
                    onChange={(e) => setAdjForm((p) => ({ ...p, reason: e.target.value }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:col-span-2"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjForm(null)}
                    className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-bold text-[11px] cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveAdjustment}
                    className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    {isAr ? 'حفظ البند' : 'Save Entry'}
                  </button>
                </div>
              </div>
            )}

            {empAdjustments.length === 0 ? (
              <div className="text-slate-400 text-center py-3">
                {isAr ? 'لا توجد خصومات أو مكافآت مسجلة لهذا الشهر.' : 'No deductions or awards for this month.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {empAdjustments.map((adj) => {
                  const egp = adj.valueMode === 'days' ? round2(Number(adj.value || 0) * dailyRate) : round2(Number(adj.value || 0));
                  const isRejected = adj.status === 'rejected';
                  const typeMeta = resolveAdjustmentTypeMeta(adj);
                  const badgeCls =
                    adj.kind !== 'award'
                      ? 'bg-rose-100 text-rose-800'
                      : typeMeta.isCommission
                      ? 'bg-teal-100 text-teal-900'
                      : 'bg-emerald-100 text-emerald-800';
                  return (
                    <div key={adj.id} className={`py-2 flex flex-wrap items-center justify-between gap-2 ${isRejected ? 'opacity-50 line-through' : ''}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeCls}`}>
                          {isAr ? typeMeta.labelAr : typeMeta.labelEn}
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {adj.valueMode === 'days' ? `${adj.value}d (${fmtMoney(egp)} EGP)` : `${fmtMoney(egp)} EGP`}
                        </span>
                        <span className="text-slate-700 font-semibold">{adj.reason}</span>
                        {isRejected && <span className="text-[10px] text-rose-700 font-bold">({isAr ? 'مرفوض' : 'Rejected'})</span>}
                      </div>
                      {canEditAdj && !isRejected && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setAdjForm({
                                id: adj.id,
                                kind: adj.kind,
                                valueMode: adj.valueMode,
                                value: String(adj.value),
                                reason: adj.reason || '',
                                notes: adj.notes || '',
                              })
                            }
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAdjustment(adj)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 3: LOAN DEDUCTION (General Admin Only) & PAYMENT CHANNEL SPLIT */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Loan Deduction */}
          <section className="border border-amber-200 bg-amber-50/40 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-black text-amber-900">
                <Wallet className="w-4 h-4 text-amber-700" />
                <span>{isAr ? 'خصم السلف (مدير عام فقط)' : 'Loan Deduction (GA Only)'}</span>
              </div>
              <span className="font-mono text-[11px] font-bold text-amber-800">
                {isAr ? 'الرصيد:' : 'Bal:'} {fmtMoney(availAdv)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <HrNumberInput
                min="0"
                max={maxLoanAllowed}
                step="0.01"
                disabled={!isGeneralAdmin || runIsLocked || maxLoanAllowed <= 0}
                value={loanInput}
                onChange={(e) => setLoanInput(e.target.value)}
                className="flex-1 px-3 py-1.5 rounded-xl border border-amber-300 bg-white font-mono text-xs disabled:bg-slate-100 disabled:text-slate-500"
              />
              {isGeneralAdmin && !runIsLocked && maxLoanAllowed > 0 && (
                <button
                  type="button"
                  onClick={handleApplyLoanDeduction}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
                >
                  {isAr ? 'تطبيق' : 'Apply'}
                </button>
              )}
            </div>
            <div className="text-[11px] text-amber-900/80 flex justify-between">
              <span>{isAr ? `الحد الأقصى المتاح: ${fmtMoney(maxLoanAllowed)} ج.م` : `Max allowed: ${fmtMoney(maxLoanAllowed)} EGP`}</span>
              <span className="font-mono font-bold">
                {isAr ? 'المتبقي:' : 'Rem:'} {fmtMoney(Math.max(0, availAdv - Math.min(Number(loanInput || 0), maxLoanAllowed)))}
              </span>
            </div>
          </section>

          {/* Payment Channel & Split */}
          <section className="border border-slate-200 bg-slate-50/70 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="font-black text-slate-900">
                {isAr ? 'طريقة الصرف لهذا المسير' : 'Payment Channel (This Run)'}
              </div>
              {line.paymentOverridden && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  {isAr ? 'مُعدّل' : 'Overridden'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {[
                { k: 'cash', label: isAr ? 'نقدي' : 'Cash', icon: Banknote, activeCls: 'bg-emerald-50 border-emerald-500 text-emerald-800', dotCls: 'bg-emerald-600 border-emerald-600' },
                { k: 'bank_transfer', label: isAr ? 'بنك' : 'Bank', icon: Landmark, activeCls: 'bg-indigo-50 border-indigo-500 text-indigo-800', dotCls: 'bg-indigo-600 border-indigo-600' },
                { k: 'split', label: isAr ? 'مقسّم' : 'Split', icon: SplitSquareHorizontal, activeCls: 'bg-violet-50 border-violet-500 text-violet-800', dotCls: 'bg-violet-600 border-violet-600' },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = payMethod === opt.k;
                return (
                  <button
                    key={opt.k}
                    type="button"
                    disabled={runIsLocked}
                    onClick={() => setPayMethod(opt.k)}
                    className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer disabled:opacity-60 ${
                      active ? opt.activeCls : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <span className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${active ? `${opt.dotCls} text-white` : 'border-slate-300'}`}>
                      {active && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <Icon className="w-3.5 h-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {payMethod === 'split' && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <label className="block font-bold text-indigo-700 mb-0.5">{isAr ? 'مبلغ البنك' : 'Bank Amount'}</label>
                  <HrNumberInput
                    min="0"
                    max={Number(line.netPay || 0)}
                    step="0.01"
                    disabled={runIsLocked}
                    value={bankAmountInput}
                    onChange={(e) => setBankAmountInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-emerald-700 mb-0.5">{isAr ? 'مبلغ النقدي (تلقائي)' : 'Cash Remainder'}</label>
                  <div className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 font-mono font-bold text-emerald-800">
                    {fmtMoney(previewSplitCash)}
                  </div>
                </div>
              </div>
            )}
            {!runIsLocked && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyPaymentChannel}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                >
                  {isAr ? 'تطبيق طريقة الصرف' : 'Apply Payment Channel'}
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => onPrintSlip?.(line)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>{isAr ? 'طباعة قسيمة الموظف' : 'Print Payslip'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>
      </div>
    </ResponsiveModal>
  );
}

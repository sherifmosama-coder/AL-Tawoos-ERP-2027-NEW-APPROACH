import React, { useMemo, useState } from 'react';
import { Printer, Eye, EyeOff, Scissors } from 'lucide-react';
import ResponsiveModal from '../ResponsiveModal';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc } from '../../utils/brandLogos';
import { getMonthBounds } from '../../utils/hrDrop2And3Helpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function PayslipCopy({
  copyLabel,
  line,
  monthKey,
  departmentName,
  showCompanyBranding,
  companyNameAr,
  companyLogo,
  showNotesAndReasons,
  empAdjustments,
  empAttNotes,
  empLeaves,
}) {
  const dailyRate = Number(line.baseSalary || 0) / 30;
  const allowanceItems = Array.isArray(line.allowanceItems) ? line.allowanceItems : [];
  const monthlyAllowances = allowanceItems.filter((a) => a && a.frequency !== 'daily' && Number(a.amount || 0) > 0);
  const dailyAllowances = allowanceItems.filter((a) => a && a.frequency === 'daily' && Number(a.amount || 0) > 0);
  const awards = empAdjustments.filter((a) => a.kind === 'award' && a.status !== 'rejected');
  const deductions = empAdjustments.filter((a) => a.kind !== 'award' && a.status !== 'rejected');
  const leaveByType = line.approvedLeaveDaysByType || {};

  const cashAmt =
    line.cashPayAmount !== undefined
      ? Number(line.cashPayAmount || 0)
      : line.paymentMethod === 'bank_transfer'
      ? 0
      : Number(line.netPay || 0);
  const bankAmt =
    line.bankPayAmount !== undefined
      ? Number(line.bankPayAmount || 0)
      : line.paymentMethod === 'bank_transfer'
      ? Number(line.netPay || 0)
      : 0;

  const totalDeductionsDisplay = round2(
    Number(line.attendanceAndLeaveDeductions || 0) +
      Number(line.employeeSiShare || 0) +
      Number(line.loanDeduction || 0)
  );
  const remLoan = Math.max(0, round2(Number(line.availableAdvanceBalance || 0) - Number(line.loanDeduction || 0)));

  return (
    <div
      dir="rtl"
      className="payslip-copy border border-slate-400 rounded-lg p-3 bg-white text-slate-900 text-[10px] leading-snug"
    >
      {/* Header — company name & logo shown ONLY when employee has active Social Insurance */}
      <div className="flex items-center justify-between border-b border-slate-300 pb-2 mb-2">
        <div className="flex items-center gap-2">
          {showCompanyBranding && companyLogo && (
            <img src={companyLogo} alt={companyNameAr} className="h-9 w-9 object-contain rounded" />
          )}
          <div>
            {showCompanyBranding && companyNameAr ? (
              <>
                <div className="text-xs font-black text-slate-900">{companyNameAr}</div>
                <div className="text-[10px] font-bold text-slate-600">بيان راتب شهري — {monthKey}</div>
              </>
            ) : (
              <div className="text-xs font-black text-slate-900">بيان مستحقات شهري — {monthKey}</div>
            )}
          </div>
        </div>
        <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold text-[9px] text-slate-700">
          {copyLabel}
        </span>
      </div>

      {/* Employee Info Grid */}
      <div className="grid grid-cols-4 gap-1.5 bg-slate-50 border border-slate-200 rounded p-1.5 mb-2">
        <div>
          <span className="text-slate-500">الموظف: </span>
          <strong>{line.employeeNameAr || line.employeeNameEn}</strong>
        </div>
        <div>
          <span className="text-slate-500">الكود: </span>
          <strong className="font-mono">{line.employeeCode || line.employeeId}</strong>
        </div>
        <div>
          <span className="text-slate-500">القسم: </span>
          <strong>{departmentName || '—'}</strong>
        </div>
        <div>
          <span className="text-slate-500">الصرف: </span>
          <strong>
            {cashAmt > 0 && bankAmt > 0
              ? `مقسّم (بنك ${fmtMoney(bankAmt)} + نقدي ${fmtMoney(cashAmt)})`
              : bankAmt > 0
              ? 'تحويل بنكي'
              : 'نقدي'}
          </strong>
        </div>
      </div>

      {/* Days & Attendance Summary */}
      <div className="grid grid-cols-6 gap-1 text-center border border-slate-200 rounded p-1 mb-2 bg-white">
        <div>
          <div className="text-[8.5px] text-slate-500">أيام الشهر</div>
          <div className="font-mono font-bold">{line.workingDaysInMonth || 0}</div>
        </div>
        <div>
          <div className="text-[8.5px] text-slate-500">غياب بدون أجر</div>
          <div className="font-mono font-bold text-rose-700">{line.unpaidAbsenceDays || 0}</div>
        </div>
        <div>
          <div className="text-[8.5px] text-slate-500">نصف يوم</div>
          <div className="font-mono font-bold">{line.halfDaysCount || 0}</div>
        </div>
        <div>
          <div className="text-[8.5px] text-slate-500">تأخير (د)</div>
          <div className="font-mono font-bold text-amber-700">
            {line.lateMinutesNet || 0}
            {line.lateDayEquivalent ? ` (${round2(line.lateDayEquivalent)}ي)` : ''}
          </div>
        </div>
        <div>
          <div className="text-[8.5px] text-slate-500">إضافي (د)</div>
          <div className="font-mono font-bold text-indigo-700">
            {line.overtimeMinutes || 0}
            {line.overtimeDayEquivalent ? ` (${round2(line.overtimeDayEquivalent)}ي)` : ''}
          </div>
        </div>
        <div>
          <div className="text-[8.5px] text-slate-500">يوم إضافي</div>
          <div className="font-mono font-bold text-emerald-700">{line.extraDays || 0}</div>
        </div>
      </div>

      {(Number(leaveByType.annual || 0) > 0 ||
        Number(leaveByType.sick || 0) > 0 ||
        Number(leaveByType.emergency || 0) > 0 ||
        Number(leaveByType.unpaid || 0) > 0 ||
        empLeaves.length > 0) && (
        <div className="text-[9px] text-slate-700 mb-1.5 px-1">
          <strong>الإجازات المعتمدة: </strong>
          {Number(leaveByType.annual || 0) > 0 && <span className="ms-2">سنوي: {leaveByType.annual} يوم</span>}
          {Number(leaveByType.sick || 0) > 0 && <span className="ms-2">مرضي: {leaveByType.sick} يوم</span>}
          {Number(leaveByType.emergency || 0) > 0 && <span className="ms-2">عارضة: {leaveByType.emergency} يوم</span>}
          {Number(leaveByType.unpaid || 0) > 0 && <span className="ms-2 text-rose-700">بدون أجر: {leaveByType.unpaid} يوم</span>}
        </div>
      )}

      {/* Earnings vs Deductions Two-Column Table */}
      <div className="grid grid-cols-2 gap-2 mb-2">
        {/* Earnings */}
        <div className="border border-slate-300 rounded overflow-hidden">
          <div className="bg-emerald-50 border-b border-slate-300 px-2 py-1 font-black text-emerald-900 flex justify-between">
            <span>الاستحقاقات</span>
            <span className="font-mono">{fmtMoney(line.grossBeforeDeductions)}</span>
          </div>
          <div className="divide-y divide-slate-100 px-2 py-0.5">
            <div className="flex justify-between py-0.5">
              <span>الراتب الأساسي (اليوم: {fmtMoney(dailyRate)})</span>
              <span className="font-mono font-bold">{fmtMoney(line.baseSalary)}</span>
            </div>
            {monthlyAllowances.map((a, idx) => (
              <div key={`m-${idx}`} className="flex justify-between py-0.5">
                <span>{a.nameAr || a.nameEn || 'بدل شهري'} (ثابت)</span>
                <span className="font-mono">{fmtMoney(a.amount)}</span>
              </div>
            ))}
            {dailyAllowances.map((a, idx) => {
              const days = Number(line.dailyAllowanceDays || 0);
              const amt = round2(days * Number(a.amount || 0));
              return (
                <div key={`d-${idx}`} className="flex justify-between py-0.5">
                  <span>
                    {a.nameAr || a.nameEn || 'بدل يومي'}{' '}
                    <span className="text-[8.5px] text-slate-500">
                      ({days} يوم × {fmtMoney(a.amount)})
                    </span>
                  </span>
                  <span className="font-mono">{fmtMoney(amt)}</span>
                </div>
              );
            })}
            {allowanceItems.length === 0 && Number(line.allowances || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>البدلات</span>
                <span className="font-mono">{fmtMoney(line.allowances)}</span>
              </div>
            )}
            {Number(line.overtimePay || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>عمل إضافي ({line.overtimeMinutes || 0} د)</span>
                <span className="font-mono">{fmtMoney(line.overtimePay)}</span>
              </div>
            )}
            {Number(line.extraDayPay || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>أيام إضافية ({line.extraDays} × {fmtMoney(dailyRate)})</span>
                <span className="font-mono">{fmtMoney(line.extraDayPay)}</span>
              </div>
            )}
            {awards.map((aw) => {
              const egp = aw.valueMode === 'days' ? round2(Number(aw.value || 0) * dailyRate) : round2(Number(aw.value || 0));
              return (
                <div key={aw.id} className="py-0.5">
                  <div className="flex justify-between">
                    <span>
                      مكافأة {aw.valueMode === 'days' ? `(${aw.value} يوم)` : ''}
                    </span>
                    <span className="font-mono text-emerald-700 font-bold">{fmtMoney(egp)}</span>
                  </div>
                  {showNotesAndReasons && aw.reason && (
                    <div className="text-[8.5px] text-slate-500 pr-1">السبب: {aw.reason}</div>
                  )}
                </div>
              );
            })}
            {Number(line.bonusAdjustment || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>تسوية إضافية (قديمة)</span>
                <span className="font-mono">{fmtMoney(line.bonusAdjustment)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Deductions */}
        <div className="border border-slate-300 rounded overflow-hidden">
          <div className="bg-rose-50 border-b border-slate-300 px-2 py-1 font-black text-rose-900 flex justify-between">
            <span>الاستقطاعات</span>
            <span className="font-mono">{fmtMoney(totalDeductionsDisplay)}</span>
          </div>
          <div className="divide-y divide-slate-100 px-2 py-0.5">
            {Number(line.absenceDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>غياب بدون أجر ({line.unpaidAbsenceDays} يوم)</span>
                <span className="font-mono">{fmtMoney(line.absenceDeduction)}</span>
              </div>
            )}
            {Number(line.lateDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>تأخير ({line.lateMinutesNet} دقيقة)</span>
                <span className="font-mono">{fmtMoney(line.lateDeduction)}</span>
              </div>
            )}
            {Number(line.unpaidLeaveDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>إجازة بدون أجر ({line.unpaidLeaveDays} يوم)</span>
                <span className="font-mono">{fmtMoney(line.unpaidLeaveDeduction)}</span>
              </div>
            )}
            {deductions.map((d) => {
              const egp = d.valueMode === 'days' ? round2(Number(d.value || 0) * dailyRate) : round2(Number(d.value || 0));
              return (
                <div key={d.id} className="py-0.5">
                  <div className="flex justify-between">
                    <span>
                      خصم {d.valueMode === 'days' ? `(${d.value} يوم)` : ''}
                    </span>
                    <span className="font-mono text-rose-700 font-bold">{fmtMoney(egp)}</span>
                  </div>
                  {showNotesAndReasons && d.reason && (
                    <div className="text-[8.5px] text-slate-500 pr-1">السبب: {d.reason}</div>
                  )}
                </div>
              );
            })}
            {Number(line.otherDeductions || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>خصم آخر (قديم)</span>
                <span className="font-mono">{fmtMoney(line.otherDeductions)}</span>
              </div>
            )}
            {Number(line.employeeSiShare || 0) > 0 && (
              <div className="flex justify-between py-0.5">
                <span>حصة التأمينات الاجتماعية (موظف)</span>
                <span className="font-mono">{fmtMoney(line.employeeSiShare)}</span>
              </div>
            )}
            {Number(line.loanDeduction || 0) > 0 && (
              <div className="py-0.5">
                <div className="flex justify-between">
                  <span>قسط خصم سلفة</span>
                  <span className="font-mono">{fmtMoney(line.loanDeduction)}</span>
                </div>
                <div className="text-[8.5px] text-slate-500 pr-1">
                  المتبقي من السلفة: {fmtMoney(remLoan)} ج.م
                </div>
              </div>
            )}
            {totalDeductionsDisplay <= 0 && (
              <div className="py-1 text-slate-400 text-center">لا توجد استقطاعات</div>
            )}
          </div>
        </div>
      </div>

      {/* Optional Notes */}
      {showNotesAndReasons && (empAttNotes.length > 0 || line.notes) && (
        <div className="text-[8.5px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1 mb-2">
          <strong>ملاحظات: </strong>
          {line.notes && <span>{line.notes}</span>}
          {empAttNotes.map((n, i) => (
            <span key={i} className="ms-2">
              [{n.date}: {n.notes}]
            </span>
          ))}
        </div>
      )}

      {/* Net Pay Bar & Signature */}
      <div className="flex items-center justify-between bg-slate-900 text-white rounded px-3 py-1.5 mb-2">
        <span className="font-black text-[11px]">صافي المستحق للصرف</span>
        <span className="font-mono font-black text-xs">{fmtMoney(line.netPay)} ج.م</span>
      </div>

      <div className="flex items-center justify-between pt-1 text-[9.5px] text-slate-700">
        <span>توقيع الموظف بالاستلام: ________________________</span>
        <span>التاريخ: ____ / ____ / ________</span>
      </div>
    </div>
  );
}

export default function PayrollSlipPrintModal({
  isOpen,
  onClose,
  title = '',
  lines = [],
  monthKey = '',
  departmentsMap = {},
  attendanceLogs = [],
  leaveRequests = [],
  salaryAdjustments = [],
}) {
  const { companyProfile } = useCompanyProfile();
  const [showNotesAndReasons, setShowNotesAndReasons] = useState(true);

  const companyLogo = getCompanyLogoSrc('ar');
  const companyNameAr = String(companyProfile?.nameAr || companyProfile?.companyNameAr || companyProfile?.name || '').trim();
  const { monthStart, monthEnd } = useMemo(() => getMonthBounds(monthKey), [monthKey]);

  if (!isOpen) return null;

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      isAr={true}
      maxWidthClass="sm:max-w-4xl"
      title={title || `طباعة قسائم الرواتب — ${monthKey} (${lines.length})`}
      subtitle="طباعة A4 عمودي — نسختان متطابقتان في كل صفحة"
    >
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 8mm; }
          body * { visibility: hidden !important; }
          #payroll-print-root, #payroll-print-root * { visibility: visible !important; }
          #payroll-print-root {
            position: fixed !important;
            inset: 0 !important;
            width: 100% !important;
            background: white !important;
            z-index: 99999 !important;
            overflow: visible !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .payslip-sheet {
            height: 279mm !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            page-break-after: always !important;
            break-after: page !important;
            margin: 0 !important;
            padding: 2mm 0 !important;
            border: none !important;
          }
          .payslip-sheet:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
        }
      `}</style>

      <div className="space-y-3" dir="rtl">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <button
            type="button"
            onClick={() => setShowNotesAndReasons((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
              showNotesAndReasons
                ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            {showNotesAndReasons ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showNotesAndReasons ? 'الملاحظات والأسباب: ظاهرة' : 'الملاحظات والأسباب: مخفية'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة (A4 — نسختان)</span>
          </button>
        </div>

        {/* Printable Root */}
        <div id="payroll-print-root" className="space-y-6 max-h-[65vh] overflow-y-auto print:max-h-none print:overflow-visible">
          {lines.map((line) => {
            const empId = String(line.employeeId || '');
            const dept = departmentsMap[line.departmentId] || {};
            const deptName = dept.nameAr || dept.name || line.departmentId || '';
            const showBranding = Boolean(
              line.hasActiveSi ||
                Number(line.companySiShare || 0) > 0 ||
                Number(line.employeeSiShare || 0) > 0 ||
                Number(line.insurableWage || 0) > 0
            );
            const empAdj = (salaryAdjustments || []).filter(
              (a) => a && String(a.employeeId) === empId && String(a.monthKey || '').slice(0, 7) === monthKey
            );
            const empAttNotes = (attendanceLogs || []).filter(
              (l) => l && String(l.employeeId) === empId && l.date >= monthStart && l.date <= monthEnd && String(l.notes || '').trim()
            );
            const empLeaves = (leaveRequests || []).filter((r) => {
              if (!r || String(r.employeeId) !== empId) return false;
              if (String(r.status || '').toLowerCase() !== 'approved') return false;
              const s = String(r.startDate || '').slice(0, 10);
              const e = String(r.endDate || r.startDate || '').slice(0, 10);
              return s && e && s <= monthEnd && e >= monthStart;
            });

            return (
              <div
                key={empId}
                className="payslip-sheet border border-dashed border-slate-300 rounded-xl p-3 space-y-3 bg-slate-50/40"
              >
                <PayslipCopy
                  copyLabel="نسخة الموظف"
                  line={line}
                  monthKey={monthKey}
                  departmentName={deptName}
                  showCompanyBranding={showBranding}
                  companyNameAr={companyNameAr}
                  companyLogo={companyLogo}
                  showNotesAndReasons={showNotesAndReasons}
                  empAdjustments={empAdj}
                  empAttNotes={empAttNotes}
                  empLeaves={empLeaves}
                />

                <div className="flex items-center gap-2 text-slate-400 my-1">
                  <Scissors className="w-3.5 h-3.5 shrink-0" />
                  <div className="flex-1 border-t border-dashed border-slate-400" />
                </div>

                <PayslipCopy
                  copyLabel="نسخة الإدارة / الحسابات"
                  line={line}
                  monthKey={monthKey}
                  departmentName={deptName}
                  showCompanyBranding={showBranding}
                  companyNameAr={companyNameAr}
                  companyLogo={companyLogo}
                  showNotesAndReasons={showNotesAndReasons}
                  empAdjustments={empAdj}
                  empAttNotes={empAttNotes}
                  empLeaves={empLeaves}
                />
              </div>
            );
          })}
        </div>
      </div>
    </ResponsiveModal>
  );
}

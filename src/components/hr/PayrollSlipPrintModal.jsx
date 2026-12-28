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

function escHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAllowanceLabel(a, fallback) {
  return String(a?.label || a?.nameAr || a?.name || a?.nameEn || fallback).trim();
}

function buildCopyData({ line, empAdjustments, empAttNotes, empLeaves }) {
  const baseSalary = Number(line.baseSalary || 0);
  const dailyRate = baseSalary / 30;
  const allowanceItems = Array.isArray(line.allowanceItems) ? line.allowanceItems : [];
  const monthlyAllowances = allowanceItems.filter((a) => a && a.frequency !== 'daily' && Number(a.amount || 0) > 0);
  const dailyAllowances = allowanceItems.filter((a) => a && a.frequency === 'daily' && Number(a.amount || 0) > 0);
  const awards = (empAdjustments || []).filter((a) => a.kind === 'award' && a.status !== 'rejected');
  const deductions = (empAdjustments || []).filter((a) => a.kind !== 'award' && a.status !== 'rejected');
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
  const paidDays =
    line.paidDays !== undefined
      ? Number(line.paidDays || 0)
      : round2(Math.max(0, 30 - Number(line.unpaidAbsenceDays || 0) - Number(line.unpaidLeaveDays || 0) + Number(line.extraDays || 0)));

  return {
    baseSalary,
    dailyRate,
    allowanceItems,
    monthlyAllowances,
    dailyAllowances,
    awards,
    deductions,
    leaveByType,
    cashAmt,
    bankAmt,
    totalDeductionsDisplay,
    remLoan,
    paidDays,
    empAttNotes: empAttNotes || [],
    empLeaves: empLeaves || [],
  };
}

function renderCopyHtml({
  copyLabel,
  line,
  monthKey,
  departmentName,
  showCompanyBranding,
  companyNameAr,
  companyLogo,
  showNotesAndReasons,
  data,
}) {
  const payText =
    data.cashAmt > 0 && data.bankAmt > 0
      ? `مقسّم (بنك ${fmtMoney(data.bankAmt)} + نقدي ${fmtMoney(data.cashAmt)})`
      : data.bankAmt > 0
      ? 'تحويل بنكي'
      : 'نقدي';

  const headerTitleHtml =
    showCompanyBranding && companyNameAr
      ? `<div class="company-name">${escHtml(companyNameAr)}</div>
         <div class="doc-subtitle">بيان راتب شهري — ${escHtml(monthKey)}</div>`
      : `<div class="company-name">بيان مستحقات شهري — ${escHtml(monthKey)}</div>`;

  const logoHtml =
    showCompanyBranding && companyLogo
      ? `<img src="${escHtml(companyLogo)}" alt="${escHtml(companyNameAr)}" class="logo" />`
      : '';

  const earningsRows = [];
  earningsRows.push(`
    <div class="row">
      <span>الراتب الأساسي (اليوم: ${fmtMoney(data.dailyRate)})</span>
      <span class="mono bold">${fmtMoney(data.baseSalary)}</span>
    </div>
  `);
  data.monthlyAllowances.forEach((a) => {
    earningsRows.push(`
      <div class="row">
        <span>${escHtml(getAllowanceLabel(a, 'بدل شهري'))} (ثابت)</span>
        <span class="mono">${fmtMoney(a.amount)}</span>
      </div>
    `);
  });
  data.dailyAllowances.forEach((a) => {
    const days = Number(line.dailyAllowanceDays || 0);
    const amt = round2(days * Number(a.amount || 0));
    earningsRows.push(`
      <div class="row">
        <span>${escHtml(getAllowanceLabel(a, 'بدل يومي'))} <span class="muted">(${days} يوم × ${fmtMoney(a.amount)})</span></span>
        <span class="mono">${fmtMoney(amt)}</span>
      </div>
    `);
  });
  if (data.allowanceItems.length === 0 && Number(line.allowances || 0) > 0) {
    earningsRows.push(`
      <div class="row">
        <span>البدلات</span>
        <span class="mono">${fmtMoney(line.allowances)}</span>
      </div>
    `);
  }
  if (Number(line.overtimePay || 0) > 0) {
    earningsRows.push(`
      <div class="row">
        <span>عمل إضافي (${Number(line.overtimeMinutes || 0)} د)</span>
        <span class="mono">${fmtMoney(line.overtimePay)}</span>
      </div>
    `);
  }
  if (Number(line.extraDayPay || 0) > 0) {
    earningsRows.push(`
      <div class="row">
        <span>أيام إضافية (${Number(line.extraDays || 0)} × ${fmtMoney(data.dailyRate)})</span>
        <span class="mono">${fmtMoney(line.extraDayPay)}</span>
      </div>
    `);
  }
  data.awards.forEach((aw) => {
    const egp = aw.valueMode === 'days' ? round2(Number(aw.value || 0) * data.dailyRate) : round2(Number(aw.value || 0));
    earningsRows.push(`
      <div class="item-block">
        <div class="row">
          <span>مكافأة ${aw.valueMode === 'days' ? `(${aw.value} يوم)` : ''}</span>
          <span class="mono bold green">${fmtMoney(egp)}</span>
        </div>
        ${showNotesAndReasons && aw.reason ? `<div class="reason">السبب: ${escHtml(aw.reason)}</div>` : ''}
      </div>
    `);
  });
  if (Number(line.bonusAdjustment || 0) > 0) {
    earningsRows.push(`
      <div class="row">
        <span>تسوية إضافية</span>
        <span class="mono">${fmtMoney(line.bonusAdjustment)}</span>
      </div>
    `);
  }

  const deductionRows = [];
  if (Number(line.absenceDeduction || 0) > 0) {
    deductionRows.push(`
      <div class="row">
        <span>غياب بدون أجر (${Number(line.unpaidAbsenceDays || 0)} يوم)</span>
        <span class="mono">${fmtMoney(line.absenceDeduction)}</span>
      </div>
    `);
  }
  if (Number(line.lateDeduction || 0) > 0) {
    deductionRows.push(`
      <div class="row">
        <span>تأخير صباحي (${Number(line.lateMinutesNet || 0)} دقيقة)</span>
        <span class="mono">${fmtMoney(line.lateDeduction)}</span>
      </div>
    `);
  }
  if (Number(line.unpaidLeaveDeduction || 0) > 0) {
    deductionRows.push(`
      <div class="row">
        <span>إجازة بدون أجر (${Number(line.unpaidLeaveDays || 0)} يوم)</span>
        <span class="mono">${fmtMoney(line.unpaidLeaveDeduction)}</span>
      </div>
    `);
  }
  data.deductions.forEach((d) => {
    const egp = d.valueMode === 'days' ? round2(Number(d.value || 0) * data.dailyRate) : round2(Number(d.value || 0));
    deductionRows.push(`
      <div class="item-block">
        <div class="row">
          <span>خصم ${d.valueMode === 'days' ? `(${d.value} يوم)` : ''}</span>
          <span class="mono bold red">${fmtMoney(egp)}</span>
        </div>
        ${showNotesAndReasons && d.reason ? `<div class="reason">السبب: ${escHtml(d.reason)}</div>` : ''}
      </div>
    `);
  });
  if (Number(line.otherDeductions || 0) > 0) {
    deductionRows.push(`
      <div class="row">
        <span>خصم آخر</span>
        <span class="mono">${fmtMoney(line.otherDeductions)}</span>
      </div>
    `);
  }
  if (Number(line.employeeSiShare || 0) > 0) {
    deductionRows.push(`
      <div class="row">
        <span>حصة التأمينات الاجتماعية (موظف)</span>
        <span class="mono">${fmtMoney(line.employeeSiShare)}</span>
      </div>
    `);
  }
  if (Number(line.loanDeduction || 0) > 0) {
    deductionRows.push(`
      <div class="item-block">
        <div class="row">
          <span>قسط خصم سلفة</span>
          <span class="mono">${fmtMoney(line.loanDeduction)}</span>
        </div>
        <div class="reason">المتبقي من السلفة: ${fmtMoney(data.remLoan)} ج.م</div>
      </div>
    `);
  }
  if (deductionRows.length === 0) {
    deductionRows.push(`<div class="empty-ded">لا توجد استقطاعات</div>`);
  }

  const lt = data.leaveByType;
  const hasLeaves =
    Number(lt.annual || 0) > 0 ||
    Number(lt.sick || 0) > 0 ||
    Number(lt.emergency || 0) > 0 ||
    Number(lt.unpaid || 0) > 0;
  const leavesBar = hasLeaves
    ? `<div class="leaves-bar">
        <strong>الإجازات المعتمدة:</strong>
        ${Number(lt.annual || 0) > 0 ? `<span>سنوي: ${lt.annual} يوم</span>` : ''}
        ${Number(lt.sick || 0) > 0 ? `<span>مرضي: ${lt.sick} يوم</span>` : ''}
        ${Number(lt.emergency || 0) > 0 ? `<span>عارضة: ${lt.emergency} يوم</span>` : ''}
        ${Number(lt.unpaid || 0) > 0 ? `<span class="red">بدون أجر: ${lt.unpaid} يوم</span>` : ''}
      </div>`
    : '';

  const notesBar =
    showNotesAndReasons && (data.empAttNotes.length > 0 || line.notes)
      ? `<div class="notes-bar">
          <strong>ملاحظات:</strong>
          ${line.notes ? `<span>${escHtml(line.notes)}</span>` : ''}
          ${data.empAttNotes.map((n) => `<span>[${escHtml(n.date)}: ${escHtml(n.notes)}]</span>`).join(' ')}
        </div>`
      : '';

  return `
    <div class="copy">
      <div class="copy-body">
        <div class="header">
          <div class="brand">
            ${logoHtml}
            <div>${headerTitleHtml}</div>
          </div>
          <span class="copy-badge">${escHtml(copyLabel)}</span>
        </div>

        <div class="emp-grid">
          <div><span class="muted">الموظف:</span> <strong>${escHtml(line.employeeNameAr || line.employeeNameEn)}</strong></div>
          <div><span class="muted">الكود:</span> <strong class="mono">${escHtml(line.employeeCode || line.employeeId)}</strong></div>
          <div><span class="muted">القسم:</span> <strong>${escHtml(departmentName || '—')}</strong></div>
          <div><span class="muted">الصرف:</span> <strong>${escHtml(payText)}</strong></div>
        </div>

        <div class="days-grid">
          <div><div class="lbl">الأيام المستحقة</div><div class="val mono">${Number(data.paidDays.toFixed(2))}</div></div>
          <div><div class="lbl">غياب بدون أجر</div><div class="val mono red">${Number(line.unpaidAbsenceDays || 0)}</div></div>
          <div><div class="lbl">نصف يوم</div><div class="val mono">${Number(line.halfDaysCount || 0)}</div></div>
          <div><div class="lbl">تأخير (د)</div><div class="val mono amber">${Number(line.lateMinutesNet || 0)}${line.lateDayEquivalent ? ` (${round2(line.lateDayEquivalent)}ي)` : ''}</div></div>
          <div><div class="lbl">إضافي (د)</div><div class="val mono indigo">${Number(line.overtimeMinutes || 0)}${line.overtimeDayEquivalent ? ` (${round2(line.overtimeDayEquivalent)}ي)` : ''}</div></div>
          <div><div class="lbl">يوم إضافي</div><div class="val mono green">${Number(line.extraDays || 0)}</div></div>
        </div>

        ${leavesBar}

        <div class="cols">
          <div class="box">
            <div class="box-hdr green-bg">
              <span>الاستحقاقات</span>
              <span class="mono">${fmtMoney(line.grossBeforeDeductions)}</span>
            </div>
            <div class="box-body">${earningsRows.join('')}</div>
          </div>
          <div class="box">
            <div class="box-hdr red-bg">
              <span>الاستقطاعات</span>
              <span class="mono">${fmtMoney(data.totalDeductionsDisplay)}</span>
            </div>
            <div class="box-body">${deductionRows.join('')}</div>
          </div>
        </div>

        ${notesBar}
      </div>

      <div class="copy-footer">
        <div class="net-bar">
          <span>صافي المستحق للصرف</span>
          <span class="mono">${fmtMoney(line.netPay)} ج.م</span>
        </div>
        <div class="sig-row">
          <span>توقيع الموظف بالاستلام: ________________________</span>
          <span>التاريخ: ____ / ____ / ________</span>
        </div>
      </div>
    </div>
  `;
}

function buildStandalonePrintHtml({
  lines,
  monthKey,
  departmentsMap,
  attendanceLogs,
  leaveRequests,
  salaryAdjustments,
  monthStart,
  monthEnd,
  companyNameAr,
  companyLogo,
  showNotesAndReasons,
}) {
  const sheetsHtml = lines
    .map((line) => {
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
      const data = buildCopyData({ line, empAdjustments: empAdj, empAttNotes, empLeaves });

      return `
        <section class="sheet">
          ${renderCopyHtml({
            copyLabel: 'نسخة الموظف',
            line,
            monthKey,
            departmentName: deptName,
            showCompanyBranding: showBranding,
            companyNameAr,
            companyLogo,
            showNotesAndReasons,
            data,
          })}
          <div class="cut-line">
            <span class="scissors">✂</span>
            <div class="dash"></div>
          </div>
          ${renderCopyHtml({
            copyLabel: 'نسخة الإدارة / الحسابات',
            line,
            monthKey,
            departmentName: deptName,
            showCompanyBranding: showBranding,
            companyNameAr,
            companyLogo,
            showNotesAndReasons,
            data,
          })}
        </section>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>قسائم الرواتب — ${escHtml(monthKey)}</title>
  <style>
    @page { size: A4 portrait; margin: 6mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 100%;
      height: 283mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
      break-after: page;
    }
    .sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .copy {
      height: 136mm;
      border: 1px solid #64748b;
      border-radius: 6px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      font-size: 9.5px;
      line-height: 1.3;
    }
    .cut-line {
      height: 7mm;
      display: flex;
      align-items: center;
      gap: 6px;
      color: #94a3b8;
    }
    .cut-line .scissors { font-size: 11px; line-height: 1; }
    .cut-line .dash { flex: 1; border-top: 1px dashed #64748b; }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 5px;
      margin-bottom: 5px;
    }
    .brand { display: flex; align-items: center; gap: 7px; }
    .logo { width: 32px; height: 32px; object-fit: contain; border-radius: 4px; }
    .company-name { font-size: 12px; font-weight: 900; }
    .doc-subtitle { font-size: 9px; font-weight: 700; color: #475569; }
    .copy-badge {
      border: 1px solid #94a3b8;
      background: #f8fafc;
      border-radius: 4px;
      padding: 2px 7px;
      font-size: 8.5px;
      font-weight: 800;
    }
    .emp-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 4px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 4px 6px;
      margin-bottom: 5px;
      font-size: 9px;
    }
    .days-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 3px;
      text-align: center;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 3px 4px;
      margin-bottom: 5px;
    }
    .days-grid .lbl { font-size: 8px; color: #64748b; }
    .days-grid .val { font-size: 9.5px; font-weight: 800; }
    .leaves-bar {
      display: flex;
      gap: 10px;
      font-size: 8.5px;
      color: #334155;
      margin-bottom: 4px;
      padding: 0 2px;
    }
    .cols {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-bottom: 4px;
    }
    .box { border: 1px solid #94a3b8; border-radius: 4px; overflow: hidden; }
    .box-hdr {
      display: flex;
      justify-content: space-between;
      padding: 3px 6px;
      font-weight: 900;
      font-size: 9px;
      border-bottom: 1px solid #94a3b8;
    }
    .green-bg { background: #ecfdf5; color: #064e3b; }
    .red-bg { background: #fff1f2; color: #881337; }
    .box-body { padding: 2px 6px; }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 6px;
      padding: 2px 0;
      border-bottom: 1px solid #f1f5f9;
    }
    .row:last-child { border-bottom: none; }
    .item-block { border-bottom: 1px solid #f1f5f9; }
    .item-block .row { border-bottom: none; }
    .reason { font-size: 8px; color: #64748b; padding: 0 4px 2px 0; }
    .empty-ded { padding: 6px 0; text-align: center; color: #94a3b8; }
    .notes-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 8px;
      color: #475569;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 3px 6px;
      margin-bottom: 4px;
    }
    .net-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #0f172a;
      color: #fff;
      border-radius: 4px;
      padding: 5px 10px;
      font-weight: 900;
      font-size: 11px;
      margin-bottom: 6px;
    }
    .sig-row {
      display: flex;
      justify-content: space-between;
      font-size: 9px;
      color: #334155;
      padding: 0 2px;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .bold { font-weight: 800; }
    .muted { color: #64748b; }
    .green { color: #047857; }
    .red { color: #be123c; }
    .amber { color: #b45309; }
    .indigo { color: #4338ca; }
  </style>
</head>
<body>${sheetsHtml}</body>
</html>`;
}

function PayslipCopyPreview({
  copyLabel,
  line,
  monthKey,
  departmentName,
  showCompanyBranding,
  companyNameAr,
  companyLogo,
  showNotesAndReasons,
  data,
}) {
  return (
    <div dir="rtl" className="border border-slate-400 rounded-lg p-3 bg-white text-slate-900 text-[10px] leading-snug">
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

      <div className="grid grid-cols-4 gap-1.5 bg-slate-50 border border-slate-200 rounded p-1.5 mb-2">
        <div><span className="text-slate-500">الموظف: </span><strong>{line.employeeNameAr || line.employeeNameEn}</strong></div>
        <div><span className="text-slate-500">الكود: </span><strong className="font-mono">{line.employeeCode || line.employeeId}</strong></div>
        <div><span className="text-slate-500">القسم: </span><strong>{departmentName || '—'}</strong></div>
        <div>
          <span className="text-slate-500">الصرف: </span>
          <strong>
            {data.cashAmt > 0 && data.bankAmt > 0
              ? `مقسّم (بنك ${fmtMoney(data.bankAmt)} + نقدي ${fmtMoney(data.cashAmt)})`
              : data.bankAmt > 0 ? 'تحويل بنكي' : 'نقدي'}
          </strong>
        </div>
      </div>

      <div className="grid grid-cols-6 gap-1 text-center border border-slate-200 rounded p-1 mb-2 bg-white">
        <div><div className="text-[8.5px] text-slate-500">الأيام المستحقة</div><div className="font-mono font-bold">{Number(data.paidDays.toFixed(2))}</div></div>
        <div><div className="text-[8.5px] text-slate-500">غياب بدون أجر</div><div className="font-mono font-bold text-rose-700">{line.unpaidAbsenceDays || 0}</div></div>
        <div><div className="text-[8.5px] text-slate-500">نصف يوم</div><div className="font-mono font-bold">{line.halfDaysCount || 0}</div></div>
        <div><div className="text-[8.5px] text-slate-500">تأخير (د)</div><div className="font-mono font-bold text-amber-700">{line.lateMinutesNet || 0}{line.lateDayEquivalent ? ` (${round2(line.lateDayEquivalent)}ي)` : ''}</div></div>
        <div><div className="text-[8.5px] text-slate-500">إضافي (د)</div><div className="font-mono font-bold text-indigo-700">{line.overtimeMinutes || 0}{line.overtimeDayEquivalent ? ` (${round2(line.overtimeDayEquivalent)}ي)` : ''}</div></div>
        <div><div className="text-[8.5px] text-slate-500">يوم إضافي</div><div className="font-mono font-bold text-emerald-700">{line.extraDays || 0}</div></div>
      </div>

      <div className="grid grid-cols-2 gap-2 mb-2">
        <div className="border border-slate-300 rounded overflow-hidden">
          <div className="bg-emerald-50 border-b border-slate-300 px-2 py-1 font-black text-emerald-900 flex justify-between">
            <span>الاستحقاقات</span>
            <span className="font-mono">{fmtMoney(line.grossBeforeDeductions)}</span>
          </div>
          <div className="divide-y divide-slate-100 px-2 py-0.5">
            <div className="flex justify-between py-0.5"><span>الراتب الأساسي (اليوم: {fmtMoney(data.dailyRate)})</span><span className="font-mono font-bold">{fmtMoney(data.baseSalary)}</span></div>
            {data.monthlyAllowances.map((a, idx) => (
              <div key={`m-${idx}`} className="flex justify-between py-0.5"><span>{getAllowanceLabel(a, 'بدل شهري')} (ثابت)</span><span className="font-mono">{fmtMoney(a.amount)}</span></div>
            ))}
            {data.dailyAllowances.map((a, idx) => {
              const days = Number(line.dailyAllowanceDays || 0);
              return (
                <div key={`d-${idx}`} className="flex justify-between py-0.5">
                  <span>{getAllowanceLabel(a, 'بدل يومي')} <span className="text-[8.5px] text-slate-500">({days} × {fmtMoney(a.amount)})</span></span>
                  <span className="font-mono">{fmtMoney(round2(days * Number(a.amount || 0)))}</span>
                </div>
              );
            })}
            {data.allowanceItems.length === 0 && Number(line.allowances || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>البدلات</span><span className="font-mono">{fmtMoney(line.allowances)}</span></div>
            )}
            {Number(line.overtimePay || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>عمل إضافي ({line.overtimeMinutes || 0} د)</span><span className="font-mono">{fmtMoney(line.overtimePay)}</span></div>
            )}
            {Number(line.extraDayPay || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>أيام إضافية ({line.extraDays})</span><span className="font-mono">{fmtMoney(line.extraDayPay)}</span></div>
            )}
            {data.awards.map((aw) => {
              const egp = aw.valueMode === 'days' ? round2(Number(aw.value || 0) * data.dailyRate) : round2(Number(aw.value || 0));
              return (
                <div key={aw.id} className="py-0.5">
                  <div className="flex justify-between"><span>مكافأة {aw.valueMode === 'days' ? `(${aw.value} يوم)` : ''}</span><span className="font-mono text-emerald-700 font-bold">{fmtMoney(egp)}</span></div>
                  {showNotesAndReasons && aw.reason && <div className="text-[8.5px] text-slate-500 pr-1">السبب: {aw.reason}</div>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="border border-slate-300 rounded overflow-hidden">
          <div className="bg-rose-50 border-b border-slate-300 px-2 py-1 font-black text-rose-900 flex justify-between">
            <span>الاستقطاعات</span>
            <span className="font-mono">{fmtMoney(data.totalDeductionsDisplay)}</span>
          </div>
          <div className="divide-y divide-slate-100 px-2 py-0.5">
            {Number(line.absenceDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>غياب بدون أجر ({line.unpaidAbsenceDays})</span><span className="font-mono">{fmtMoney(line.absenceDeduction)}</span></div>
            )}
            {Number(line.lateDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>تأخير صباحي ({line.lateMinutesNet} د)</span><span className="font-mono">{fmtMoney(line.lateDeduction)}</span></div>
            )}
            {Number(line.unpaidLeaveDeduction || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>إجازة بدون أجر ({line.unpaidLeaveDays})</span><span className="font-mono">{fmtMoney(line.unpaidLeaveDeduction)}</span></div>
            )}
            {data.deductions.map((d) => {
              const egp = d.valueMode === 'days' ? round2(Number(d.value || 0) * data.dailyRate) : round2(Number(d.value || 0));
              return (
                <div key={d.id} className="py-0.5">
                  <div className="flex justify-between"><span>خصم {d.valueMode === 'days' ? `(${d.value} يوم)` : ''}</span><span className="font-mono text-rose-700 font-bold">{fmtMoney(egp)}</span></div>
                  {showNotesAndReasons && d.reason && <div className="text-[8.5px] text-slate-500 pr-1">السبب: {d.reason}</div>}
                </div>
              );
            })}
            {Number(line.employeeSiShare || 0) > 0 && (
              <div className="flex justify-between py-0.5"><span>التأمينات الاجتماعية</span><span className="font-mono">{fmtMoney(line.employeeSiShare)}</span></div>
            )}
            {Number(line.loanDeduction || 0) > 0 && (
              <div className="py-0.5">
                <div className="flex justify-between"><span>قسط سلفة</span><span className="font-mono">{fmtMoney(line.loanDeduction)}</span></div>
                <div className="text-[8.5px] text-slate-500 pr-1">المتبقي: {fmtMoney(data.remLoan)} ج.م</div>
              </div>
            )}
            {data.totalDeductionsDisplay <= 0 && (
              <div className="py-1 text-slate-400 text-center">لا توجد استقطاعات</div>
            )}
          </div>
        </div>
      </div>

      {showNotesAndReasons && (data.empAttNotes.length > 0 || line.notes) && (
        <div className="text-[8.5px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1 mb-2">
          <strong>ملاحظات: </strong>
          {line.notes && <span>{line.notes}</span>}
          {data.empAttNotes.map((n, i) => (
            <span key={i} className="ms-2">[{n.date}: {n.notes}]</span>
          ))}
        </div>
      )}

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

  const handlePrint = () => {
    if (typeof document === 'undefined' || lines.length === 0) return;
    const html = buildStandalonePrintHtml({
      lines,
      monthKey,
      departmentsMap,
      attendanceLogs,
      leaveRequests,
      salaryAdjustments,
      monthStart,
      monthEnd,
      companyNameAr,
      companyLogo,
      showNotesAndReasons,
    });

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = win?.document;
    if (!doc) {
      iframe.remove();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const triggerPrint = () => {
      try {
        win.focus();
        win.print();
      } finally {
        setTimeout(() => iframe.remove(), 1000);
      }
    };

    const imgs = Array.from(doc.images || []);
    if (imgs.length === 0) {
      setTimeout(triggerPrint, 120);
      return;
    }
    let done = 0;
    let printed = false;
    const finish = () => {
      if (printed) return;
      done += 1;
      if (done >= imgs.length) {
        printed = true;
        setTimeout(triggerPrint, 80);
      }
    };
    imgs.forEach((img) => {
      if (img.complete) finish();
      else {
        img.addEventListener('load', finish, { once: true });
        img.addEventListener('error', finish, { once: true });
      }
    });
    setTimeout(() => {
      if (!printed) {
        printed = true;
        triggerPrint();
      }
    }, 800);
  };

  if (!isOpen) return null;

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      isAr={true}
      maxWidthClass="sm:max-w-4xl"
      title={title || `طباعة قسائم الرواتب — ${monthKey} (${lines.length})`}
      subtitle="صفحة A4 عمودية واحدة لكل موظف مقسّمة إلى نصفين متطابقين"
    >
      <div className="space-y-3" dir="rtl">
        <div className="flex flex-wrap items-center justify-between gap-2">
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
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة (صفحة A4 واحدة — نسختان)</span>
          </button>
        </div>

        <div className="space-y-6 max-h-[65vh] overflow-y-auto">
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
            const data = buildCopyData({ line, empAdjustments: empAdj, empAttNotes, empLeaves });

            return (
              <div key={empId} className="border border-dashed border-slate-300 rounded-xl p-3 space-y-3 bg-slate-50/40">
                <PayslipCopyPreview
                  copyLabel="نسخة الموظف"
                  line={line}
                  monthKey={monthKey}
                  departmentName={deptName}
                  showCompanyBranding={showBranding}
                  companyNameAr={companyNameAr}
                  companyLogo={companyLogo}
                  showNotesAndReasons={showNotesAndReasons}
                  data={data}
                />
                <div className="flex items-center gap-2 text-slate-400 my-1">
                  <Scissors className="w-3.5 h-3.5 shrink-0" />
                  <div className="flex-1 border-t border-dashed border-slate-400" />
                </div>
                <PayslipCopyPreview
                  copyLabel="نسخة الإدارة / الحسابات"
                  line={line}
                  monthKey={monthKey}
                  departmentName={deptName}
                  showCompanyBranding={showBranding}
                  companyNameAr={companyNameAr}
                  companyLogo={companyLogo}
                  showNotesAndReasons={showNotesAndReasons}
                  data={data}
                />
              </div>
            );
          })}
        </div>
      </div>
    </ResponsiveModal>
  );
}

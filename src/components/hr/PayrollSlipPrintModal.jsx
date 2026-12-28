import React, { useMemo, useState } from 'react';
import { Printer, Eye, EyeOff, Scissors } from 'lucide-react';
import ResponsiveModal from '../ResponsiveModal';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc } from '../../utils/brandLogos';
import {
  getMonthBounds,
  HR_LEAVE_TYPES_MAP,
  resolveEventAppearance,
} from '../../utils/hrDrop2And3Helpers';
import { HrEventIcon } from './HrEventAppearance';

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

// Crisp 13x13 black SVG icons matching HR_EVENT_ICON_COMPONENTS for standalone print iframe
const PRINT_ICON_SVGS = {
  Clock: `<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/>`,
  Timer: `<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>`,
  AlarmClock: `<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/>`,
  UserX: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="17" x2="22" y1="8" y2="13"/><line x1="22" x2="17" y1="8" y2="13"/>`,
  UserMinus: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="22" x2="16" y1="11" y2="11"/>`,
  CalendarCheck2: `<path d="M8 2v4M16 2v4M21 14V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8M3 10h18"/><path d="m16 20 2 2 4-4"/>`,
  CalendarPlus: `<path d="M8 2v4M16 2v4M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8M3 10h18M16 19h6M19 16v6"/>`,
  CalendarClock: `<path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M16 2v4M8 2v4M3 10h5"/><circle cx="16" cy="16" r="6"/><path d="M16 14v2l1 1"/>`,
  PieChart: `<path d="M21.21 15.89A10 10 0 1 1 8 2.83M22 12A10 10 0 0 0 12 2v10z"/>`,
  Star: `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>`,
  Sparkles: `<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>`,
  AlertTriangle: `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/>`,
  Ban: `<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>`,
  Hourglass: `<path d="M5 22h14M5 2h14M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>`,
  Sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2m-15.66 6.34-1.41 1.41M19.07 4.93l-1.41 1.41"/>`,
};

function buildPrintIconSvg(iconKey) {
  const inner = PRINT_ICON_SVGS[iconKey] || PRINT_ICON_SVGS.Clock;
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0;">${inner}</svg>`;
}

const CHIP_STYLES = {
  absent: { bg: '#fff1f2', border: '#fecdd3', text: '#881337', order: 1 },
  half_day: { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412', order: 2 },
  extra_day: { bg: '#f5f3ff', border: '#ddd6fe', text: '#5b21b6', order: 3 },
  leave_annual: { bg: '#f0f9ff', border: '#bae6fd', text: '#075985', order: 4 },
  leave_casual: { bg: '#eef2ff', border: '#c7d2fe', text: '#3730a3', order: 5 },
  leave_sick: { bg: '#fffbeb', border: '#fde68a', text: '#92400e', order: 6 },
  leave_unpaid: { bg: '#fff1f2', border: '#fecdd3', text: '#be123c', order: 7 },
  leave_maternity_paternity: { bg: '#faf5ff', border: '#e9d5ff', text: '#6b21a8', order: 8 },
  leave_bereavement: { bg: '#f8fafc', border: '#cbd5e1', text: '#334155', order: 9 },
  holiday: { bg: '#ecfdf5', border: '#a7f3d0', text: '#065f46', order: 10 },
};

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

function getArabicWeekday(isoDate) {
  const dt = new Date(`${String(isoDate || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  return ARABIC_WEEKDAYS[dt.getUTCDay()] || '';
}

function addDaysIso(isoDate, delta) {
  const dt = new Date(`${String(isoDate || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function expandDatesInRange(startIso, endIso) {
  const out = [];
  let cur = String(startIso || '').slice(0, 10);
  const end = String(endIso || startIso || '').slice(0, 10);
  let guard = 0;
  while (cur && end && cur <= end && guard < 40) {
    out.push(cur);
    cur = addDaysIso(cur, 1);
    guard += 1;
  }
  return out;
}

function normalizeHolidayBaseName(name) {
  return String(name || '')
    .replace(/\s*\(\d+\)\s*$/g, '')
    .replace(/\s*-\s*اليوم\s*\d+\s*$/g, '')
    .trim();
}

/**
 * Builds grouped event chips for the bottom strip of a payslip:
 * - Excludes regular weekly weekends.
 * - Includes: absent, half_day, extra_day, all approved leaves, and official holidays (with name).
 * - Groups consecutive calendar days sharing the same event type (and holiday base name).
 */
function buildGroupedEventChips({ empAttLogs, empLeaves, officialHolidays, workPolicies, monthStart, monthEnd }) {
  const entries = [];
  const seenKey = new Set();

  const iconForEvent = (attType) => resolveEventAppearance(attType, workPolicies)?.icon || 'Clock';

  const pushEntry = (date, groupKey, styleKey, iconKey, label, note = '') => {
    if (!date || date < monthStart || date > monthEnd) return;
    const dedup = `${date}::${groupKey}`;
    if (seenKey.has(dedup)) return;
    seenKey.add(dedup);
    entries.push({ date, groupKey, styleKey, iconKey, label, note: String(note || '').trim() });
  };

  // Attendance exceptions using icons configured in #hr_config → Work Policies
  (empAttLogs || []).forEach((log) => {
    const t = String(log?.type || '').toLowerCase();
    const note = String(log?.notes || '').trim();
    if (t === 'absent') pushEntry(log.date, 'absent', 'absent', iconForEvent('absent'), 'غياب', note);
    else if (t === 'half_day') pushEntry(log.date, 'half_day', 'half_day', iconForEvent('half_day'), 'نصف يوم', note);
    else if (t === 'extra_day') pushEntry(log.date, 'extra_day', 'extra_day', iconForEvent('extra_day'), 'يوم إضافي', note);
  });

  // Approved leaves (expanded day by day inside target month)
  const leaveIconKey = iconForEvent('approved_leave');
  (empLeaves || []).forEach((lv) => {
    const lvType = String(lv?.leaveType || 'annual').toLowerCase();
    const meta = HR_LEAVE_TYPES_MAP[lvType];
    const label = meta ? `إجازة ${meta.labelAr}` : 'إجازة معتمدة';
    const styleKey = CHIP_STYLES[`leave_${lvType}`] ? `leave_${lvType}` : 'leave_annual';
    const note = String(lv?.reason || lv?.notes || '').trim();
    const s = String(lv.startDate || '').slice(0, 10);
    const e = String(lv.endDate || lv.startDate || '').slice(0, 10);
    const overlapStart = s < monthStart ? monthStart : s;
    const overlapEnd = e > monthEnd ? monthEnd : e;
    expandDatesInRange(overlapStart, overlapEnd).forEach((d) => {
      pushEntry(d, `leave_${lvType}`, styleKey, leaveIconKey, label, note);
    });
  });

  // Official holidays (specific name/label)
  (officialHolidays || []).forEach((h) => {
    const d = String(h?.date || '').slice(0, 10);
    if (!d || d < monthStart || d > monthEnd) return;
    const rawName = String(h?.nameAr || h?.nameEn || 'عطلة رسمية').trim();
    const baseName = normalizeHolidayBaseName(rawName) || 'عطلة رسمية';
    pushEntry(d, `holiday_${baseName}`, 'holiday', 'Sparkles', baseName);
  });

  // Group consecutive dates per groupKey
  const byGroup = new Map();
  entries.forEach((ev) => {
    if (!byGroup.has(ev.groupKey)) byGroup.set(ev.groupKey, []);
    byGroup.get(ev.groupKey).push(ev);
  });

  const grouped = [];
  byGroup.forEach((list) => {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let cur = null;
    list.forEach((ev) => {
      if (cur && addDaysIso(cur.endDate, 1) === ev.date) {
        cur.endDate = ev.date;
        cur.dayCount += 1;
        if (ev.note && !cur.notesList.includes(ev.note)) cur.notesList.push(ev.note);
      } else {
        if (cur) grouped.push(cur);
        cur = {
          startDate: ev.date,
          endDate: ev.date,
          dayCount: 1,
          groupKey: ev.groupKey,
          styleKey: ev.styleKey,
          iconKey: ev.iconKey,
          label: ev.label,
          notesList: ev.note ? [ev.note] : [],
        };
      }
    });
    if (cur) grouped.push(cur);
  });

  // Group visually by event type order, then chronologically within each type
  grouped.sort((a, b) => {
    const oa = (CHIP_STYLES[a.styleKey] || CHIP_STYLES.leave_annual).order || 99;
    const ob = (CHIP_STYLES[b.styleKey] || CHIP_STYLES.leave_annual).order || 99;
    if (oa !== ob) return oa - ob;
    if (a.label !== b.label) return a.label.localeCompare(b.label);
    return a.startDate.localeCompare(b.startDate);
  });

  return grouped.map((g) => ({
    ...g,
    style: CHIP_STYLES[g.styleKey] || CHIP_STYLES.leave_annual,
    iconSvg: buildPrintIconSvg(g.iconKey),
    notesText: g.notesList.join(' • '),
    dateText:
      g.dayCount === 1
        ? `${getArabicWeekday(g.startDate)} ${g.startDate}`
        : `${getArabicWeekday(g.startDate)} ${g.startDate} ← ${getArabicWeekday(g.endDate)} ${g.endDate} (${g.dayCount} أيام)`,
  }));
}

function buildCopyData({ line, empAttLogs, empAdjustments, empAttNotes, empLeaves, officialHolidays, workPolicies, monthStart, monthEnd }) {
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

  const eventChips = buildGroupedEventChips({
    empAttLogs,
    empLeaves,
    officialHolidays,
    workPolicies,
    monthStart,
    monthEnd,
  });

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
    eventChips,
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
        <span>وقت إضافي (${Number(line.overtimeMinutes || 0)} د)</span>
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

  const showSignature = copyLabel !== 'نسخة الإدارة / الحسابات';

  const chipsHtml =
    data.eventChips.length > 0
      ? `<div class="chips-strip">
          ${data.eventChips
            .map((c) => {
              const hasNote = showNotesAndReasons && Boolean(c.notesText);
              return `<span class="ev-chip ${hasNote ? 'ev-chip-noted' : ''}" style="background:${c.style.bg};border-color:${c.style.border};color:${c.style.text};">
                <span class="ev-top">
                  <span class="ev-ico">${c.iconSvg}</span>
                  <strong>${escHtml(c.label)}</strong>
                  <span class="ev-date">${escHtml(c.dateText)}</span>
                </span>
                ${hasNote ? `<span class="ev-note">${escHtml(c.notesText)}</span>` : ''}
              </span>`;
            })
            .join('')}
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
          <div><div class="lbl">تأخير (د)</div><div class="val mono amber">${Number(line.lateMinutesNet || 0)}</div></div>
          <div><div class="lbl">وقت إضافي (د)</div><div class="val mono indigo">${Number(line.overtimeMinutes || 0)}</div></div>
          <div><div class="lbl">يوم إضافي</div><div class="val mono green">${Number(line.extraDays || 0)}</div></div>
        </div>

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
        ${chipsHtml}
      </div>

      <div class="copy-footer">
        <div class="net-bar">
          <span>صافي المستحق للصرف</span>
          <span class="mono">${fmtMoney(line.netPay)} ج.م</span>
        </div>
        ${showSignature ? `<div class="sig-row">
          <span>توقيع الموظف بالاستلام: ________________________</span>
          <span>التاريخ: ____ / ____ / ________</span>
        </div>` : ''}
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
  officialHolidays,
  workPolicies,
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
      const empAttLogs = (attendanceLogs || []).filter(
        (l) => l && String(l.employeeId) === empId && l.date >= monthStart && l.date <= monthEnd
      );
      const empAdj = (salaryAdjustments || []).filter(
        (a) => a && String(a.employeeId) === empId && String(a.monthKey || '').slice(0, 7) === monthKey
      );
      const empAttNotes = empAttLogs.filter((l) => String(l.notes || '').trim());
      const empLeaves = (leaveRequests || []).filter((r) => {
        if (!r || String(r.employeeId) !== empId) return false;
        if (String(r.status || '').toLowerCase() !== 'approved') return false;
        const s = String(r.startDate || '').slice(0, 10);
        const e = String(r.endDate || r.startDate || '').slice(0, 10);
        return s && e && s <= monthEnd && e >= monthStart;
      });
      const data = buildCopyData({
        line,
        empAttLogs,
        empAdjustments: empAdj,
        empAttNotes,
        empLeaves,
        officialHolidays,
        workPolicies,
        monthStart,
        monthEnd,
      });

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
      padding: 7px 10px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      font-size: 9.2px;
      line-height: 1.28;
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
      padding-bottom: 4px;
      margin-bottom: 4px;
    }
    .brand { display: flex; align-items: center; gap: 7px; }
    .logo { width: 60px; height: 60px; object-fit: contain; border-radius: 6px; }
    .company-name { font-size: 12px; font-weight: 900; }
    .doc-subtitle { font-size: 9px; font-weight: 700; color: #475569; }
    .copy-badge {
      border: 1px solid #94a3b8;
      background: #f8fafc;
      border-radius: 4px;
      padding: 2px 7px;
      font-size: 8.3px;
      font-weight: 800;
    }
    .emp-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 5px 8px;
      margin-bottom: 4px;
      font-size: 11.8px;
      line-height: 1.3;
    }
    .days-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 3px;
      text-align: center;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 3px 4px;
      margin-bottom: 4px;
    }
    .days-grid .lbl { font-size: 7.8px; color: #64748b; }
    .days-grid .val { font-size: 9.2px; font-weight: 800; }
    .cols {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-bottom: 3px;
    }
    .box { border: 1px solid #94a3b8; border-radius: 4px; overflow: hidden; }
    .box-hdr {
      display: flex;
      justify-content: space-between;
      padding: 2.5px 6px;
      font-weight: 900;
      font-size: 8.8px;
      border-bottom: 1px solid #94a3b8;
    }
    .green-bg { background: #ecfdf5; color: #064e3b; }
    .red-bg { background: #fff1f2; color: #881337; }
    .box-body { padding: 1.5px 6px; }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 6px;
      padding: 1.5px 0;
      border-bottom: 1px solid #f1f5f9;
    }
    .row:last-child { border-bottom: none; }
    .item-block { border-bottom: 1px solid #f1f5f9; }
    .item-block .row { border-bottom: none; }
    .reason { font-size: 7.8px; color: #64748b; padding: 0 4px 1.5px 0; }
    .empty-ded { padding: 5px 0; text-align: center; color: #94a3b8; }
    .notes-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      font-size: 7.8px;
      color: #475569;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 2.5px 6px;
      margin-bottom: 3px;
    }
    .chips-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 5px;
    }
    .ev-chip {
      display: inline-flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      padding: 3px 8px;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      font-size: 8.6px;
      line-height: 1.25;
      white-space: nowrap;
    }
    .ev-chip-noted {
      border-radius: 8px;
      padding: 4px 9px;
      white-space: normal;
    }
    .ev-top { display: inline-flex; align-items: center; gap: 5px; }
    .ev-note { font-size: 7.8px; opacity: 0.9; padding-right: 18px; line-height: 1.25; }
    .ev-ico { display: inline-flex; align-items: center; flex-shrink: 0; color: #000000; }
    .ev-date { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 8px; opacity: 0.92; }
    .net-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #f1f5f9;
      color: #0f172a;
      border: 1.5px solid #94a3b8;
      border-radius: 5px;
      padding: 4px 10px;
      font-weight: 900;
      font-size: 11px;
      margin-bottom: 0;
    }
    .sig-row {
      display: flex;
      justify-content: space-between;
      font-size: 9px;
      color: #334155;
      padding: 14px 2px 2px;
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
  const showSignature = copyLabel !== 'نسخة الإدارة / الحسابات';
  return (
    <div dir="rtl" className="border border-slate-400 rounded-lg p-3 bg-white text-slate-900 text-[10px] leading-snug">
      <div className="flex items-center justify-between border-b border-slate-300 pb-2 mb-2">
        <div className="flex items-center gap-2.5">
          {showCompanyBranding && companyLogo && (
            <img src={companyLogo} alt={companyNameAr} className="h-[72px] w-[72px] object-contain rounded-md" />
          )}
          <div>
            {showCompanyBranding && companyNameAr ? (
              <>
                <div className="text-sm font-black text-slate-900">{companyNameAr}</div>
                <div className="text-[11px] font-bold text-slate-600">بيان راتب شهري — {monthKey}</div>
              </>
            ) : (
              <div className="text-sm font-black text-slate-900">بيان مستحقات شهري — {monthKey}</div>
            )}
          </div>
        </div>
        <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold text-[9px] text-slate-700">
          {copyLabel}
        </span>
      </div>

      <div className="grid grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded p-2 mb-2 text-[13px] leading-snug">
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
        <div><div className="text-[8.5px] text-slate-500">تأخير (د)</div><div className="font-mono font-bold text-amber-700">{line.lateMinutesNet || 0}</div></div>
        <div><div className="text-[8.5px] text-slate-500">وقت إضافي (د)</div><div className="font-mono font-bold text-indigo-700">{line.overtimeMinutes || 0}</div></div>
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
              <div className="flex justify-between py-0.5"><span>وقت إضافي ({line.overtimeMinutes || 0} د)</span><span className="font-mono">{fmtMoney(line.overtimePay)}</span></div>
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

      {data.eventChips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-1.5 mb-2">
          {data.eventChips.map((c, idx) => {
            const hasNote = showNotesAndReasons && Boolean(c.notesText);
            return (
              <span
                key={`${c.groupKey}-${idx}`}
                style={{ backgroundColor: c.style.bg, borderColor: c.style.border, color: c.style.text }}
                className={`inline-flex flex-col items-start gap-0.5 border text-[10px] ${
                  hasNote ? 'px-2.5 py-1.5 rounded-lg' : 'px-2.5 py-1 rounded-full whitespace-nowrap'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <HrEventIcon iconKey={c.iconKey} className="w-3.5 h-3.5 text-black shrink-0" />
                  <strong>{c.label}</strong>
                  <span className="font-mono text-[9px] opacity-90">{c.dateText}</span>
                </span>
                {hasNote && (
                  <span className="text-[9px] opacity-90 pr-5 leading-snug">{c.notesText}</span>
                )}
              </span>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between bg-slate-100 text-slate-900 border border-slate-400 rounded px-3 py-1.5">
        <span className="font-black text-[11px]">صافي المستحق للصرف</span>
        <span className="font-mono font-black text-xs">{fmtMoney(line.netPay)} ج.م</span>
      </div>
      {showSignature && (
        <div className="flex items-center justify-between pt-4 pb-1 text-[9.5px] text-slate-700">
          <span>توقيع الموظف بالاستلام: ________________________</span>
          <span>التاريخ: ____ / ____ / ________</span>
        </div>
      )}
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
  hrConfig = {},
}) {
  const { companyProfile } = useCompanyProfile();
  const [showNotesAndReasons, setShowNotesAndReasons] = useState(true);

  const companyLogo = getCompanyLogoSrc('ar');
  const companyNameAr = String(companyProfile?.nameAr || companyProfile?.companyNameAr || companyProfile?.name || '').trim();
  const { monthStart, monthEnd } = useMemo(() => getMonthBounds(monthKey), [monthKey]);

  const workPolicies = hrConfig?.workPolicies || {};
  const officialHolidays = useMemo(() => {
    if (Array.isArray(hrConfig?.workPolicies?.officialHolidays)) return hrConfig.workPolicies.officialHolidays;
    if (Array.isArray(hrConfig?.officialHolidays)) return hrConfig.officialHolidays;
    return [];
  }, [hrConfig]);

  // For bulk printing (>1 employee), exclude employees with netPay <= 0
  const isBulk = lines.length > 1;
  const printableLines = useMemo(
    () => (isBulk ? lines.filter((l) => Number(l?.netPay || 0) > 0) : lines),
    [lines, isBulk]
  );
  const excludedZeroCount = isBulk ? lines.length - printableLines.length : 0;

  const handlePrint = () => {
    if (typeof document === 'undefined' || printableLines.length === 0) return;
    const html = buildStandalonePrintHtml({
      lines: printableLines,
      monthKey,
      departmentsMap,
      attendanceLogs,
      leaveRequests,
      salaryAdjustments,
      officialHolidays,
      workPolicies,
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
      title={title || `طباعة قسائم الرواتب — ${monthKey} (${printableLines.length})`}
      subtitle="صفحة A4 عمودية واحدة لكل موظف مقسّمة إلى نصفين متطابقين"
    >
      <div className="space-y-3" dir="rtl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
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
            {excludedZeroCount > 0 && (
              <span className="px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                تم استبعاد {excludedZeroCount} موظف بصافي 0.00 ج.م
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={printableLines.length === 0}
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة ({printableLines.length} صفحة A4 — نسختان)</span>
          </button>
        </div>

        <div className="space-y-6 max-h-[65vh] overflow-y-auto">
          {printableLines.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد قسائم ذات صافي أكبر من صفر للطباعة.
            </div>
          ) : (
            printableLines.map((line) => {
              const empId = String(line.employeeId || '');
              const dept = departmentsMap[line.departmentId] || {};
              const deptName = dept.nameAr || dept.name || line.departmentId || '';
              const showBranding = Boolean(
                line.hasActiveSi ||
                  Number(line.companySiShare || 0) > 0 ||
                  Number(line.employeeSiShare || 0) > 0 ||
                  Number(line.insurableWage || 0) > 0
              );
              const empAttLogs = (attendanceLogs || []).filter(
                (l) => l && String(l.employeeId) === empId && l.date >= monthStart && l.date <= monthEnd
              );
              const empAdj = (salaryAdjustments || []).filter(
                (a) => a && String(a.employeeId) === empId && String(a.monthKey || '').slice(0, 7) === monthKey
              );
              const empAttNotes = empAttLogs.filter((l) => String(l.notes || '').trim());
              const empLeaves = (leaveRequests || []).filter((r) => {
                if (!r || String(r.employeeId) !== empId) return false;
                if (String(r.status || '').toLowerCase() !== 'approved') return false;
                const s = String(r.startDate || '').slice(0, 10);
                const e = String(r.endDate || r.startDate || '').slice(0, 10);
                return s && e && s <= monthEnd && e >= monthStart;
              });
              const data = buildCopyData({
                line,
                empAttLogs,
                empAdjustments: empAdj,
                empAttNotes,
                empLeaves,
                officialHolidays,
                workPolicies,
                monthStart,
                monthEnd,
              });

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
            })
          )}
        </div>
      </div>
    </ResponsiveModal>
  );
}

import React, { useMemo, useState } from 'react';
import { Printer, List, CalendarDays, Layers } from 'lucide-react';
import ResponsiveModal from '../ResponsiveModal';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc } from '../../utils/brandLogos';
import {
  groupRepRules,
  SALES_REP_ACQUISITION_TAG_MAP,
} from '../../utils/hrRepScorecardHelpers';
import {
  buildDailyDeliveryBreakdown,
  escPrintHtml,
} from '../../utils/hrCommissionPrintHelpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function openPrintIframe(docHtml) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  iframe.contentWindow.document.open();
  iframe.contentWindow.document.write(docHtml);
  iframe.contentWindow.document.close();
  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => {
      if (document.body.contains(iframe)) document.body.removeChild(iframe);
    }, 1500);
  }, 250);
}

const BASE_PRINT_CSS = `
  @page { size: A4 portrait; margin: 11mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 10.5px;
    line-height: 1.45;
    background: #fff;
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 8px;
    margin-bottom: 10px;
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand img { height: 38px; width: auto; object-fit: contain; }
  .doc-title { font-size: 16px; font-weight: 900; margin: 0; }
  .doc-sub { font-size: 10.5px; color: #475569; margin: 2px 0 0; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
  .kpi-box { border: 1px solid #cbd5e1; border-radius: 5px; padding: 6px 8px; background: #f8fafc; }
  .kpi-box.total { background: #0f172a; color: #fff; border-color: #0f172a; }
  .kpi-label { font-size: 9.5px; color: #475569; font-weight: 700; }
  .kpi-box.total .kpi-label { color: #cbd5e1; }
  .kpi-val { font-size: 13px; font-weight: 900; font-family: monospace; margin-top: 2px; }
  h2.sec-title { font-size: 12px; font-weight: 900; margin: 10px 0 5px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; font-size: 9.8px; margin-bottom: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: right; vertical-align: middle; }
  th { background: #f1f5f9; font-weight: 800; }
  tr.day-sub td { background: #f8fafc; font-weight: 800; }
  tr.grp-hdr td { background: #e2e8f0; font-weight: 900; }
  tfoot td { background: #f1f5f9; font-weight: 900; border-top: 2px solid #0f172a; }
  .mono { font-family: monospace; direction: ltr; unicode-bidi: embed; }
  .num { font-family: monospace; text-align: left; direction: ltr; unicode-bidi: embed; }
  .ctr { text-align: center; }
  .neg { color: #be123c; }
  .pos { color: #047857; }
  .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 16px; font-size: 10px; font-weight: 700; break-inside: avoid; }
  .sig-box { border-top: 1px solid #94a3b8; padding-top: 4px; text-align: center; margin-top: 22px; }
  .footer-note { margin-top: 8px; font-size: 9px; color: #64748b; text-align: center; }
`;

export default function CommissionReportPrintModal({
  isOpen,
  onClose,
  mode = 'combined_summary', // 'delivery_emp' | 'sales_emp' | 'loading_emp' | 'quality_emp' | 'combined_summary'
  monthKey = '',
  report = null,
  loadingReport = null,
  qualityReport = null,
  employeeRow = null,
  scorecard = null,
  segments = [],
  categories = [],
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();
  const [dailyMode, setDailyMode] = useState('detailed'); // 'detailed' | 'compact'
  const [scorecardGroupBy, setScorecardGroupBy] = useState('zone'); // 'zone' | 'segment' | 'category'

  const companyNameAr = companyProfile?.nameAr || companyProfile?.companyNameAr || 'شركة الطاووس';
  const logoSrc = getCompanyLogoSrc(companyProfile);

  const segmentsById = useMemo(() => {
    const m = new Map();
    (Array.isArray(segments) ? segments : []).forEach((s) => {
      if (s?.id) m.set(String(s.id), s);
    });
    return m;
  }, [segments]);

  const categoriesById = useMemo(() => {
    const m = new Map();
    (Array.isArray(categories) ? categories : []).forEach((c) => {
      if (c?.id) m.set(String(c.id), c);
    });
    return m;
  }, [categories]);

  const deliveryDaily = useMemo(() => {
    if (mode !== 'delivery_emp' || !report || !employeeRow) return [];
    return buildDailyDeliveryBreakdown({
      orderLines: report.orderLines || [],
      employeeId: employeeRow.employeeId || '',
      employeeName: employeeRow.nameAr || employeeRow.nameEn || '',
    });
  }, [mode, report, employeeRow]);

  const combinedRows = useMemo(() => {
    if (mode !== 'combined_summary' || (!report && !loadingReport && !qualityReport)) return [];
    const map = new Map();
    const ensure = (r) => {
      if (!map.has(r.key)) {
        map.set(r.key, {
          key: r.key,
          employeeCode: r.employeeCode || '',
          nameAr: r.nameAr || r.nameEn || r.key,
          deliveryTotal: 0,
          salesTotal: 0,
          loadingTotal: 0,
          qualityTotal: 0,
          grandTotal: 0,
        });
      }
      return map.get(r.key);
    };
    const recalc = (e) => {
      e.grandTotal =
        Math.round((e.deliveryTotal + e.salesTotal + e.loadingTotal + e.qualityTotal) * 100) / 100;
    };
    (report?.deliverySummaryRows || []).forEach((r) => {
      const entry = ensure(r);
      entry.deliveryTotal = Math.round((entry.deliveryTotal + Number(r.totalCommission || 0)) * 100) / 100;
      recalc(entry);
    });
    (report?.salesSummaryRows || []).forEach((r) => {
      const entry = ensure(r);
      entry.salesTotal = Math.round((entry.salesTotal + Number(r.totalCommission || 0)) * 100) / 100;
      recalc(entry);
    });
    (loadingReport?.workerRows || []).forEach((r) => {
      const entry = ensure(r);
      entry.loadingTotal = Math.round((entry.loadingTotal + Number(r.totalCommission || 0)) * 100) / 100;
      recalc(entry);
    });
    (qualityReport?.workerRows || []).forEach((r) => {
      const entry = ensure(r);
      entry.qualityTotal = Math.round((entry.qualityTotal + Number(r.totalCommission || 0)) * 100) / 100;
      recalc(entry);
    });
    return Array.from(map.values()).sort((a, b) => b.grandTotal - a.grandTotal);
  }, [mode, report, loadingReport, qualityReport]);

  const groupedScorecard = useMemo(() => {
    if (mode !== 'sales_emp' || !scorecard) return [];
    return groupRepRules(scorecard.lines || [], scorecardGroupBy, categories);
  }, [mode, scorecard, scorecardGroupBy, categories]);

  if (!isOpen || (!report && !loadingReport && !qualityReport)) return null;

  const loadingGrandTotal = Number(loadingReport?.totals?.totalCommission || 0);
  const qualityGrandTotal = Number(qualityReport?.totals?.totalCommission || 0);
  const deliveryGrandTotal = Number(report?.totals?.deliveryTotal || 0);
  const salesGrandTotal = Number(report?.totals?.salesTotal || 0);
  const combinedGrandTotal =
    Math.round((deliveryGrandTotal + salesGrandTotal + loadingGrandTotal + qualityGrandTotal) * 100) / 100;

  const modalTitle =
    mode === 'delivery_emp'
      ? (isAr ? 'كشف حساب عمولة التوصيل' : 'Delivery Commission Printout')
      : mode === 'sales_emp'
      ? (isAr ? 'كشف حساب عمولة المبيعات والتارجت' : 'Sales Commission Printout')
      : mode === 'loading_emp'
      ? (isAr ? 'كشف حساب عمولة التحميل والتعتيق' : 'Loading Commission Printout')
      : mode === 'quality_emp'
      ? (isAr ? 'كشف حساب عمولة جودة الإنتاج' : 'Quality Commission Printout')
      : (isAr ? 'الملخص الشهري المجمع للعمولات' : 'Combined Monthly Summary Printout');

  const handlePrint = () => {
    const headerHtml = (title, subtitle) => `
      <div class="doc-header">
        <div class="brand">
          ${logoSrc ? `<img src="${escPrintHtml(logoSrc)}" alt="" />` : ''}
          <div>
            <h1 class="doc-title">${escPrintHtml(title)}</h1>
            <p class="doc-sub">${escPrintHtml(companyNameAr)} · ${escPrintHtml(subtitle)}</p>
          </div>
        </div>
        <div style="text-align:left;font-size:9.5px;color:#475569;">
          <div><strong>الشهر:</strong> <span class="mono">${escPrintHtml(monthKey)}</span></div>
          <div><strong>تاريخ الطباعة:</strong> <span class="mono">${escPrintHtml(new Date().toISOString().slice(0, 10))}</span></div>
        </div>
      </div>
    `;

    const sigHtml = `
      <div class="sig-grid">
        <div class="sig-box">الموظف / المستلم</div>
        <div class="sig-box">الموارد البشرية</div>
        <div class="sig-box">الحسابات / الاعتماد</div>
      </div>
      <div class="footer-note">صادرة من نظام الطاووس ERP — حساب المصروف: 3020102</div>
    `;

    let bodyHtml = '';

    if (mode === 'delivery_emp' && employeeRow) {
      const kpisHtml = `
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">سائق جملة</div><div class="kpi-val">${fmtMoney(employeeRow.driverWholesale)}</div></div>
          <div class="kpi-box"><div class="kpi-label">سائق تجزئة + خاصة</div><div class="kpi-val">${fmtMoney((employeeRow.driverRetailQty || 0) + (employeeRow.driverSpecialProducts || 0))}</div></div>
          <div class="kpi-box"><div class="kpi-label">مندوب توصيل جملة</div><div class="kpi-val">${fmtMoney(employeeRow.repWholesale)}</div></div>
          <div class="kpi-box total"><div class="kpi-label">صافي عمولة التوصيل</div><div class="kpi-val">${fmtMoney(employeeRow.totalCommission)} EGP</div></div>
        </div>
      `;

      let dailyRowsHtml = '';
      if (dailyMode === 'compact') {
        dailyRowsHtml = deliveryDaily
          .map(
            (d) => `
            <tr>
              <td class="mono">${escPrintHtml(d.date)}</td>
              <td class="ctr mono">${d.orderCount}</td>
              <td class="num">${fmtNum(d.dayQty)}</td>
              <td class="num">${fmtMoney(d.dayValue)}</td>
              <td class="num"><strong>${fmtMoney(d.dayCommission)}</strong></td>
            </tr>`
          )
          .join('');
      } else {
        dailyRowsHtml = deliveryDaily
          .map((d) => {
            const ordHtml = d.orders
              .map(
                (o) => `
                <tr>
                  <td class="mono">${escPrintHtml(d.date)}</td>
                  <td class="mono">${escPrintHtml(o.serial)}</td>
                  <td>${escPrintHtml(o.clientName || '—')}</td>
                  <td class="ctr">${o.isRetailRoute ? `تجزئة (${escPrintHtml(o.zoneClass)})` : 'جملة'}</td>
                  <td class="ctr">${o.role === 'driver_and_rep' ? 'سائق + مندوب' : o.role === 'driver' ? 'سائق' : 'مندوب'}</td>
                  <td class="num">${fmtNum(o.totalQty)}</td>
                  <td class="num">${fmtMoney(o.orderValue)}</td>
                  <td class="num"><strong>${fmtMoney(o.empCommission)}</strong></td>
                </tr>`
              )
              .join('');
            return `${ordHtml}
              <tr class="day-sub">
                <td colspan="5">إجمالي يوم ${escPrintHtml(d.date)} (${d.orderCount} طلب)</td>
                <td class="num">${fmtNum(d.dayQty)}</td>
                <td class="num">${fmtMoney(d.dayValue)}</td>
                <td class="num">${fmtMoney(d.dayCommission)}</td>
              </tr>`;
          })
          .join('');
      }

      bodyHtml = `
        ${headerHtml(`كشف عمولات التوصيل — ${employeeRow.nameAr}`, `كود: ${employeeRow.employeeCode || '—'}`)}
        ${kpisHtml}
        <h2 class="sec-title">التفصيل اليومي للإنجازات والعمولات (${dailyMode === 'compact' ? 'ملخص يومي' : 'تفصيلي بالطلبات'})</h2>
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              ${dailyMode === 'compact'
                ? '<th class="ctr">عدد الطلبات</th>'
                : '<th># الطلب</th><th>العميل</th><th class="ctr">القناة</th><th class="ctr">الدور</th>'}
              <th class="num">الكمية</th>
              <th class="num">القيمة</th>
              <th class="num">العمولة</th>
            </tr>
          </thead>
          <tbody>${dailyRowsHtml || '<tr><td colspan="8" class="ctr">لا توجد طلبات مسجلة</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td colspan="${dailyMode === 'compact' ? 4 : 7}">الإجمالي المستحق</td>
              <td class="num">${fmtMoney(employeeRow.totalCommission)}</td>
            </tr>
          </tfoot>
        </table>
        ${sigHtml}
      `;
    } else if (mode === 'sales_emp' && scorecard) {
      const kpisHtml = `
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">أيام العمل (A / B)</div><div class="kpi-val">${scorecard.actualDaysA} / ${scorecard.actualDaysB} <span style="font-size:9px;font-weight:600;">من ${scorecard.expectedDays}</span></div></div>
          <div class="kpi-box"><div class="kpi-label">إجمالي العمولة</div><div class="kpi-val pos">${fmtMoney(scorecard.grossTotal)}</div></div>
          <div class="kpi-box"><div class="kpi-label">إجمالي الخصومات</div><div class="kpi-val neg">${scorecard.penaltyTotal > 0 ? `-${fmtMoney(scorecard.penaltyTotal)}` : '0.00'}</div></div>
          <div class="kpi-box total"><div class="kpi-label">صافي عمولة المبيعات</div><div class="kpi-val">${fmtMoney(scorecard.netTotal)} EGP</div></div>
        </div>
      `;

      const scRowsHtml = groupedScorecard
        .map((grp) => {
          const grpTitle =
            scorecardGroupBy === 'zone'
              ? `المنطقة ${grp.zoneClass}`
              : scorecardGroupBy === 'segment'
              ? (grp.segmentId && segmentsById.get(String(grp.segmentId)) ? segmentsById.get(String(grp.segmentId)).nameAr : 'كل الفئات')
              : grp.key === '__all__'
              ? 'كل التصنيفات'
              : (grp.categoryId && categoriesById.get(String(grp.categoryId)) ? categoriesById.get(String(grp.categoryId)).nameAr : grp.categoryId);

          const linesHtml = grp.items
            .map((ln) => {
              const seg = ln.segmentId ? segmentsById.get(String(ln.segmentId)) : null;
              const segName = seg ? (seg.nameAr || seg.nameEn) : 'الكل';
              return `
                <tr>
                  <td>${escPrintHtml(segName)}</td>
                  <td>${escPrintHtml((ln.categoryNames || []).join(' + ') || 'الكل')}</td>
                  <td class="ctr mono">${escPrintHtml(ln.zoneClass)}</td>
                  <td class="num">${ln.proratedTarget > 0 ? `${fmtNum(ln.proratedTarget)} ${ln.metric === 'VALUE' ? 'ج.م' : 'ك'}` : '—'}</td>
                  <td class="num">${ln.metric === 'VALUE' ? fmtMoney(ln.achievedValue) : fmtNum(ln.achievedQty)}</td>
                  <td class="ctr mono">${ln.achievementPct.toFixed(1)}%</td>
                  <td class="num pos">${fmtMoney(ln.grossCommission)}</td>
                  <td class="num neg">${ln.penalty > 0 ? `-${fmtMoney(ln.penalty)}` : '0.00'}</td>
                  <td class="num"><strong>${fmtMoney(ln.netCommission)}</strong></td>
                </tr>`;
            })
            .join('');
          return `<tr class="grp-hdr"><td colspan="9">${escPrintHtml(grpTitle)}</td></tr>${linesHtml}`;
        })
        .join('');

      const daily = scorecard.dailyBreakdown || [];
      const dailyTotalQty = Math.round(daily.reduce((s, d) => s + Number(d.dayQty || 0), 0) * 100) / 100;
      const dailyTotalVal = Math.round(daily.reduce((s, d) => s + Number(d.dayValue || 0), 0) * 100) / 100;
      const dailyTotalComm = Math.round(daily.reduce((s, d) => s + Number(d.dayGrossCommission || 0), 0) * 100) / 100;
      let dailyRowsHtml = '';
      if (dailyMode === 'compact') {
        dailyRowsHtml = daily
          .map(
            (d) => `
            <tr>
              <td class="mono">${escPrintHtml(d.date)}</td>
              <td class="ctr mono">${escPrintHtml((d.zones || []).join(', '))}</td>
              <td class="ctr mono">${d.orderCount}</td>
              <td class="num">${fmtNum(d.dayQty)}</td>
              <td class="num">${fmtMoney(d.dayValue)}</td>
              <td class="num pos"><strong>${fmtMoney(d.dayGrossCommission)}</strong></td>
            </tr>`
          )
          .join('');
      } else {
        dailyRowsHtml = daily
          .map((d) => {
            const ords = d.orders
              .map((o) => {
                const cats = Array.isArray(o.categoryBreakdown) && o.categoryBreakdown.length > 0
                  ? o.categoryBreakdown
                  : [{ categoryName: (o.categoryNames || []).join('، ') || '—', qty: o.totalQty, value: o.totalValue, commission: o.grossCommission || 0, formulaAr: '—' }];
                const catsHtml = cats
                  .map(
                    (c) => `
                    <div style="padding:2px 0;${cats.length > 1 ? 'border-bottom:1px dashed #e2e8f0;' : ''}">
                      <div style="font-weight:700;">${escPrintHtml(c.categoryName)}</div>
                      <div style="font-size:8.3px;color:#64748b;white-space:nowrap;" class="mono">${fmtNum(c.qty)} × (${fmtMoney(c.value)})</div>
                    </div>`
                  )
                  .join('');
                const commHtml = cats
                  .map(
                    (c) => `
                    <div style="padding:2px 0;${cats.length > 1 ? 'border-bottom:1px dashed #e2e8f0;' : ''}">
                      <div class="${c.commission > 0 ? 'pos' : ''}" style="font-weight:800;">${fmtMoney(c.commission)}</div>
                      <div style="font-size:8.3px;color:#64748b;white-space:nowrap;">${escPrintHtml(c.formulaAr || '—')}</div>
                    </div>`
                  )
                  .join('');
                const ordTotalLine =
                  cats.length > 1
                    ? `<div style="font-size:8.5px;font-weight:900;color:#0f172a;padding-top:2px;">إجمالي: ${fmtMoney(o.grossCommission)}</div>`
                    : '';
                return `
                  <tr>
                    <td class="mono">${escPrintHtml(d.date)}</td>
                    <td class="mono">${escPrintHtml(o.serial)}</td>
                    <td>${escPrintHtml(o.clientName || '—')}</td>
                    <td class="ctr mono">${escPrintHtml(o.zoneClass)}</td>
                    <td>${catsHtml}</td>
                    <td class="num">${fmtNum(o.totalQty)}</td>
                    <td class="num">${fmtMoney(o.totalValue)}</td>
                    <td class="num">${commHtml}${ordTotalLine}</td>
                  </tr>`;
              })
              .join('');
            return `${ords}
              <tr class="day-sub">
                <td colspan="5">إجمالي يوم ${escPrintHtml(d.date)} (${d.orderCount} طلب)</td>
                <td class="num">${fmtNum(d.dayQty)}</td>
                <td class="num">${fmtMoney(d.dayValue)}</td>
                <td class="num pos">${fmtMoney(d.dayGrossCommission)}</td>
              </tr>`;
          })
          .join('');
      }

      bodyHtml = `
        ${headerHtml(`كشف عمولات وتارجت المبيعات — ${scorecard.repName}`, scorecard.appliedEffectiveFrom ? `سياسة سارية من ${scorecard.appliedEffectiveFrom}` : '')}
        ${kpisHtml}
        <h2 class="sec-title">ملخص التارجت والعمولات والخصومات</h2>
        <table>
          <thead>
            <tr>
              <th>فئة العميل</th>
              <th>التصنيفات</th>
              <th class="ctr">منطقة</th>
              <th class="num">المطلوب</th>
              <th class="num">المحقق</th>
              <th class="ctr">النسبة</th>
              <th class="num">العمولة</th>
              <th class="num">الخصم</th>
              <th class="num">الصافي</th>
            </tr>
          </thead>
          <tbody>${scRowsHtml}</tbody>
          <tfoot>
            <tr>
              <td colspan="6">الإجمالي النهائي للمندوب</td>
              <td class="num pos">${fmtMoney(scorecard.grossTotal)}</td>
              <td class="num neg">${scorecard.penaltyTotal > 0 ? `-${fmtMoney(scorecard.penaltyTotal)}` : '0.00'}</td>
              <td class="num">${fmtMoney(scorecard.netTotal)}</td>
            </tr>
          </tfoot>
        </table>
        <h2 class="sec-title">التفصيل اليومي للإنجازات (${dailyMode === 'compact' ? 'ملخص يومي' : 'تفصيلي بالطلبات'})</h2>
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              ${dailyMode === 'compact'
                ? '<th class="ctr">المناطق</th><th class="ctr">عدد الطلبات</th>'
                : '<th># الطلب</th><th>العميل</th><th class="ctr">منطقة</th><th>تصنيفات المنتجات</th>'}
              <th class="num">الكمية</th>
              <th class="num">القيمة</th>
              <th class="num">العمولة (قبل الخصم)</th>
            </tr>
          </thead>
          <tbody>${dailyRowsHtml || `<tr><td colspan="${dailyMode === 'compact' ? 6 : 8}" class="ctr">لا توجد طلبات</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td colspan="${dailyMode === 'compact' ? 3 : 5}">الإجمالي الكلي (العمولة قبل خصم التارجت)</td>
              <td class="num">${fmtNum(dailyTotalQty)}</td>
              <td class="num">${fmtMoney(dailyTotalVal)}</td>
              <td class="num pos">${fmtMoney(dailyTotalComm)}</td>
            </tr>
          </tfoot>
        </table>
        <div style="font-size:8.5px;color:#64748b;margin-top:-4px;margin-bottom:6px;">
          * إجمالي عمولات الطلبات أعلاه (${fmtMoney(dailyTotalComm)}) يطابق إجمالي العمولة قبل خصومات عدم تحقيق التارجت (${scorecard.penaltyTotal > 0 ? `-${fmtMoney(scorecard.penaltyTotal)}` : '0.00'}) المطبّقة على مستوى البند الشهري.
        </div>
        ${sigHtml}
      `;
    } else if (mode === 'loading_emp' && employeeRow) {
      const multLabel =
        employeeRow.appliedMultiplier !== null && employeeRow.appliedMultiplier !== undefined
          ? `×${employeeRow.appliedMultiplier}`
          : (employeeRow.multipliers || []).map((m) => `×${m}`).join(' / ');
      const kpisHtml = `
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">عمولة التحميل (أساسي)</div><div class="kpi-val">${fmtMoney(employeeRow.loadingTotalRaw)}</div></div>
          <div class="kpi-box"><div class="kpi-label">عمولة التنزيل (أساسي)</div><div class="kpi-val">${fmtMoney(employeeRow.offloadingTotalRaw)}</div></div>
          <div class="kpi-box"><div class="kpi-label">التصنيف / المعامل</div><div class="kpi-val">${employeeRow.isDedicated ? 'أساسي' : 'مساعد'} (${escPrintHtml(multLabel || '×1')})</div></div>
          <div class="kpi-box total"><div class="kpi-label">الصافي المستحق${employeeRow.roundingMode === 'ceil_int' ? ' (تقريب لأعلى)' : ''}</div><div class="kpi-val">${fmtMoney(employeeRow.totalCommission)} EGP</div></div>
        </div>
      `;
      const dailyList = employeeRow.dailyBreakdown || [];
      let rowsHtml = '';
      if (dailyMode === 'compact') {
        rowsHtml = dailyList
          .map(
            (d) => `
            <tr>
              <td class="mono">${escPrintHtml(d.date)}</td>
              <td class="ctr mono">${d.tripCount}</td>
              <td class="num">${fmtNum(d.dayWeightKg)}</td>
              <td class="num">${fmtMoney(d.dayLoadingRaw)}</td>
              <td class="num">${fmtMoney(d.dayOffloadingRaw)}</td>
              <td class="num"><strong>${fmtMoney(d.dayMultipliedTotal)}</strong></td>
            </tr>`
          )
          .join('');
      } else {
        rowsHtml = dailyList
          .map((d) => {
            const trHtml = (d.trips || [])
              .map(
                (t) => `
                <tr>
                  <td class="mono">${escPrintHtml(d.date)}</td>
                  <td class="mono">${escPrintHtml(t.loadingOrderNumber)}</td>
                  <td>${escPrintHtml(t.vehicleName || '—')}${t.driverName ? ` — ${escPrintHtml(t.driverName)}` : ''}</td>
                  <td class="ctr">${t.role === 'loading' ? 'تحميل' : 'تنزيل / مرافقة'}</td>
                  <td class="num">${fmtNum(t.tripWeightKg)}</td>
                  <td class="ctr mono">${fmtNum(t.effortPct)}%</td>
                  <td class="ctr mono">×${t.multiplier}</td>
                  <td class="num"><strong>${fmtMoney(t.finalShare)}</strong></td>
                </tr>`
              )
              .join('');
            return `${trHtml}
              <tr class="day-sub">
                <td colspan="4">إجمالي يوم ${escPrintHtml(d.date)} (${d.tripCount} رحلة)</td>
                <td class="num">${fmtNum(d.dayWeightKg)}</td>
                <td colspan="2"></td>
                <td class="num">${fmtMoney(d.dayMultipliedTotal)}</td>
              </tr>`;
          })
          .join('');
      }
      bodyHtml = `
        ${headerHtml(`كشف عمولات التحميل والتعتيق — ${employeeRow.nameAr}`, `كود: ${employeeRow.employeeCode || '—'} · ${employeeRow.description || ''}`)}
        ${kpisHtml}
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              ${dailyMode === 'compact'
                ? '<th class="ctr">عدد الرحلات</th><th class="num">حصة الوزن (كجم)</th><th class="num">تحميل (أساسي)</th><th class="num">تنزيل (أساسي)</th><th class="num">الإجمالي بعد المعامل</th>'
                : '<th># إذن الصرف</th><th>السيارة / السائق</th><th class="ctr">الدور</th><th class="num">حمولة الرحلة (كجم)</th><th class="ctr">النسبة</th><th class="ctr">المعامل</th><th class="num">المستحق</th>'}
            </tr>
          </thead>
          <tbody>${rowsHtml || `<tr><td colspan="${dailyMode === 'compact' ? 6 : 8}" class="ctr">لا توجد رحلات منصرفة مسجلة</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td colspan="${dailyMode === 'compact' ? 5 : 7}">الإجمالي النهائي المستحق للصرف (${employeeRow.roundingMode === 'ceil_int' ? 'بعد التقريب لأعلى' : 'دقيق'})</td>
              <td class="num">${fmtMoney(employeeRow.totalCommission)}</td>
            </tr>
          </tfoot>
        </table>
        ${sigHtml}
      `;
    } else if (mode === 'quality_emp' && employeeRow) {
      const kpisHtml = `
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">أيام مسئول جودة / إنتاج</div><div class="kpi-val">${employeeRow.qcDaysCount} / ${employeeRow.prodDaysCount}</div></div>
          <div class="kpi-box"><div class="kpi-label">حصة مسئول جودة</div><div class="kpi-val">${fmtMoney(employeeRow.qcShareTotalRaw)}</div></div>
          <div class="kpi-box"><div class="kpi-label">حصة عمالة الإنتاج</div><div class="kpi-val">${fmtMoney(employeeRow.prodShareTotalRaw)}</div></div>
          <div class="kpi-box total"><div class="kpi-label">الصافي المستحق${employeeRow.roundingMode === 'ceil_int' ? ' (تقريب لأعلى)' : ''}</div><div class="kpi-val">${fmtMoney(employeeRow.totalCommission)} EGP</div></div>
        </div>
      `;
      const dayRowsHtml = (employeeRow.days || [])
        .map(
          (d) => `
          <tr>
            <td class="mono">${escPrintHtml(d.date)}</td>
            <td class="ctr">${d.role === 'qc_inspector' ? 'مسئول جودة' : 'إنتاج'}</td>
            <td class="num">${fmtNum(d.dailyUnits)}</td>
            <td class="num">${d.role === 'qc_inspector' ? fmtNum(d.attributedQty) : '—'}</td>
            <td class="ctr mono">${fmtNum(d.contributionPct)}%</td>
            <td class="num"><strong>${fmtMoney(d.egpShare)}</strong></td>
          </tr>`
        )
        .join('');
      bodyHtml = `
        ${headerHtml(`كشف عمولات جودة الإنتاج — ${employeeRow.nameAr}`, `كود: ${employeeRow.employeeCode || '—'} · ${employeeRow.description || ''}`)}
        ${kpisHtml}
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              <th class="ctr">الدور</th>
              <th class="num">إجمالي عبوات اليوم</th>
              <th class="num">كمية المساهمة (كرتونة)</th>
              <th class="ctr">نسبة المشاركة</th>
              <th class="num">المستحق (ج.م)</th>
            </tr>
          </thead>
          <tbody>${dayRowsHtml || '<tr><td colspan="6" class="ctr">لا توجد أيام مسجلة</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td colspan="5">الإجمالي النهائي المستحق للصرف (${employeeRow.roundingMode === 'ceil_int' ? 'بعد التقريب لأعلى' : 'دقيق'})</td>
              <td class="num">${fmtMoney(employeeRow.totalCommission)}</td>
            </tr>
          </tfoot>
        </table>
        ${sigHtml}
      `;
    } else {
      const kpisHtml = `
        <div class="kpi-grid" style="grid-template-columns:repeat(5,1fr);">
          <div class="kpi-box"><div class="kpi-label">إجمالي التوصيل</div><div class="kpi-val">${fmtMoney(deliveryGrandTotal)}</div></div>
          <div class="kpi-box"><div class="kpi-label">إجمالي المبيعات</div><div class="kpi-val">${fmtMoney(salesGrandTotal)}</div></div>
          <div class="kpi-box"><div class="kpi-label">إجمالي التحميل</div><div class="kpi-val">${fmtMoney(loadingGrandTotal)}</div></div>
          <div class="kpi-box"><div class="kpi-label">إجمالي الجودة</div><div class="kpi-val">${fmtMoney(qualityGrandTotal)}</div></div>
          <div class="kpi-box total"><div class="kpi-label">الإجمالي العام (${combinedRows.length})</div><div class="kpi-val">${fmtMoney(combinedGrandTotal)} EGP</div></div>
        </div>
      `;
      const rowsHtml = combinedRows
        .map(
          (r, i) => `
          <tr>
            <td class="ctr mono">${i + 1}</td>
            <td class="mono">${escPrintHtml(r.employeeCode || '—')}</td>
            <td><strong>${escPrintHtml(r.nameAr)}</strong></td>
            <td class="num">${fmtMoney(r.deliveryTotal)}</td>
            <td class="num">${fmtMoney(r.salesTotal)}</td>
            <td class="num">${fmtMoney(r.loadingTotal)}</td>
            <td class="num">${fmtMoney(r.qualityTotal)}</td>
            <td class="num"><strong>${fmtMoney(r.grandTotal)}</strong></td>
          </tr>`
        )
        .join('');
      bodyHtml = `
        ${headerHtml('الملخص الشهري المجمع للعمولات', 'توصيل وسائقين + مبيعات وتارجت + تحميل وتعتيق + جودة إنتاج (حساب 3020102)')}
        ${kpisHtml}
        <table>
          <thead>
            <tr>
              <th class="ctr" style="width:36px;">#</th>
              <th>الكود</th>
              <th>اسم الموظف</th>
              <th class="num">عمولات التوصيل</th>
              <th class="num">عمولات المبيعات</th>
              <th class="num">عمولات التحميل</th>
              <th class="num">عمولات الجودة</th>
              <th class="num">الإجمالي المستحق</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="8" class="ctr">لا توجد بيانات</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td colspan="3">الإجمالي العام</td>
              <td class="num">${fmtMoney(deliveryGrandTotal)}</td>
              <td class="num">${fmtMoney(salesGrandTotal)}</td>
              <td class="num">${fmtMoney(loadingGrandTotal)}</td>
              <td class="num">${fmtMoney(qualityGrandTotal)}</td>
              <td class="num">${fmtMoney(combinedGrandTotal)}</td>
            </tr>
          </tfoot>
        </table>
        ${sigHtml}
      `;
    }

    openPrintIframe(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>${escPrintHtml(modalTitle)}</title><style>${BASE_PRINT_CSS}</style></head><body>${bodyHtml}</body></html>`);
  };

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      maxWidthClass="sm:max-w-5xl"
      isAr={isAr}
    >
      <div className="space-y-4" dir="rtl">
        {/* Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex flex-wrap items-center gap-2">
            {(mode === 'delivery_emp' || mode === 'sales_emp' || mode === 'loading_emp') && (
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setDailyMode('detailed')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer ${
                    dailyMode === 'detailed' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>{mode === 'loading_emp' ? 'تفصيلي بالرحلات' : 'تفصيلي بالطلبات'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDailyMode('compact')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer ${
                    dailyMode === 'compact' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span>ملخص يومي</span>
                </button>
              </div>
            )}

            {mode === 'sales_emp' && (
              <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                <span className="inline-flex items-center gap-1 px-2 text-slate-500">
                  <Layers className="w-3.5 h-3.5" />
                </span>
                {[
                  { id: 'zone', label: 'المنطقة' },
                  { id: 'segment', label: 'الفئة' },
                  { id: 'category', label: 'التصنيف' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScorecardGroupBy(opt.id)}
                    className={`px-2 py-1 rounded-lg cursor-pointer ${
                      scorecardGroupBy === opt.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة (A4)</span>
          </button>
        </div>

        {/* Live Preview */}
        <div className="border border-slate-300 rounded-2xl bg-white p-5 space-y-4 max-h-[68vh] overflow-y-auto text-xs text-slate-900">
          {mode === 'delivery_emp' && employeeRow && (
            <>
              <div className="flex flex-wrap justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-black">كشف عمولات التوصيل — {employeeRow.nameAr}</h2>
                  <div className="text-[11px] text-slate-500">{companyNameAr} · كود: {employeeRow.employeeCode || '—'}</div>
                </div>
                <div className="text-[11px] font-mono font-bold">{monthKey}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">سائق جملة</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.driverWholesale)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">سائق تجزئة + خاصة</div>
                  <div className="font-mono font-black text-sm">{fmtMoney((employeeRow.driverRetailQty || 0) + (employeeRow.driverSpecialProducts || 0))}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">مندوب توصيل جملة</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.repWholesale)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] font-bold text-slate-300">صافي عمولة التوصيل</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.totalCommission)}</div>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-start">التاريخ</th>
                      {dailyMode === 'compact' ? (
                        <th className="py-1.5 px-2 text-center">الطلبات</th>
                      ) : (
                        <>
                          <th className="py-1.5 px-2 text-start"># الطلب</th>
                          <th className="py-1.5 px-2 text-start">العميل</th>
                          <th className="py-1.5 px-2 text-center">القناة</th>
                        </>
                      )}
                      <th className="py-1.5 px-2 text-end">الكمية</th>
                      <th className="py-1.5 px-2 text-end">القيمة</th>
                      <th className="py-1.5 px-2 text-end">العمولة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deliveryDaily.map((d) =>
                      dailyMode === 'compact' ? (
                        <tr key={d.date}>
                          <td className="py-1.5 px-2 font-mono">{d.date}</td>
                          <td className="py-1.5 px-2 text-center font-mono">{d.orderCount}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtNum(d.dayQty)}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(d.dayValue)}</td>
                          <td className="py-1.5 px-2 text-end font-mono font-bold">{fmtMoney(d.dayCommission)}</td>
                        </tr>
                      ) : (
                        <React.Fragment key={d.date}>
                          {d.orders.map((o) => (
                            <tr key={`${d.date}_${o.orderId}`}>
                              <td className="py-1 px-2 font-mono text-slate-600">{d.date}</td>
                              <td className="py-1 px-2 font-mono">{o.serial}</td>
                              <td className="py-1 px-2">{o.clientName || '—'}</td>
                              <td className="py-1 px-2 text-center">{o.isRetailRoute ? `تجزئة (${o.zoneClass})` : 'جملة'}</td>
                              <td className="py-1 px-2 text-end font-mono">{fmtNum(o.totalQty)}</td>
                              <td className="py-1 px-2 text-end font-mono">{fmtMoney(o.orderValue)}</td>
                              <td className="py-1 px-2 text-end font-mono font-bold">{fmtMoney(o.empCommission)}</td>
                            </tr>
                          ))}
                          <tr className="bg-slate-50 font-bold">
                            <td colSpan={4} className="py-1 px-2">إجمالي يوم {d.date} ({d.orderCount})</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtNum(d.dayQty)}</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtMoney(d.dayValue)}</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtMoney(d.dayCommission)}</td>
                          </tr>
                        </React.Fragment>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {mode === 'sales_emp' && scorecard && (
            <>
              <div className="flex flex-wrap justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-black">كشف عمولات وتارجت المبيعات — {scorecard.repName}</h2>
                  <div className="text-[11px] text-slate-500">
                    {companyNameAr}
                    {scorecard.appliedEffectiveFrom ? ` · سياسة سارية من ${scorecard.appliedEffectiveFrom}` : ''}
                  </div>
                </div>
                <div className="text-[11px] font-mono font-bold">{monthKey}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">أيام العمل (A / B)</div>
                  <div className="font-mono font-black text-sm">{scorecard.actualDaysA} / {scorecard.actualDaysB} ({scorecard.expectedDays})</div>
                </div>
                <div className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50">
                  <div className="text-[10px] font-bold text-emerald-700">إجمالي العمولة</div>
                  <div className="font-mono font-black text-sm text-emerald-900">{fmtMoney(scorecard.grossTotal)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-rose-200 bg-rose-50/50">
                  <div className="text-[10px] font-bold text-rose-700">إجمالي الخصومات</div>
                  <div className="font-mono font-black text-sm text-rose-900">{scorecard.penaltyTotal > 0 ? `-${fmtMoney(scorecard.penaltyTotal)}` : '0.00'}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] font-bold text-slate-300">صافي عمولة المبيعات</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(scorecard.netTotal)}</div>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-start">فئة العميل</th>
                      <th className="py-1.5 px-2 text-start">التصنيفات</th>
                      <th className="py-1.5 px-2 text-center">منطقة</th>
                      <th className="py-1.5 px-2 text-end">المطلوب</th>
                      <th className="py-1.5 px-2 text-end">المحقق</th>
                      <th className="py-1.5 px-2 text-end">العمولة</th>
                      <th className="py-1.5 px-2 text-end">الخصم</th>
                      <th className="py-1.5 px-2 text-end">الصافي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {groupedScorecard.map((grp) => (
                      <React.Fragment key={grp.key}>
                        <tr className="bg-slate-100 font-black">
                          <td colSpan={8} className="py-1 px-2">
                            {scorecardGroupBy === 'zone'
                              ? `منطقة ${grp.zoneClass}`
                              : scorecardGroupBy === 'segment'
                              ? (grp.segmentId && segmentsById.get(String(grp.segmentId)) ? segmentsById.get(String(grp.segmentId)).nameAr : 'كل الفئات')
                              : grp.key === '__all__'
                              ? 'كل التصنيفات'
                              : (grp.categoryId && categoriesById.get(String(grp.categoryId)) ? categoriesById.get(String(grp.categoryId)).nameAr : grp.categoryId)}
                          </td>
                        </tr>
                        {grp.items.map((ln) => (
                          <tr key={`${grp.key}__${ln.id}`}>
                            <td className="py-1 px-2">{ln.segmentId && segmentsById.get(String(ln.segmentId)) ? segmentsById.get(String(ln.segmentId)).nameAr : 'الكل'}</td>
                            <td className="py-1 px-2">{(ln.categoryNames || []).join(' + ') || 'الكل'}</td>
                            <td className="py-1 px-2 text-center font-mono">{ln.zoneClass}</td>
                            <td className="py-1 px-2 text-end font-mono">{ln.proratedTarget > 0 ? fmtNum(ln.proratedTarget) : '—'}</td>
                            <td className="py-1 px-2 text-end font-mono">{ln.metric === 'VALUE' ? fmtMoney(ln.achievedValue) : fmtNum(ln.achievedQty)}</td>
                            <td className="py-1 px-2 text-end font-mono text-emerald-800">{fmtMoney(ln.grossCommission)}</td>
                            <td className="py-1 px-2 text-end font-mono text-rose-700">{ln.penalty > 0 ? `-${fmtMoney(ln.penalty)}` : '0.00'}</td>
                            <td className="py-1 px-2 text-end font-mono font-bold">{fmtMoney(ln.netCommission)}</td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="font-black text-xs">التفصيل اليومي للإنجازات ({dailyMode === 'compact' ? 'ملخص يومي' : 'تفصيلي بالطلبات'})</div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-start">التاريخ</th>
                      {dailyMode === 'compact' ? (
                        <>
                          <th className="py-1.5 px-2 text-center">المناطق</th>
                          <th className="py-1.5 px-2 text-center">الطلبات</th>
                        </>
                      ) : (
                        <>
                          <th className="py-1.5 px-2 text-start"># الطلب</th>
                          <th className="py-1.5 px-2 text-start">العميل</th>
                          <th className="py-1.5 px-2 text-center">منطقة</th>
                          <th className="py-1.5 px-2 text-start">تصنيفات المنتجات</th>
                        </>
                      )}
                      <th className="py-1.5 px-2 text-end">الكمية</th>
                      <th className="py-1.5 px-2 text-end">القيمة</th>
                      <th className="py-1.5 px-2 text-end">العمولة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(scorecard.dailyBreakdown || []).map((d) =>
                      dailyMode === 'compact' ? (
                        <tr key={d.date}>
                          <td className="py-1.5 px-2 font-mono">{d.date}</td>
                          <td className="py-1.5 px-2 text-center font-mono">{(d.zones || []).join(', ')}</td>
                          <td className="py-1.5 px-2 text-center font-mono">{d.orderCount}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtNum(d.dayQty)}</td>
                          <td className="py-1.5 px-2 text-end font-mono font-bold">{fmtMoney(d.dayValue)}</td>
                          <td className="py-1.5 px-2 text-end font-mono font-bold text-emerald-800">{fmtMoney(d.dayGrossCommission)}</td>
                        </tr>
                      ) : (
                        <React.Fragment key={d.date}>
                          {d.orders.map((o) => {
                            const cats = Array.isArray(o.categoryBreakdown) && o.categoryBreakdown.length > 0
                              ? o.categoryBreakdown
                              : [{ categoryName: (o.categoryNames || []).join('، ') || '—', qty: o.totalQty, value: o.totalValue, commission: o.grossCommission || 0, formulaAr: '—' }];
                            return (
                              <tr key={`${d.date}_${o.orderId}`} className="align-top">
                                <td className="py-1.5 px-2 font-mono text-slate-600">{d.date}</td>
                                <td className="py-1.5 px-2 font-mono">{o.serial}</td>
                                <td className="py-1.5 px-2">{o.clientName || '—'}</td>
                                <td className="py-1.5 px-2 text-center font-mono">{o.zoneClass}</td>
                                <td className="py-1.5 px-2">
                                  <div className="divide-y divide-dashed divide-slate-200">
                                    {cats.map((c, idx) => (
                                      <div key={`${c.categoryId || idx}`} className="py-0.5 first:pt-0 last:pb-0">
                                        <div className="font-bold text-slate-800 leading-tight">{c.categoryName}</div>
                                        <div className="text-[9.5px] font-mono text-slate-400 leading-tight whitespace-nowrap">
                                          {fmtNum(c.qty)} × ({fmtMoney(c.value)})
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                                <td className="py-1.5 px-2 text-end font-mono">{fmtNum(o.totalQty)}</td>
                                <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(o.totalValue)}</td>
                                <td className="py-1.5 px-2 text-end font-mono">
                                  <div className="divide-y divide-dashed divide-slate-200">
                                    {cats.map((c, idx) => (
                                      <div key={`${c.categoryId || idx}`} className="py-0.5 first:pt-0 last:pb-0">
                                        <div className={`font-bold leading-tight ${c.commission > 0 ? 'text-emerald-800' : 'text-slate-400'}`}>
                                          {fmtMoney(c.commission)}
                                        </div>
                                        <div className="text-[9.5px] text-slate-400 font-sans whitespace-nowrap leading-tight">
                                          {c.formulaAr || '—'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                  {cats.length > 1 && (
                                    <div className="text-[9.5px] font-black text-slate-900 border-t border-slate-200 mt-0.5 pt-0.5">
                                      {fmtMoney(o.grossCommission)}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-slate-50 font-bold">
                            <td colSpan={5} className="py-1 px-2">إجمالي يوم {d.date} ({d.orderCount})</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtNum(d.dayQty)}</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtMoney(d.dayValue)}</td>
                            <td className="py-1 px-2 text-end font-mono text-emerald-800">{fmtMoney(d.dayGrossCommission)}</td>
                          </tr>
                        </React.Fragment>
                      )
                    )}
                  </tbody>
                  <tfoot className="bg-slate-100 font-black border-t-2 border-slate-900">
                    <tr>
                      <td colSpan={dailyMode === 'compact' ? 3 : 5} className="py-1.5 px-2">
                        الإجمالي الكلي (قبل خصم التارجت)
                      </td>
                      <td className="py-1.5 px-2 text-end font-mono">
                        {fmtNum((scorecard.dailyBreakdown || []).reduce((s, d) => s + Number(d.dayQty || 0), 0))}
                      </td>
                      <td className="py-1.5 px-2 text-end font-mono">
                        {fmtMoney((scorecard.dailyBreakdown || []).reduce((s, d) => s + Number(d.dayValue || 0), 0))}
                      </td>
                      <td className="py-1.5 px-2 text-end font-mono text-emerald-900">
                        {fmtMoney((scorecard.dailyBreakdown || []).reduce((s, d) => s + Number(d.dayGrossCommission || 0), 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="text-[10px] text-slate-500 -mt-1">
                * عمولات الطلبات أعلاه هي العمولة الإجمالية قبل خصومات عدم تحقيق التارجت ({scorecard.penaltyTotal > 0 ? `-${fmtMoney(scorecard.penaltyTotal)}` : '0.00'}) المطبّقة على مستوى البند الشهري.
              </div>
            </>
          )}

          {mode === 'loading_emp' && employeeRow && (
            <>
              <div className="flex flex-wrap justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-black">كشف عمولات التحميل والتعتيق — {employeeRow.nameAr}</h2>
                  <div className="text-[11px] text-slate-500">
                    {companyNameAr} · كود: {employeeRow.employeeCode || '—'} · {employeeRow.description}
                  </div>
                </div>
                <div className="text-[11px] font-mono font-bold">{monthKey}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">عمولة التحميل (أساسي)</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.loadingTotalRaw)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">عمولة التنزيل (أساسي)</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.offloadingTotalRaw)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">التصنيف / المعامل</div>
                  <div className="font-mono font-black text-sm">
                    {employeeRow.isDedicated ? 'أساسي' : 'مساعد'} (
                    {employeeRow.appliedMultiplier !== null && employeeRow.appliedMultiplier !== undefined
                      ? `×${employeeRow.appliedMultiplier}`
                      : (employeeRow.multipliers || []).map((m) => `×${m}`).join(' / ') || '×1'}
                    )
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] font-bold text-slate-300">الصافي المستحق</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.totalCommission)}</div>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-start">التاريخ</th>
                      {dailyMode === 'compact' ? (
                        <>
                          <th className="py-1.5 px-2 text-center">الرحلات</th>
                          <th className="py-1.5 px-2 text-end">حصة الوزن (كجم)</th>
                          <th className="py-1.5 px-2 text-end">تحميل</th>
                          <th className="py-1.5 px-2 text-end">تنزيل</th>
                          <th className="py-1.5 px-2 text-end">المستحق</th>
                        </>
                      ) : (
                        <>
                          <th className="py-1.5 px-2 text-start"># إذن الصرف</th>
                          <th className="py-1.5 px-2 text-start">السيارة / السائق</th>
                          <th className="py-1.5 px-2 text-center">الدور</th>
                          <th className="py-1.5 px-2 text-end">الحمولة (كجم)</th>
                          <th className="py-1.5 px-2 text-center">النسبة</th>
                          <th className="py-1.5 px-2 text-center">المعامل</th>
                          <th className="py-1.5 px-2 text-end">المستحق</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(employeeRow.dailyBreakdown || []).map((d) =>
                      dailyMode === 'compact' ? (
                        <tr key={d.date}>
                          <td className="py-1.5 px-2 font-mono">{d.date}</td>
                          <td className="py-1.5 px-2 text-center font-mono">{d.tripCount}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtNum(d.dayWeightKg)}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(d.dayLoadingRaw)}</td>
                          <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(d.dayOffloadingRaw)}</td>
                          <td className="py-1.5 px-2 text-end font-mono font-bold">{fmtMoney(d.dayMultipliedTotal)}</td>
                        </tr>
                      ) : (
                        <React.Fragment key={d.date}>
                          {(d.trips || []).map((t, idx) => (
                            <tr key={`${d.date}_${t.tripId}_${t.role}_${idx}`}>
                              <td className="py-1 px-2 font-mono text-slate-600">{d.date}</td>
                              <td className="py-1 px-2 font-mono">{t.loadingOrderNumber}</td>
                              <td className="py-1 px-2">{t.vehicleName || '—'}{t.driverName ? ` — ${t.driverName}` : ''}</td>
                              <td className="py-1 px-2 text-center">{t.role === 'loading' ? 'تحميل' : 'تنزيل / مرافقة'}</td>
                              <td className="py-1 px-2 text-end font-mono">{fmtNum(t.tripWeightKg)}</td>
                              <td className="py-1 px-2 text-center font-mono">{fmtNum(t.effortPct)}%</td>
                              <td className="py-1 px-2 text-center font-mono">×{t.multiplier}</td>
                              <td className="py-1 px-2 text-end font-mono font-bold">{fmtMoney(t.finalShare)}</td>
                            </tr>
                          ))}
                          <tr className="bg-slate-50 font-bold">
                            <td colSpan={4} className="py-1 px-2">إجمالي يوم {d.date} ({d.tripCount} رحلة)</td>
                            <td className="py-1 px-2 text-end font-mono">{fmtNum(d.dayWeightKg)}</td>
                            <td colSpan={2} />
                            <td className="py-1 px-2 text-end font-mono">{fmtMoney(d.dayMultipliedTotal)}</td>
                          </tr>
                        </React.Fragment>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {mode === 'quality_emp' && employeeRow && (
            <>
              <div className="flex flex-wrap justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-black">كشف عمولات جودة الإنتاج — {employeeRow.nameAr}</h2>
                  <div className="text-[11px] text-slate-500">
                    {companyNameAr} · كود: {employeeRow.employeeCode || '—'} · {employeeRow.description}
                  </div>
                </div>
                <div className="text-[11px] font-mono font-bold">{monthKey}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500">أيام مسئول جودة / إنتاج</div>
                  <div className="font-mono font-black text-sm">{employeeRow.qcDaysCount} / {employeeRow.prodDaysCount}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/50">
                  <div className="text-[10px] font-bold text-teal-700">حصة مسئول جودة</div>
                  <div className="font-mono font-black text-sm text-teal-900">{fmtMoney(employeeRow.qcShareTotalRaw)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-600">حصة عمالة الإنتاج</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.prodShareTotalRaw)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] font-bold text-slate-300">الصافي المستحق</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(employeeRow.totalCommission)}</div>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-start">التاريخ</th>
                      <th className="py-1.5 px-2 text-center">الدور</th>
                      <th className="py-1.5 px-2 text-end">عبوات اليوم</th>
                      <th className="py-1.5 px-2 text-end">كمية المساهمة</th>
                      <th className="py-1.5 px-2 text-center">نسبة المشاركة</th>
                      <th className="py-1.5 px-2 text-end">المستحق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(employeeRow.days || []).map((d) => (
                      <tr key={d.date}>
                        <td className="py-1.5 px-2 font-mono">{d.date}</td>
                        <td className="py-1.5 px-2 text-center font-bold">{d.role === 'qc_inspector' ? 'مسئول جودة' : 'إنتاج'}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{fmtNum(d.dailyUnits)}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{d.role === 'qc_inspector' ? fmtNum(d.attributedQty) : '—'}</td>
                        <td className="py-1.5 px-2 text-center font-mono">{fmtNum(d.contributionPct)}%</td>
                        <td className="py-1.5 px-2 text-end font-mono font-bold">{fmtMoney(d.egpShare)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {mode === 'combined_summary' && (
            <>
              <div className="flex flex-wrap justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-black">الملخص الشهري المجمع للعمولات</h2>
                  <div className="text-[11px] text-slate-500">{companyNameAr} · توصيل وسائقين + مبيعات وتارجت + تحميل وتعتيق + جودة إنتاج</div>
                </div>
                <div className="text-[11px] font-mono font-bold">{monthKey}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/50">
                  <div className="text-[10px] font-bold text-teal-700">إجمالي التوصيل</div>
                  <div className="font-mono font-black text-sm text-teal-900">{fmtMoney(deliveryGrandTotal)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-indigo-200 bg-indigo-50/50">
                  <div className="text-[10px] font-bold text-indigo-700">إجمالي المبيعات</div>
                  <div className="font-mono font-black text-sm text-indigo-900">{fmtMoney(salesGrandTotal)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/50">
                  <div className="text-[10px] font-bold text-amber-800">إجمالي التحميل</div>
                  <div className="font-mono font-black text-sm text-amber-900">{fmtMoney(loadingGrandTotal)}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50">
                  <div className="text-[10px] font-bold text-emerald-800">إجمالي الجودة</div>
                  <div className="font-mono font-black text-sm text-emerald-900">{fmtMoney(qualityGrandTotal)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] font-bold text-slate-300">الإجمالي العام ({combinedRows.length})</div>
                  <div className="font-mono font-black text-sm">{fmtMoney(combinedGrandTotal)}</div>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2 text-center">#</th>
                      <th className="py-1.5 px-2 text-start">الكود</th>
                      <th className="py-1.5 px-2 text-start">الموظف</th>
                      <th className="py-1.5 px-2 text-end">عمولات التوصيل</th>
                      <th className="py-1.5 px-2 text-end">عمولات المبيعات</th>
                      <th className="py-1.5 px-2 text-end">عمولات التحميل</th>
                      <th className="py-1.5 px-2 text-end">عمولات الجودة</th>
                      <th className="py-1.5 px-2 text-end">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {combinedRows.map((r, i) => (
                      <tr key={r.key}>
                        <td className="py-1.5 px-2 text-center font-mono">{i + 1}</td>
                        <td className="py-1.5 px-2 font-mono">{r.employeeCode || '—'}</td>
                        <td className="py-1.5 px-2 font-bold">{r.nameAr}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(r.deliveryTotal)}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(r.salesTotal)}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(r.loadingTotal)}</td>
                        <td className="py-1.5 px-2 text-end font-mono">{fmtMoney(r.qualityTotal)}</td>
                        <td className="py-1.5 px-2 text-end font-mono font-black">{fmtMoney(r.grandTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </ResponsiveModal>
  );
}

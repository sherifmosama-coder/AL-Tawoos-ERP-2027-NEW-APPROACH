import React, { useMemo, useState } from 'react';
import { Printer, Layers, MapPin } from 'lucide-react';
import ResponsiveModal from '../ResponsiveModal';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc } from '../../utils/brandLogos';
import {
  groupRepRules,
  harvestClientRegions,
  normalizeRepScorecardConfig,
} from '../../utils/hrRepScorecardHelpers';
import { escPrintHtml, formatRuleBulletsAr } from '../../utils/hrCommissionPrintHelpers';

function buildGroupTitleAr(grp, groupBy, segmentsById, categoriesById) {
  if (groupBy === 'zone') {
    return `أولاً / المنطقة ${grp.zoneClass} (${grp.items.length} ${grp.items.length === 1 ? 'بند' : 'بنود'})`;
  }
  if (groupBy === 'segment') {
    const seg = grp.segmentId ? segmentsById.get(String(grp.segmentId)) : null;
    const name = seg ? String(seg.nameAr || seg.nameEn || grp.segmentId) : 'كل فئات العملاء';
    return `${name} (${grp.items.length} ${grp.items.length === 1 ? 'بند' : 'بنود'})`;
  }
  if (groupBy === 'category') {
    if (grp.key === '__all__') {
      return `كل تصنيفات المنتجات (${grp.items.length})`;
    }
    const cat = grp.categoryId ? categoriesById.get(String(grp.categoryId)) : null;
    const name = cat ? String(cat.nameAr || cat.nameEn || grp.categoryId) : grp.categoryId;
    return `${name} (${grp.items.length} ${grp.items.length === 1 ? 'بند' : 'بنود'})`;
  }
  return grp.key;
}

export default function SalesPolicyPrintModal({
  isOpen,
  onClose,
  period = null,
  segments = [],
  categories = [],
  clients = [],
  employees = [],
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();
  const [groupBy, setGroupBy] = useState('zone'); // 'zone' | 'segment' | 'category'
  const [selectedRepId, setSelectedRepId] = useState('');
  const [includeZonesAppendix, setIncludeZonesAppendix] = useState(true);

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

  const sc = useMemo(
    () => normalizeRepScorecardConfig(period?.repScorecard || {}),
    [period]
  );

  const groupedRules = useMemo(
    () => groupRepRules(sc.rules, groupBy, categories),
    [sc.rules, groupBy, categories]
  );

  const zonesSplit = useMemo(() => {
    const harvested = harvestClientRegions(clients, period?.zones || []);
    return {
      zoneA: harvested.filter((z) => z.zoneClass !== 'B').map((z) => z.name),
      zoneB: harvested.filter((z) => z.zoneClass === 'B').map((z) => z.name),
    };
  }, [clients, period?.zones]);

  const activeRep = useMemo(
    () => (Array.isArray(employees) ? employees : []).find((e) => e.id === selectedRepId) || null,
    [employees, selectedRepId]
  );

  const selectableEmployees = useMemo(
    () =>
      (Array.isArray(employees) ? employees : [])
        .filter((e) => e && !e.isRentalPlaceholder && e.status !== 'inactive')
        .sort((a, b) => String(a.nameAr || a.nameEn || '').localeCompare(String(b.nameAr || b.nameEn || ''), 'ar')),
    [employees]
  );

  const companyNameAr = companyProfile?.nameAr || companyProfile?.companyNameAr || 'شركة الطاووس';
  const logoSrc = getCompanyLogoSrc(companyProfile);
  const periodRangeAr = period?.effectiveFrom
    ? `سارية من ${period.effectiveFrom} حتى ${period.effectiveTo || 'إشعار آخر'}`
    : 'سياسة سارية';

  const handlePrint = () => {
    if (!period) return;
    const printSectionsHtml = groupedRules
      .map((grp) => {
        const heading =
          groupBy === 'zone'
            ? `المنطقة ${grp.zoneClass} (${grp.items.length})`
            : groupBy === 'segment'
            ? `${
                grp.segmentId && segmentsById.get(String(grp.segmentId))
                  ? String(segmentsById.get(String(grp.segmentId)).nameAr || segmentsById.get(String(grp.segmentId)).nameEn)
                  : 'كل فئات العملاء'
              } (${grp.items.length})`
            : grp.key === '__all__'
            ? `كل تصنيفات المنتجات (${grp.items.length})`
            : `${
                grp.categoryId && categoriesById.get(String(grp.categoryId))
                  ? String(categoriesById.get(String(grp.categoryId)).nameAr || categoriesById.get(String(grp.categoryId)).nameEn)
                  : grp.categoryId
              } (${grp.items.length})`;

        const cardsHtml = grp.items
          .map((rule) => {
            const info = formatRuleBulletsAr({
              rule,
              segmentsById,
              categoriesById,
              expectedWorkingDays: sc.expectedWorkingDays,
            });
            const bulletsHtml = info.bullets
              .map((b) => `<li>${escPrintHtml(b)}</li>`)
              .join('');
            return `
              <div class="rule-card">
                <div class="rule-title">${escPrintHtml(info.scopeSummaryAr)}</div>
                <ul>${bulletsHtml}</ul>
              </div>
            `;
          })
          .join('');

        return `
          <section class="group-section">
            <h2 class="group-heading">${escPrintHtml(heading)}</h2>
            ${cardsHtml}
          </section>
        `;
      })
      .join('');

    const zonesHtml = includeZonesAppendix
      ? `
        <section class="appendix-section">
          <h2 class="group-heading">ملحق تصنيف المناطق الجغرافية (A / B)</h2>
          <table class="zones-table">
            <thead>
              <tr>
                <th style="width:50%;">منطقة A (الافتراضية لأي منطقة غير مصنفة) — ${zonesSplit.zoneA.length}</th>
                <th style="width:50%;">منطقة B — ${zonesSplit.zoneB.length}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>${zonesSplit.zoneA.length ? zonesSplit.zoneA.map(escPrintHtml).join(' · ') : '—'}</td>
                <td>${zonesSplit.zoneB.length ? zonesSplit.zoneB.map(escPrintHtml).join(' · ') : '—'}</td>
              </tr>
            </tbody>
          </table>
        </section>
      `
      : '';

    const repNameLine = activeRep
      ? escPrintHtml(activeRep.nameAr || activeRep.nameEn || activeRep.id)
      : '................................................';
    const repCodeLine = activeRep
      ? escPrintHtml(activeRep.employeeCode || activeRep.id)
      : '........................';

    const docHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>لائحة سياسة عمولات وتارجت مناديب المبيعات</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.55;
      background: #fff;
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 42px; width: auto; object-fit: contain; }
    .doc-title { font-size: 17px; font-weight: 900; margin: 0; }
    .doc-sub { font-size: 11px; color: #475569; margin: 2px 0 0; }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    .general-box {
      border: 1px solid #94a3b8;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
      background: #f8fafc;
    }
    .general-box h3 { margin: 0 0 4px; font-size: 12px; font-weight: 800; }
    .general-box ul { margin: 0; padding-inline-start: 18px; }
    .group-section { margin-bottom: 12px; }
    .group-heading {
      font-size: 12.5px;
      font-weight: 900;
      background: #0f172a;
      color: #fff;
      padding: 5px 10px;
      border-radius: 4px;
      margin: 0 0 6px;
      break-after: avoid;
    }
    .rule-card {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      padding: 6px 10px;
      margin-bottom: 6px;
      break-inside: avoid;
    }
    .rule-title { font-weight: 800; font-size: 11px; margin-bottom: 3px; color: #0f172a; border-bottom: 1px dashed #e2e8f0; padding-bottom: 2px; }
    .rule-card ul { margin: 0; padding-inline-start: 18px; }
    .rule-card li { margin-bottom: 1px; }
    .zones-table { width: 100%; border-collapse: collapse; font-size: 10px; margin-top: 4px; }
    .zones-table th, .zones-table td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; text-align: right; }
    .zones-table th { background: #f1f5f9; font-weight: 800; }
    .ack-box {
      margin-top: 14px;
      border: 1.5px solid #0f172a;
      border-radius: 6px;
      padding: 10px 12px;
      break-inside: avoid;
    }
    .ack-box h3 { margin: 0 0 4px; font-size: 12.5px; font-weight: 900; }
    .ack-box p { margin: 0 0 12px; font-size: 10.5px; }
    .sig-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; font-size: 10.5px; font-weight: 700; }
    .sig-row { margin-bottom: 8px; }
    .footer-note { margin-top: 8px; font-size: 9.5px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="brand">
      ${logoSrc ? `<img src="${escPrintHtml(logoSrc)}" alt="" />` : ''}
      <div>
        <h1 class="doc-title">لائحة سياسة عمولات وتارجت مناديب المبيعات</h1>
        <p class="doc-sub">${escPrintHtml(companyNameAr)}${period.note ? ` — ${escPrintHtml(period.note)}` : ''}</p>
      </div>
    </div>
    <div style="text-align:left;font-size:10px;color:#475569;">
      <div><strong>تاريخ الطباعة:</strong> ${escPrintHtml(new Date().toISOString().slice(0, 10))}</div>
      <div><strong>عدد القواعد:</strong> ${sc.rules.length}</div>
    </div>
  </div>

  <div class="meta-grid">
    <div><strong>فترة السريان:</strong> ${escPrintHtml(periodRangeAr)}</div>
    <div><strong>أيام العمل المتوقعة شهرياً:</strong> ${sc.expectedWorkingDays} يوماً</div>
    <div><strong>المندوب:</strong> ${repNameLine}</div>
  </div>

  <div class="general-box">
    <h3>أحكام وقواعد عامة للاحتساب</h3>
    <ul>
      <li>يُحتسب التارجت الشهري نسبياً وفق عدد أيام العمل الفعلية للمندوب في كل منطقة مقسومةً على (${sc.expectedWorkingDays}) يوم عمل متوقع.</li>
      <li>تُصنَّف طلبات خط سير التجزئة على مندوب التوصيل المعيَّن، بينما تُصنَّف طلبات الجملة والقطاعات الأخرى على مندوب المبيعات المعيَّن مع تصنيف حالة العميل (عادي / جديد 1 أو 2 / متوقف 1 أو 2).</li>
      <li>تُعتبر أي منطقة غير مدرجة في قائمة المنطقة (B) ضمن المنطقة (A) تلقائياً.</li>
      <li>لا تدخل الطلبات الملغاة أو المرتجعة في احتساب التارجت أو العمولات، وتُحتسب عمولات السائقين ضمن لائحة عمولات التوصيل المستقلة.</li>
    </ul>
  </div>

  ${printSectionsHtml}
  ${zonesHtml}

  <div class="ack-box">
    <h3>إقرار استلام وعلم بالسياسة</h3>
    <p>
      أقرّ أنا الموقع أدناه بأنني اطلعت على كامل بنود لائحة سياسة العمولات والتارجت والخصومات الموضحة أعلاه،
      وفهمت طريقة احتساب التارجت النسبي ونِسَب العمولات وشرائح الخصم عند عدم تحقيق المستهدفات،
      وأوافق على العمل بموجبها خلال فترة سريانها.
    </p>
    <div class="sig-grid">
      <div>
        <div class="sig-row">اسم المندوب: ${repNameLine}</div>
        <div class="sig-row">الكود الوظيفي: ${repCodeLine}</div>
        <div class="sig-row">التاريخ: ........ / ........ / 202..</div>
        <div class="sig-row">توقيع المندوب: ................................</div>
      </div>
      <div>
        <div class="sig-row">اعتماد الموارد البشرية: ................................</div>
        <div class="sig-row">اعتماد إدارة المبيعات: ................................</div>
        <div class="sig-row">التاريخ: ........ / ........ / 202..</div>
      </div>
    </div>
  </div>
  <div class="footer-note">صادرة من نظام الطاووس ERP — قسم الموارد البشرية والعمولات</div>
</body>
</html>`;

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
  };

  if (!isOpen || !period) return null;

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      title={isAr ? 'معاينة وطباعة إقرار سياسة عمولات المبيعات' : 'Sales Commission Policy Printout'}
      maxWidthClass="sm:max-w-4xl"
      isAr={isAr}
    >
      <div className="space-y-4" dir="rtl">
        {/* Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1 px-2 text-slate-500">
                <Layers className="w-3.5 h-3.5" />
                <span>تجميع:</span>
              </span>
              {[
                { id: 'zone', label: 'المنطقة' },
                { id: 'segment', label: 'فئة العميل' },
                { id: 'category', label: 'تصنيف المنتج' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setGroupBy(opt.id)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    groupBy === opt.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={selectedRepId}
              onChange={(e) => setSelectedRepId(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-slate-700"
            >
              <option value="">— نسخة عامة (بدون اسم مندوب) —</option>
              {selectableEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.nameAr || emp.nameEn} {emp.employeeCode ? `(${emp.employeeCode})` : ''}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeZonesAppendix}
                onChange={(e) => setIncludeZonesAppendix(e.target.checked)}
                className="accent-slate-900"
              />
              <MapPin className="w-3.5 h-3.5 text-emerald-700" />
              <span>ملحق المناطق (A / B)</span>
            </label>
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

        {/* Live Preview Sheet */}
        <div className="border border-slate-300 rounded-2xl bg-white p-5 space-y-4 max-h-[65vh] overflow-y-auto text-xs text-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-900 pb-3">
            <div>
              <h2 className="text-base font-black">لائحة سياسة عمولات وتارجت مناديب المبيعات</h2>
              <p className="text-[11px] text-slate-500">
                {companyNameAr} · {periodRangeAr}
                {period.note ? ` · ${period.note}` : ''}
              </p>
            </div>
            <div className="text-[11px] text-slate-600 text-left">
              <div>أيام العمل المتوقعة: <span className="font-mono font-bold">{sc.expectedWorkingDays}</span> يوماً</div>
              <div>عدد القواعد: <span className="font-mono font-bold">{sc.rules.length}</span></div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
            <div className="font-black">أحكام عامة للاحتساب</div>
            <ul className="list-disc ps-5 space-y-0.5 text-slate-700">
              <li>يُحتسب التارجت الشهري نسبياً وفق عدد أيام العمل الفعلية في كل منطقة مقسومةً على ({sc.expectedWorkingDays}) يوم عمل متوقع.</li>
              <li>تُعتبر أي منطقة غير مصنفة ضمن المنطقة (B) تابعةً للمنطقة (A) تلقائياً.</li>
              <li>لا تدخل الطلبات الملغاة أو المرتجعة في الاحتساب، وتُحتسب عمولات السائقين ضمن سياسة التوصيل المستقلة.</li>
            </ul>
          </div>

          {groupedRules.map((grp) => (
            <div key={grp.key} className="space-y-2">
              <div className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-black text-xs">
                {buildGroupTitleAr(grp, groupBy, segmentsById, categoriesById)}
              </div>
              <div className="space-y-2">
                {grp.items.map((rule) => {
                  const info = formatRuleBulletsAr({
                    rule,
                    segmentsById,
                    categoriesById,
                    expectedWorkingDays: sc.expectedWorkingDays,
                  });
                  return (
                    <div key={`${grp.key}__${rule.id}`} className="p-3 rounded-xl border border-slate-200 space-y-1">
                      <div className="font-extrabold text-slate-900 border-b border-dashed border-slate-200 pb-1">
                        {info.scopeSummaryAr}
                      </div>
                      <ul className="list-disc ps-5 space-y-0.5 text-[11px] text-slate-800">
                        {info.bullets.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {includeZonesAppendix && (
            <div className="space-y-1.5">
              <div className="px-3 py-1.5 rounded-lg bg-slate-800 text-white font-black text-xs">
                ملحق تصنيف المناطق الجغرافية (A / B)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="font-black mb-1">منطقة A ({zonesSplit.zoneA.length})</div>
                  <div className="text-slate-700 leading-relaxed">
                    {zonesSplit.zoneA.length ? zonesSplit.zoneA.join(' · ') : '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-sky-200 bg-sky-50/50">
                  <div className="font-black mb-1 text-sky-900">منطقة B ({zonesSplit.zoneB.length})</div>
                  <div className="text-sky-950 leading-relaxed">
                    {zonesSplit.zoneB.length ? zonesSplit.zoneB.join(' · ') : '—'}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="p-3.5 rounded-xl border-2 border-slate-900 space-y-2 text-[11px]">
            <div className="font-black text-xs">إقرار استلام وعلم بالسياسة</div>
            <p className="text-slate-700 leading-relaxed">
              أقرّ أنا الموقع أدناه بأنني اطلعت على كامل بنود لائحة سياسة العمولات والتارجت والخصومات الموضحة أعلاه،
              وفهمت طريقة احتساب التارجت النسبي ونِسَب العمولات وشرائح الخصم عند عدم تحقيق المستهدفات،
              وأوافق على العمل بموجبها خلال فترة سريانها.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 font-bold text-slate-800">
              <div className="space-y-1">
                <div>اسم المندوب: {activeRep ? (activeRep.nameAr || activeRep.nameEn) : '................................'}</div>
                <div>الكود الوظيفي: {activeRep ? (activeRep.employeeCode || activeRep.id) : '................'}</div>
                <div>التوقيع: ................................</div>
              </div>
              <div className="space-y-1">
                <div>اعتماد الموارد البشرية: ................................</div>
                <div>اعتماد إدارة المبيعات: ................................</div>
                <div>التاريخ: ........ / ........ / 202..</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </ResponsiveModal>
  );
}

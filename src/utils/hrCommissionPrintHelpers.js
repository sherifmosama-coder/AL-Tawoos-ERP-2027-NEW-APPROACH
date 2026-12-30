/**
 * Pure Helpers for HR Commission Printouts (Policy Acknowledgment + Calculations Reports)
 * ---------------------------------------------------------------------------------------
 * Pure ES module — zero Firebase / browser dependencies.
 */

import { CLIENT_STATUS_MODIFIER_MAP, normScorecardText } from './hrRepScorecardHelpers.js';

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function fmtPct(decimalVal) {
  const pct = Number(decimalVal || 0) * 100;
  if (!Number.isFinite(pct)) return '0';
  return Number(pct.toFixed(2)).toString();
}

function fmtNum(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function escPrintHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Translates a unified Sales Rep commission rule into crisp, formal Arabic bullets
 * suitable for printed employee policy acknowledgment handouts.
 */
export function formatRuleBulletsAr({
  rule = {},
  segmentsById = null,
  categoriesById = null,
  expectedWorkingDays = 25,
} = {}) {
  const zoneLabel = `منطقة ${String(rule.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A'}`;
  const segObj = rule.segmentId && segmentsById ? segmentsById.get(String(rule.segmentId)) : null;
  const segmentLabel = segObj
    ? String(segObj.nameAr || segObj.nameEn || rule.segmentId)
    : rule.segmentId || 'كل فئات العملاء';

  const statusObj = CLIENT_STATUS_MODIFIER_MAP[rule.clientStatus || 'all'];
  const statusSuffix =
    rule.clientStatus && rule.clientStatus !== 'all' && statusObj
      ? ` (${statusObj.labelAr})`
      : '';

  const catIds = Array.isArray(rule.categoryIds) ? rule.categoryIds.filter(Boolean) : [];
  const categoriesLabel =
    catIds.length > 0
      ? catIds
          .map((cid) => {
            const cat = categoriesById ? categoriesById.get(String(cid)) : null;
            return cat ? String(cat.nameAr || cat.nameEn || cid) : cid;
          })
          .join(' + ')
      : 'كل تصنيفات المنتجات';

  const titleAr = `${segmentLabel}${statusSuffix} — ${categoriesLabel}`;
  const scopeSummaryAr = `${zoneLabel} · ${segmentLabel}${statusSuffix} · ${categoriesLabel}`;

  const bullets = [];

  // 1. Target bullet
  const targetVal = Number(rule.target || 0);
  if (targetVal > 0) {
    const unitAr = rule.metric === 'VALUE' ? 'ج.م' : 'كرتونة';
    bullets.push(
      `التارجت الشهري: ${fmtNum(targetVal)} ${unitAr} (يُحتسب نسبياً حسب أيام العمل الفعلية من أصل ${expectedWorkingDays} يوم عمل شهرياً).`
    );
  } else {
    bullets.push('لا يوجد تارجت إلزامي لهذا البند (تُحتسب العمولة مباشرةً على المبيعات المحققة).');
  }

  // 2. Commission rate bullet
  const r1 = Number(rule.rate1 || 0);
  const r2 = rule.rate2 !== undefined && rule.rate2 !== null ? Number(rule.rate2) : r1;
  if (r1 === 0 && r2 === 0) {
    bullets.push('قاعدة تارجت وخصم فقط (تُحتسب نسبة العمولة في قاعدة الأصناف المنفصلة).');
  } else if (Math.abs(r1 - r2) < 1e-9) {
    bullets.push(`نسبة العمولة: ${fmtPct(r1)}% من قيمة المبيعات المحققة.`);
  } else {
    bullets.push(
      `نسبة العمولة: ${fmtPct(r1)}% على الطلب الأول للعميل، و${fmtPct(r2)}% على الطلب الثاني.`
    );
  }

  // 3. Over-achievement boost bullet
  if (
    rule.overAchieveThreshold !== null &&
    rule.overAchieveThreshold !== undefined &&
    rule.overAchieveRate !== null &&
    rule.overAchieveRate !== undefined
  ) {
    bullets.push(
      `حافز تجاوز التارجت: ترتفع نسبة العمولة إلى ${fmtPct(rule.overAchieveRate)}% عند تحقيق ${fmtPct(rule.overAchieveThreshold)}% فأكثر من التارجت.`
    );
  }

  // 4. Penalty tier bullets
  const tiers = Array.isArray(rule.penaltyTiers) ? rule.penaltyTiers : [];
  if (tiers.length > 0) {
    const sortedTiers = [...tiers].sort((a, b) => Number(a.minPct || 0) - Number(b.minPct || 0));
    for (const tier of sortedTiers) {
      const minStr = fmtPct(tier.minPct);
      const maxStr = fmtPct(tier.maxPct);
      const v = Number(tier.value || 0);
      let desc = '';
      switch (tier.mode) {
        case 'per_shortfall_value':
          desc = `خصم ${fmtNum(v)} ج.م عن كل جنيه عجز عن التارجت.`;
          break;
        case 'per_shortfall_qty':
          desc = `خصم ${fmtNum(v)} ج.م عن كل كرتونة عجز عن التارجت.`;
          break;
        case 'pct_of_achieved':
          desc = `خصم ${fmtPct(v)}% من قيمة المبيعات المحققة.`;
          break;
        case 'fixed_egp':
          desc = `خصم مبلغ ثابت قدره ${fmtNum(v)} ج.م.`;
          break;
        default:
          desc = `خصم ${fmtNum(v)}.`;
      }
      bullets.push(`عند تحقيق نسبة من ${minStr}% إلى ${maxStr}%: ${desc}`);
    }
  } else if (targetVal > 0) {
    bullets.push('لا توجد شرائح خصم عند عدم تحقيق التارجت لهذا البند.');
  }

  return {
    titleAr,
    scopeSummaryAr,
    zoneLabel,
    segmentLabel,
    categoriesLabel,
    bullets,
  };
}

/**
 * Groups an employee's qualifying Delivery Commission order lines by date (`YYYY-MM-DD`)
 * with per-order details and daily subtotals.
 * Strictly keeps Retail Route drivers under Delivery and excludes Rental Driver entries.
 */
export function buildDailyDeliveryBreakdown({
  orderLines = [],
  employeeId = '',
  employeeName = '',
} = {}) {
  const cleanId = String(employeeId || '').trim();
  const normName = normScorecardText(employeeName);
  if (!cleanId && !normName) return [];

  const matches = (lineId, lineName) => {
    const lid = String(lineId || '').trim();
    if (cleanId && lid === cleanId) return true;
    if (!cleanId && normName && normScorecardText(lineName) === normName) return true;
    if (cleanId && !lid && normName && normScorecardText(lineName) === normName) return true;
    return false;
  };

  const dailyMap = new Map();

  for (const line of Array.isArray(orderLines) ? orderLines : []) {
    if (!line || typeof line !== 'object') continue;
    const asDriver = !line.isRentalDriver && matches(line.driverId, line.driverName);
    const asWholesaleRep = !line.isRetailRoute && Number(line.repWholesale || 0) > 0 && matches(line.repId, line.repName);
    if (!asDriver && !asWholesaleRep) continue;

    const drvEarned = asDriver ? Number(line.driverTotal || 0) : 0;
    const repEarned = asWholesaleRep ? Number(line.repWholesale || 0) : 0;
    const empCommission = round2(drvEarned + repEarned);

    const role =
      asDriver && asWholesaleRep
        ? 'driver_and_rep'
        : asDriver
        ? 'driver'
        : 'delivery_rep';

    const dateKey = String(line.date || '').trim() || '—';
    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, {
        date: dateKey,
        orderCount: 0,
        dayQty: 0,
        dayValue: 0,
        dayCommission: 0,
        orders: [],
      });
    }
    const day = dailyMap.get(dateKey);
    day.orderCount += 1;
    day.dayQty = round2(day.dayQty + Number(line.totalQty || 0));
    day.dayValue = round2(day.dayValue + Number(line.orderValue || 0));
    day.dayCommission = round2(day.dayCommission + empCommission);
    day.orders.push({
      orderId: String(line.orderId || ''),
      serial: String(line.serial || line.orderId || ''),
      clientName: String(line.clientName || ''),
      channel: String(line.channel || ''),
      isRetailRoute: Boolean(line.isRetailRoute),
      zoneClass: String(line.zoneClass || ''),
      role,
      totalQty: Number(line.totalQty || 0),
      orderValue: Number(line.orderValue || 0),
      driverTotal: round2(drvEarned),
      repWholesale: round2(repEarned),
      empCommission,
    });
  }

  return Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
}

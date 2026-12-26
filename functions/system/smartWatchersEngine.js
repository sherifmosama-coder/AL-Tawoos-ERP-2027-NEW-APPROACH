import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { assertErpCaller } from "../shared/serverAuthAndAudit.js";
import { sendFcmPushToUsers } from "./pushNotificationEngine.js";
import {
  SMART_WATCHER_DEFINITIONS,
  getSmartWatcherDef,
  normalizeSmartWatcherParams,
  computeBankShortfallAlerts,
  computeDuesAlerts,
  computeStockApproachingMinAlerts,
  computeHrDocumentExpiringAlerts,
  computeHrInsuranceExpiringAlerts,
  computeHrPendingLeavesAlerts,
  computeHrPayrollPendingAlerts,
} from "./smartWatchersCore.js";

const SNAPSHOT_DOC = ["system_config", "smart_watchers_snapshot"];
const MANUAL_REFRESH_COOLDOWN_MS = 20_000;

function getCairoDateKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDaysIso(isoDate, days) {
  const ms = Date.parse(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return String(isoDate).slice(0, 10);
  return new Date(ms + days * 86400_000).toISOString().slice(0, 10);
}

function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function toIsoDate(val) {
  if (!val) return "";
  if (typeof val === "string") return val.trim().slice(0, 10);
  if (typeof val?.toDate === "function") return val.toDate().toISOString().slice(0, 10);
  if (typeof val?.seconds === "number") return new Date(val.seconds * 1000).toISOString().slice(0, 10);
  return "";
}

/**
 * Loads open unpaid supplier dues across `goods_receipts`, `dues_settlements`, and `suppliers`.
 */
async function loadSupplierOpenDues(db) {
  const [grnSnap, settleSnap, supSnap] = await Promise.all([
    db.collection("goods_receipts").limit(600).get(),
    db.collection("dues_settlements").limit(800).get(),
    db.collection("suppliers").limit(300).get(),
  ]);

  const supplierNames = new Map();
  supSnap.forEach((d) => {
    const s = d.data() || {};
    supplierNames.set(d.id, s.nameAr || s.name || s.companyName || d.id);
  });

  const paidByGrn = new Map();
  settleSnap.forEach((d) => {
    const s = d.data() || {};
    if (s.isReversed || s.isDeleted || s.status === "reversed" || s.status === "cancelled") return;
    const allocs = Array.isArray(s.allocations) ? s.allocations : [];
    for (const a of allocs) {
      const refId = String(a?.grnId || a?.docId || a?.sourceId || "");
      const amt = Number(a?.amount || a?.allocatedAmount || 0);
      if (refId && amt > 0) {
        paidByGrn.set(refId, round2((paidByGrn.get(refId) || 0) + amt));
      }
    }
    const directRef = String(s.grnId || s.sourceDocId || "");
    const directAmt = Number(s.amount || s.paidAmount || 0);
    if (directRef && allocs.length === 0 && directAmt > 0 && s.partnerType !== "client") {
      paidByGrn.set(directRef, round2((paidByGrn.get(directRef) || 0) + directAmt));
    }
  });

  const items = [];
  grnSnap.forEach((d) => {
    const g = d.data() || {};
    if (g.isDeleted || g.isReversed || g.isReturn) return;
    const st = String(g.status || "").toLowerCase();
    if (["cancelled", "canceled", "reversed", "void", "draft", "rejected"].includes(st)) return;

    const total = round2(g.totalAmount ?? g.netTotal ?? g.totalValue ?? g.invoiceTotal ?? 0);
    if (total <= 0.01) return;

    const alreadyPaid = Math.max(
      round2(g.paidAmount || 0),
      round2(paidByGrn.get(d.id) || 0)
    );
    const remaining = round2(Math.max(0, total - alreadyPaid));
    if (remaining <= 0.01) return;

    const baseDate = toIsoDate(g.receiptDate || g.billDate || g.invoiceDate || g.date || g.createdAt);
    const creditDays = Number(g.paymentTermsDays ?? g.creditDays ?? 0);
    const dueDate =
      toIsoDate(g.explicitDueDate || g.dueDate || g.paymentDueDate) ||
      (baseDate ? addDaysIso(baseDate, Number.isFinite(creditDays) && creditDays > 0 ? creditDays : 0) : "");

    if (!dueDate) return;
    items.push({
      id: d.id,
      docNumber: String(g.grnNumber || g.billNumber || g.docNumber || d.id),
      partnerId: String(g.supplierId || ""),
      partnerName: String(g.supplierName || supplierNames.get(g.supplierId) || "Supplier"),
      dueDate,
      remainingAmount: remaining,
      currency: String(g.currency || "EGP").toUpperCase(),
      status: st,
      sourceKind: g.isOpeningBalance ? "opening_bill" : "grn",
    });
  });

  return items;
}

/**
 * Loads open unpaid client collections across `sales_invoices` (or `sales_orders`) and `clients`.
 */
async function loadClientOpenDues(db) {
  const [invSnap, clientSnap] = await Promise.all([
    db.collection("sales_invoices").limit(600).get(),
    db.collection("clients").limit(400).get(),
  ]);

  const clientNames = new Map();
  clientSnap.forEach((d) => {
    const c = d.data() || {};
    clientNames.set(d.id, c.nameAr || c.name || c.companyName || d.id);
  });

  const items = [];
  invSnap.forEach((d) => {
    const inv = d.data() || {};
    if (inv.isDeleted || inv.isReversed || inv.isReturn) return;
    const st = String(inv.status || "").toLowerCase();
    if (["cancelled", "canceled", "reversed", "void", "draft", "paid", "settled", "closed"].includes(st)) return;

    const total = round2(inv.netTotal ?? inv.totalAmount ?? inv.grandTotal ?? 0);
    const paid = round2(inv.paidAmount ?? inv.collectedAmount ?? 0);
    const remaining = round2(Math.max(0, total - paid));
    if (remaining <= 0.01) return;

    const baseDate = toIsoDate(inv.invoiceDate || inv.date || inv.createdAt);
    const creditDays = Number(inv.creditDays ?? inv.paymentTermsDays ?? 0);
    const dueDate =
      toIsoDate(inv.dueDate || inv.paymentDueDate || inv.explicitDueDate) ||
      (baseDate && creditDays > 0 ? addDaysIso(baseDate, creditDays) : baseDate);
    if (!dueDate) return;

    items.push({
      id: d.id,
      docNumber: String(inv.invoiceNumber || inv.docNumber || d.id),
      partnerId: String(inv.clientId || ""),
      partnerName: String(inv.clientName || clientNames.get(inv.clientId) || "Client"),
      dueDate,
      remainingAmount: remaining,
      currency: String(inv.currency || "EGP").toUpperCase(),
      status: st,
      sourceKind: inv.isOpeningBalance ? "opening_invoice" : "invoice",
    });
  });

  return items;
}

/**
 * Loads raw materials & finished goods with usable stock and thresholds.
 */
async function loadRawAndFgStockItems(db) {
  const [itemsSnap, alertStatesSnap, fgProdSnap, fgStockSnap] = await Promise.all([
    db.collection("items").limit(600).get(),
    db.collection("system_config").doc("stock_alert_states").get(),
    db.collection("finished_products").limit(400).get(),
    db.collection("finished_goods_stock").limit(800).get(),
  ]);

  const cachedRawQty = new Map();
  if (alertStatesSnap.exists) {
    const states = alertStatesSnap.data()?.states || {};
    Object.values(states).forEach((entry) => {
      if (entry && entry.itemCode && entry.currentQty !== undefined && !entry.isWarehouseAlert) {
        cachedRawQty.set(String(entry.itemCode), Number(entry.currentQty));
      }
    });
  }

  const rawItems = itemsSnap.docs.map((d) => {
    const it = d.data() || {};
    const code = String(it.code || it.sku || d.id);
    const onHand = cachedRawQty.has(code)
      ? cachedRawQty.get(code)
      : Number(it.currentStock ?? it.usableQty ?? it.onHandQty ?? it.balance ?? 0);
    return {
      id: d.id,
      ...it,
      code,
      onHand,
    };
  });

  const fgOnHandMap = new Map();
  fgStockSnap.forEach((d) => {
    const st = d.data() || {};
    if (st.isDeleted || st.status === "consumed" || st.status === "dispatched") return;
    const key = String(st.productId || st.finishedProductId || st.sku || "");
    if (!key) return;
    const qty = Number(st.availableQty ?? st.remainingQty ?? st.qtySmall ?? st.qty ?? 0);
    if (Number.isFinite(qty) && qty > 0) {
      fgOnHandMap.set(key, round2((fgOnHandMap.get(key) || 0) + qty));
    }
  });

  const fgItems = fgProdSnap.docs.map((d) => {
    const p = d.data() || {};
    const sku = String(p.sku || p.code || d.id);
    const onHand =
      fgOnHandMap.get(d.id) ??
      fgOnHandMap.get(sku) ??
      Number(p.currentStock ?? p.physicalOnHandSmall ?? 0);
    return {
      id: d.id,
      ...p,
      sku,
      onHand,
    };
  });

  return { rawItems, fgItems };
}

/**
 * Resolves server-side recipients for a Smart Watcher rule using routing overrides.
 */
async function resolveWatcherAudience(db, def, routingOverride = {}) {
  const [usersSnap, permsSnap] = await Promise.all([
    db.collection("users").get(),
    db.collection("system_config").doc("permissions").get(),
  ]);

  const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
  const deptOverrides = permsData.departmentOverrides || {};
  const userOverrides = permsData.userOverrides || {};

  const mode = routingOverride?.mode || "auto_permission";
  const deptIds = Array.isArray(routingOverride?.departmentIds)
    ? routingOverride.departmentIds.filter(Boolean)
    : [];
  const includeGM =
    routingOverride?.includeGeneralAdmins !== undefined
      ? Boolean(routingOverride.includeGeneralAdmins)
      : Boolean(def.defaultIncludeGeneralAdmins !== false);
  const tabId = def.requiredPermission?.tabId || def.targetTab || "";

  const targetUserIds = [];
  const resolvedNames = [];

  usersSnap.forEach((docSnap) => {
    const u = { id: docSnap.id, ...(docSnap.data() || {}) };
    if (u.status === "inactive" || u.isActive === false) return;
    const isGM = Boolean(u.isGeneralAdmin === true || u.role === "general_admin");
    if (isGM) {
      if (includeGM) {
        targetUserIds.push(u.id);
        resolvedNames.push(u.nameAr || u.name || u.id);
      }
      return;
    }
    const uDepts = new Set();
    if (u.departmentId) uDepts.add(String(u.departmentId));
    if (Array.isArray(u.departmentIds)) {
      u.departmentIds.forEach((id) => id && uDepts.add(String(id)));
    }
    if (mode === "custom") {
      if (deptIds.length > 0 && deptIds.some((id) => uDepts.has(id))) {
        targetUserIds.push(u.id);
        resolvedNames.push(u.nameAr || u.name || u.id);
      }
      return;
    }

    let allowed = true;
    if (tabId) {
      const uMod = userOverrides?.[u.id]?.modules?.[tabId];
      if (uMod === false) allowed = false;
      else if (uMod === true) allowed = true;
      else if (uDepts.size > 0) {
        let sawTrue = false;
        let sawFalse = false;
        for (const dId of uDepts) {
          const dVal = deptOverrides?.[dId]?.modules?.[tabId];
          if (dVal === true) sawTrue = true;
          if (dVal === false) sawFalse = true;
        }
        if (sawTrue) allowed = true;
        else if (sawFalse) allowed = false;
      }
      if (u?.permissions?.modules?.[tabId] === false && uMod !== true) allowed = false;
    }

    if (allowed) {
      targetUserIds.push(u.id);
      resolvedNames.push(u.nameAr || u.name || u.id);
    }
  });

  return {
    targetUserIds,
    targetDepartmentIds: mode === "custom" ? deptIds : [],
    includeGeneralAdmins: includeGM,
    resolvedNames,
    mode,
  };
}

/**
 * Evaluates a single Smart ERP Business Watcher against live Firestore data.
 */
export async function evaluateSmartWatcher(
  db,
  { watcherType, params = {}, todayStr = getCairoDateKey() } = {}
) {
  const def = getSmartWatcherDef(watcherType);
  if (!def) {
    throw new Error(`Unknown smart watcher type: ${watcherType}`);
  }
  const cfg = normalizeSmartWatcherParams(watcherType, params);

  let hits = [];
  let totalAmount = 0;
  let maxShortfall = 0;
  let criticalCount = 0;
  let titleAr = def.labelAr;
  let titleEn = def.labelEn;
  let summaryAr = "";
  let summaryEn = "";

  if (watcherType === "bank_insufficient_funds") {
    const [banksSnap, txSnap] = await Promise.all([
      db.collection("corporate_banks").limit(100).get(),
      db.collection("bank_transactions").limit(800).get(),
    ]);
    const accounts = banksSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    const transactions = txSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

    hits = computeBankShortfallAlerts({
      accounts,
      transactions,
      lookaheadDays: cfg.lookaheadDays,
      includeOverdraftHeadroom: cfg.includeOverdraftHeadroom,
      bankAccountId: cfg.bankAccountId || "",
      todayStr,
    });
    totalAmount = round2(hits.reduce((s, h) => s + h.shortfallAmount, 0));
    maxShortfall = hits.reduce((m, h) => Math.max(m, h.shortfallAmount), 0);
    criticalCount = hits.filter((h) => h.daysUntilDue !== null && h.daysUntilDue <= 3).length;
    titleAr = `عجز رصيد بنكي (${hits.length}) لتغطية شيكات/أقساط قادمة`;
    titleEn = `Bank Shortfall Alert (${hits.length}) for Upcoming Cheques/Installments`;
    summaryAr =
      hits.length > 0
        ? `إجمالي العجز المتوقع خلال ${cfg.lookaheadDays} يوم: ${totalAmount.toLocaleString("en-US")} (${hits[0].bankName} — ${hits[0].txNumber})`
        : `لا يوجد عجز رصيد بنكي خلال ${cfg.lookaheadDays} يوم`;
    summaryEn =
      hits.length > 0
        ? `Projected shortfall in ${cfg.lookaheadDays}d: ${totalAmount.toLocaleString("en-US")} (${hits[0].bankNameEn} — ${hits[0].txNumber})`
        : `No bank shortfalls in next ${cfg.lookaheadDays}d`;
  } else if (watcherType === "supplier_payment_due_soon" || watcherType === "supplier_payment_overdue") {
    const dues = await loadSupplierOpenDues(db);
    const isOverdue = watcherType === "supplier_payment_overdue";
    hits = computeDuesAlerts({
      items: dues,
      mode: isOverdue ? "overdue" : "due_soon",
      daysThreshold: isOverdue ? cfg.overdueDays : cfg.lookaheadDays,
      minAmount: cfg.minAmount,
      todayStr,
    });
    totalAmount = round2(hits.reduce((s, h) => s + h.remainingAmount, 0));
    criticalCount = isOverdue ? hits.length : hits.filter((h) => h.daysUntilDue <= 2).length;
    titleAr = isOverdue
      ? `مستحقات موردين متأخرة (${hits.length})`
      : `مستحقات موردين تستحق خلال ${cfg.lookaheadDays} يوم (${hits.length})`;
    titleEn = isOverdue
      ? `Overdue Supplier Payments (${hits.length})`
      : `Supplier Payments Due in ${cfg.lookaheadDays}d (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? `الإجمالي: ${totalAmount.toLocaleString("en-US")} — ${hits.slice(0, 3).map((h) => h.partnerName).join("، ")}`
        : "لا توجد مستحقات موردين مطابقة";
    summaryEn =
      hits.length > 0
        ? `Total: ${totalAmount.toLocaleString("en-US")} — ${hits.slice(0, 3).map((h) => h.partnerName).join(", ")}`
        : "No matching supplier dues";
  } else if (watcherType === "client_payment_due_soon" || watcherType === "client_payment_overdue") {
    const dues = await loadClientOpenDues(db);
    const isOverdue = watcherType === "client_payment_overdue";
    hits = computeDuesAlerts({
      items: dues,
      mode: isOverdue ? "overdue" : "due_soon",
      daysThreshold: isOverdue ? cfg.overdueDays : cfg.lookaheadDays,
      minAmount: cfg.minAmount,
      todayStr,
    });
    totalAmount = round2(hits.reduce((s, h) => s + h.remainingAmount, 0));
    criticalCount = isOverdue ? hits.length : hits.filter((h) => h.daysUntilDue <= 2).length;
    titleAr = isOverdue
      ? `تحصيلات عملاء متأخرة (${hits.length})`
      : `تحصيلات عملاء تستحق خلال ${cfg.lookaheadDays} يوم (${hits.length})`;
    titleEn = isOverdue
      ? `Overdue Client Collections (${hits.length})`
      : `Client Collections Due in ${cfg.lookaheadDays}d (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? `الإجمالي: ${totalAmount.toLocaleString("en-US")} — ${hits.slice(0, 3).map((h) => h.partnerName).join("، ")}`
        : "لا توجد تحصيلات عملاء مطابقة";
    summaryEn =
      hits.length > 0
        ? `Total: ${totalAmount.toLocaleString("en-US")} — ${hits.slice(0, 3).map((h) => h.partnerName).join(", ")}`
        : "No matching client collections";
  } else if (watcherType === "stock_approaching_minimum") {
    const { rawItems, fgItems } = await loadRawAndFgStockItems(db);
    hits = computeStockApproachingMinAlerts({
      rawItems,
      fgItems,
      scope: cfg.scope,
      approachBufferPct: cfg.approachBufferPct,
      includeWatchLevel: cfg.includeWatchLevel,
    });
    criticalCount = hits.filter((h) => h.severity === "out_of_stock" || h.severity === "critical").length;
    titleAr = `أصناف تقترب من الحد الأدنى (${hits.length})`;
    titleEn = `Stock Approaching Minimum (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? `${criticalCount} حرج/نفد — ${hits.slice(0, 3).map((h) => h.nameAr).join("، ")}`
        : "جميع الأرصدة فوق الحد الأدنى";
    summaryEn =
      hits.length > 0
        ? `${criticalCount} critical/out — ${hits.slice(0, 3).map((h) => h.nameEn).join(", ")}`
        : "All stock levels healthy";
  } else if (watcherType === "hr_documents_expiring") {
    const empsSnap = await db.collection("employees").limit(500).get();
    const employees = empsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    hits = computeHrDocumentExpiringAlerts({
      employees,
      lookaheadDays: cfg.lookaheadDays,
      todayStr,
    });
    criticalCount = hits.filter((h) => h.status === "expired").length;
    titleAr = `مستندات موظفين تحتاج تجديد (${hits.length})`;
    titleEn = `Employee Documents Need Renewal (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? `${criticalCount} منتهي — ${hits.slice(0, 3).map((h) => `${h.employeeNameAr} (${h.docLabelAr})`).join("، ")}`
        : "جميع مستندات الموظفين سارية";
    summaryEn =
      hits.length > 0
        ? `${criticalCount} expired — ${hits.slice(0, 3).map((h) => `${h.employeeNameEn} (${h.docLabelEn})`).join(", ")}`
        : "All employee documents are valid";
  } else if (watcherType === "hr_insurance_expiring") {
    const empsSnap = await db.collection("employees").limit(500).get();
    const employees = empsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    hits = computeHrInsuranceExpiringAlerts({
      employees,
      lookaheadDays: cfg.lookaheadDays,
      todayStr,
    });
    criticalCount = hits.filter((h) => h.status === "expired").length;
    titleAr = `تجديد التأمين الطبي للموظفين (${hits.length})`;
    titleEn = `Medical Insurance Renewals (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? `${criticalCount} منتهي — ${hits.slice(0, 3).map((h) => h.employeeNameAr).join("، ")}`
        : "جميع وثائق التأمين الطبي سارية";
    summaryEn =
      hits.length > 0
        ? `${criticalCount} expired — ${hits.slice(0, 3).map((h) => h.employeeNameEn).join(", ")}`
        : "All medical insurance policies are valid";
  } else if (watcherType === "hr_pending_leaves") {
    const leavesSnap = await db.collection("hr_leave_requests").where("status", "==", "pending").limit(200).get();
    const leaveRequests = leavesSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    hits = computeHrPendingLeavesAlerts({ leaveRequests });
    criticalCount = hits.length;
    titleAr = `طلبات إجازات بانتظار الاعتماد (${hits.length})`;
    titleEn = `Pending Leave Requests (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? hits.slice(0, 3).map((h) => `${h.employeeNameAr} (${h.daysCount}ي)`).join("، ")
        : "لا توجد طلبات إجازة معلقة";
    summaryEn =
      hits.length > 0
        ? hits.slice(0, 3).map((h) => `${h.employeeNameEn} (${h.daysCount}d)`).join(", ")
        : "No pending leave requests";
  } else if (watcherType === "hr_payroll_pending") {
    const paySnap = await db.collection("hr_payroll_runs").limit(60).get();
    const payrollRuns = paySnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    hits = computeHrPayrollPendingAlerts({ payrollRuns });
    totalAmount = round2(hits.reduce((s, h) => s + Number(h.totalNetPay || 0), 0));
    criticalCount = hits.filter((h) => h.status === "draft").length;
    titleAr = `مسيرات رواتب بانتظار الاعتماد أو الصرف (${hits.length})`;
    titleEn = `Payroll Runs Pending Approval/Payment (${hits.length})`;
    summaryAr =
      hits.length > 0
        ? hits.slice(0, 3).map((h) => `${h.monthKey} (${h.status})`).join("، ")
        : "جميع مسيرات الرواتب مكتملة ومصروفة";
    summaryEn =
      hits.length > 0
        ? hits.slice(0, 3).map((h) => `${h.monthKey} (${h.status})`).join(", ")
        : "All payroll runs approved & disbursed";
  }

  return {
    watcherType,
    params: cfg,
    count: hits.length,
    totalAmount,
    maxShortfall,
    criticalCount,
    hits: hits.slice(0, 25),
    titleAr,
    titleEn,
    summaryAr,
    summaryEn,
    evaluatedAt: new Date().toISOString(),
  };
}

const SNAPSHOT_KEY_MAP = {
  bank_insufficient_funds: "bankShortfalls",
  supplier_payment_due_soon: "supplierDueSoon",
  supplier_payment_overdue: "supplierOverdue",
  client_payment_due_soon: "clientDueSoon",
  client_payment_overdue: "clientOverdue",
  stock_approaching_minimum: "stockApproachingMin",
  hr_documents_expiring: "hrDocuments",
  hr_insurance_expiring: "hrInsurance",
  hr_pending_leaves: "hrPendingLeaves",
  hr_payroll_pending: "hrPayrollPending",
};

/**
 * Computes and caches `system_config/smart_watchers_snapshot`, optionally dispatching
 * deduplicated in-app alerts + FCM push notifications for enabled watchers with hits.
 */
export async function refreshSmartWatchersSnapshot(
  db,
  { onlyTypes = null, triggerAlerts = false, forceAlerts = false } = {}
) {
  const cfgSnap = await db.collection("system_config").doc("notifications_config").get();
  const cfg = cfgSnap.exists ? cfgSnap.data() || {} : {};
  const overrides =
    cfg.eventRoutingOverrides && typeof cfg.eventRoutingOverrides === "object"
      ? cfg.eventRoutingOverrides
      : {};

  const todayStr = getCairoDateKey();
  const targetDefs = Array.isArray(onlyTypes) && onlyTypes.length > 0
    ? SMART_WATCHER_DEFINITIONS.filter((d) => onlyTypes.includes(d.watcherType))
    : SMART_WATCHER_DEFINITIONS;

  const snapRef = db.collection(SNAPSHOT_DOC[0]).doc(SNAPSHOT_DOC[1]);
  const patch = {
    dateKey: todayStr,
    updatedAt: FieldValue.serverTimestamp(),
    updatedAtIso: new Date().toISOString(),
  };

  const results = {};
  let dispatchedCount = 0;

  for (const def of targetDefs) {
    const ruleOverride = overrides[def.key] || {};
    const params = normalizeSmartWatcherParams(def.watcherType, ruleOverride.watcherParams || {});
    const res = await evaluateSmartWatcher(db, {
      watcherType: def.watcherType,
      params,
      todayStr,
    });
    const snapKey = SNAPSHOT_KEY_MAP[def.watcherType] || def.watcherType;
    patch[snapKey] = res;
    results[def.watcherType] = res;

    if (triggerAlerts && res.count > 0 && ruleOverride.enabled !== false) {
      const dedupeSuffix = def.watcherType === "bank_insufficient_funds"
        ? `${todayStr}_${res.hits.slice(0, 3).map((h) => h.txId || h.id).join("_").slice(0, 40)}`
        : todayStr;
      const docId = `smart_${def.key}_${dedupeSuffix}`.replace(/[^a-zA-Z0-9_-]/g, "_");
      const targetColl = def.kind === "action_required" ? "user_actions_queue" : "system_notifications";
      const alertRef = db.collection(targetColl).doc(docId);

      if (!forceAlerts) {
        const existing = await alertRef.get();
        if (existing.exists) continue;
      }

      const audience = await resolveWatcherAudience(db, def, ruleOverride);
      if (audience.targetUserIds.length === 0) continue;

      const payload = {
        id: docId,
        title: res.titleAr,
        titleEn: res.titleEn,
        message: res.summaryAr,
        messageEn: res.summaryEn,
        targetModule: def.targetModule,
        targetTab: def.targetTab,
        ...(def.subTab ? { subTab: def.subTab } : {}),
        highlightId: res.hits[0]?.id || "",
        docNumber: `${res.count} alert(s)`,
        targetUserId: audience.targetUserIds[0] || null,
        targetUserIds: audience.targetUserIds,
        targetDepartmentIds: audience.targetDepartmentIds,
        targetRoles: [],
        includeGeneralAdmins: audience.includeGeneralAdmins,
        createdBy: "system",
        createdByName: "Smart Watcher",
        createdAt: FieldValue.serverTimestamp(),
        metadata: {
          watcherType: def.watcherType,
          count: res.count,
          totalAmount: res.totalAmount,
          maxShortfall: res.maxShortfall,
          criticalCount: res.criticalCount,
        },
      };

      if (def.kind === "action_required") {
        await alertRef.set({
          ...payload,
          actionType: def.key,
          docId,
          status: "pending",
          completedBy: null,
          completedByName: null,
          completedAt: null,
          resolutionNote: null,
        });
      } else {
        await alertRef.set({
          ...payload,
          type: def.key,
          readBy: [],
        });
      }

      await sendFcmPushToUsers(db, {
        targetUserIds: audience.targetUserIds,
        includeGeneralAdmins: false,
        title: res.titleAr,
        body: res.summaryAr,
        targetModule: def.targetModule,
        targetTab: def.targetTab,
        subTab: def.subTab || "",
        highlightId: res.hits[0]?.id || "",
        actionType: def.key,
        priority: def.kind === "action_required" ? "high" : "normal",
      });
      dispatchedCount += 1;
    }
  }

  await snapRef.set(patch, { merge: true });
  return { results, dispatchedCount, updatedAtIso: patch.updatedAtIso, dateKey: todayStr };
}

/**
 * Authenticated callable to refresh `system_config/smart_watchers_snapshot` on demand
 * from the Landing Page Watchers Dashboard (20s cooldown unless General Admin passes force=true).
 */
export const systemRefreshSmartWatchers = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const db = getFirestore();
    const caller = await assertErpCaller(request, db);
    const isAdmin = Boolean(caller?.isGeneralAdmin || caller?.role === "general_admin");
    const force = Boolean(request.data?.force && isAdmin);

    const snapRef = db.collection(SNAPSHOT_DOC[0]).doc(SNAPSHOT_DOC[1]);
    const existing = await snapRef.get();
    const lastMs = existing.exists ? Number(existing.data()?.lastManualRefreshMs || 0) : 0;

    if (!force && lastMs > 0 && Date.now() - lastMs < MANUAL_REFRESH_COOLDOWN_MS) {
      return {
        cached: true,
        snapshot: existing.data() || {},
      };
    }

    const out = await refreshSmartWatchersSnapshot(db, { triggerAlerts: false });
    await snapRef.set({ lastManualRefreshMs: Date.now() }, { merge: true });
    const freshSnap = await snapRef.get();
    return {
      cached: false,
      snapshot: freshSnap.exists ? freshSnap.data() || {} : out.results,
    };
  }
);

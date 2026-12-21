/**
 * Firebase Quota & Cloud Monitoring Telemetry Engine
 * - Queries Google Cloud Monitoring v3 API directly using Admin SDK default credentials
 * - Aligns daily and month-to-date quota windows to Midnight Pacific Time (America/Los_Angeles)
 *   to closely match the Firebase Console quota reset schedule
 * - Computes Peak Free-Tier Utilization %, Baseline USD Blaze overages, and per-task ERP insights
 * - Caches payloads for 30 minutes (in-memory + _system_telemetry/firebase_quota_cache)
 * - Strictly restricted to authenticated General Admin callers (`caller.isGeneralAdmin === true`)
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { assertErpCaller } from "../shared/serverAuthAndAudit.js";

const QUOTA_REGION = "me-central1";
const MONITORING_BASE = "https://monitoring.googleapis.com/v3";
const CACHE_COLLECTION = "_system_telemetry";
const CACHE_DOC_ID = "firebase_quota_cache";
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FORCE_REFRESH_COOLDOWN_MS = 15 * 1000;

export const FREE_TIER_LIMITS = {
  firestoreReadsDaily: 50_000,
  firestoreWritesDaily: 20_000,
  firestoreDeletesDaily: 20_000,
  functionsInvocationsMonthly: 2_000_000,
  hostingEgressBytesMonthly: 10 * 1024 * 1024 * 1024, // 10 GiB
};

// Standard published Blaze baseline unit rates (USD).
// Regional Middle East locations (me-central2 / me-central1) may have modest regional premiums above US baseline.
export const BLAZE_BASELINE_RATES = {
  firestoreReadPer100k: 0.06,
  firestoreWritePer100k: 0.18,
  firestoreDeletePer100k: 0.02,
  functionsInvocationPer1M: 0.4,
  hostingEgressPerGb: 0.15,
};

const ERP_FUNCTION_CATALOG = {
  // Scheduled & System Jobs
  scheduledSystemRestoreSnapshot: {
    category: "scheduled",
    labelEn: "Automated System Restore Snapshots",
    labelAr: "النسخ الاحتياطي التلقائي المجدول",
  },
  scheduledAggregatesRollup: {
    category: "scheduled",
    labelEn: "Scheduled Aggregates & KPI Rollup",
    labelAr: "تجميع الأرصدة والمؤشرات المجدول",
  },
  scheduledEtaSyncAndArchive: {
    category: "eta",
    labelEn: "Scheduled ETA Portal Sync & PDF Archive",
    labelAr: "مزامنة وأرشفة الفاتورة الإلكترونية المجدولة",
  },
  scheduledReconcilePendingDispatchStock: {
    category: "sales",
    labelEn: "Scheduled Pending Dispatch Stock Reconciliation",
    labelAr: "تسوية عجز أرصدة أذون الصرف المجدولة",
  },
  aggregatesRebuildAll: {
    category: "scheduled",
    labelEn: "Full Aggregates Rebuild",
    labelAr: "إعادة بناء تجميعات النظام بالكامل",
  },
  systemSoftDeleteDocument: {
    category: "system",
    labelEn: "System Safe Soft-Delete",
    labelAr: "الحذف الآمن للسجلات",
  },
  systemGetFirebaseQuota: {
    category: "system",
    labelEn: "Firebase Quota Monitor Sync",
    labelAr: "تحديث مراقب حصة Firebase",
  },
  systemExecuteFactoryReset: {
    category: "system",
    labelEn: "Server-Side Factory Reset",
    labelAr: "إعادة ضبط المصنع من الخادم",
  },

  // Sales, Dispatch & ETA E-Invoicing
  salesConfirmTruckDispatch: {
    category: "sales",
    labelEn: "Truck Dispatch Confirmation",
    labelAr: "اعتماد تحميل وصرف الشاحنات",
  },
  salesRequestDispatchExceptionApproval: {
    category: "sales",
    labelEn: "Dispatch Exception Request",
    labelAr: "طلب استثناء صرف شاحنة",
  },
  salesResolveDispatchExceptionApproval: {
    category: "sales",
    labelEn: "Dispatch Exception Approval",
    labelAr: "اعتماد/رفض استثناء الصرف",
  },
  salesAssignDeferredPallets: {
    category: "sales",
    labelEn: "Deferred Pallet Assignment",
    labelAr: "تخصيص باليتات الصرف المؤجلة",
  },
  salesReconcilePendingDispatchStock: {
    category: "sales",
    labelEn: "Manual Pending Dispatch Reconciliation",
    labelAr: "تسوية أذون الصرف المعلقة يدوياً",
  },
  salesSubmitReturnStep: {
    category: "sales",
    labelEn: "Truck Return Step Submission",
    labelAr: "تسجيل خطوة مرتجع الشاحنة",
  },
  salesFinalizeReturnHandshake: {
    category: "sales",
    labelEn: "Truck Return Handshake Finalization",
    labelAr: "إغلاق واعتماد مرتجع الشاحنة",
  },
  salesMintPrintDocNumber: {
    category: "sales",
    labelEn: "Dispatch Print Serial Minting",
    labelAr: "إصدار رقم طباعة إذن صرف",
  },
  salesCommitPrintedDocument: {
    category: "sales",
    labelEn: "Commit Printed Dispatch Document",
    labelAr: "تثبيت مستند الصرف المطبوع",
  },
  salesCommitInvoiceDocument: {
    category: "sales",
    labelEn: "Sales Invoice Creation / Commit",
    labelAr: "إصدار وتثبيت فاتورة بيع",
  },
  salesVoidInvoiceDocument: {
    category: "sales",
    labelEn: "Sales Invoice Void",
    labelAr: "إلغاء فاتورة بيع",
  },
  salesRecordInvoiceOutputEvent: {
    category: "sales",
    labelEn: "Invoice Print / Export Logging",
    labelAr: "تسجيل طباعة/تصدير فاتورة",
  },
  salesUpdateInvoiceSerialAndDate: {
    category: "sales",
    labelEn: "Invoice Serial & Date Adjustment",
    labelAr: "تعديل مسلسل/تاريخ فاتورة",
  },
  salesSyncOrderDeliveryGl: {
    category: "sales",
    labelEn: "Order Delivery GL Posting",
    labelAr: "ترحيل قيد تسليم أمر البيع",
  },
  salesBackfillDeliveredInvoicesGl: {
    category: "sales",
    labelEn: "Delivered Invoices GL Backfill",
    labelAr: "استكمال قيود الفواتير المسلمة",
  },
  salesGetEtaClockStatus: {
    category: "eta",
    labelEn: "ETA Portal Clock Status Check",
    labelAr: "فحص تزامن ساعة منظومة الضرائب",
  },
  salesSaveEtaCredentials: {
    category: "eta",
    labelEn: "Save ETA Integration Credentials",
    labelAr: "حفظ بيانات ربط الضرائب (ETA)",
  },
  salesSwitchEtaEnvironment: {
    category: "eta",
    labelEn: "Switch ETA Environment",
    labelAr: "تبديل بيئة منظومة الضرائب",
  },
  salesTestEtaConnection: {
    category: "eta",
    labelEn: "Test ETA Portal Connection",
    labelAr: "اختبار الاتصال بمنظومة الضرائب",
  },
  salesSubmitInvoiceToEta: {
    category: "eta",
    labelEn: "Submit E-Invoice to ETA",
    labelAr: "إرسال فاتورة لمنظومة الضرائب",
  },
  salesSyncEtaDocuments: {
    category: "eta",
    labelEn: "Sync ETA Document Statuses",
    labelAr: "مزامنة حالات فواتير الضرائب",
  },
  salesVerifyEtaCodes: {
    category: "eta",
    labelEn: "Verify ETA Item Codes",
    labelAr: "التحقق من أكواد الضرائب للأصناف",
  },
  salesArchiveEtaPdf: {
    category: "eta",
    labelEn: "Archive ETA Signed PDF",
    labelAr: "أرشفة PDF الفاتورة الإلكترونية",
  },

  // Inventory & Production
  inventoryPostGoodsReceiptOrReturn: {
    category: "inventory",
    labelEn: "Goods Receipt / Return Posting",
    labelAr: "ترحيل إذن استلام / مرتجع خامات",
  },
  inventoryReverseGoodsReceipt: {
    category: "inventory",
    labelEn: "Reverse Goods Receipt",
    labelAr: "عكس إذن استلام خامات",
  },
  inventoryCreateStockTransfer: {
    category: "inventory",
    labelEn: "Create Warehouse Transfer",
    labelAr: "إنشاء تحويل مخزني",
  },
  inventoryRespondStockTransfer: {
    category: "inventory",
    labelEn: "Accept / Reject Warehouse Transfer",
    labelAr: "اعتماد/رفض تحويل مخزني",
  },
  inventoryExecuteFloorCleanout: {
    category: "inventory",
    labelEn: "Production Floor Cleanout",
    labelAr: "تصفية/جرد أرضية الإنتاج",
  },
  inventoryPostDirectStockAdjustment: {
    category: "inventory",
    labelEn: "Direct Stock Adjustment",
    labelAr: "تسوية رصيد مخزني مباشرة",
  },
  inventoryApproveStockCountLines: {
    category: "inventory",
    labelEn: "Approve Stock Count Variances",
    labelAr: "اعتماد فروق الجرد المخزني",
  },
  inventoryPostSparePartsConsumption: {
    category: "inventory",
    labelEn: "Spare Parts Consumption Posting",
    labelAr: "صرف قطع غيار صيانة",
  },
  inventoryCancelSparePartsConsumption: {
    category: "inventory",
    labelEn: "Cancel Spare Parts Consumption",
    labelAr: "إلغاء صرف قطع غيار",
  },
  inventoryAcceptFgTransfer: {
    category: "inventory",
    labelEn: "Accept FG Warehouse Transfer",
    labelAr: "استلام تحويل منتج تام",
  },
  inventoryRegisterWorkOrderPallet: {
    category: "inventory",
    labelEn: "Register Production Work-Order Pallet",
    labelAr: "تسجيل باليتة أمر تشغيل",
  },
  inventoryReverseWorkOrderPallet: {
    category: "inventory",
    labelEn: "Reverse Work-Order Pallet",
    labelAr: "إلغاء باليتة أمر تشغيل",
  },
  inventorySaveFgDailyStocktake: {
    category: "inventory",
    labelEn: "Save FG Daily Stocktake",
    labelAr: "حفظ جرد المنتج التام اليومي",
  },
  inventoryApproveFgDailyStocktake: {
    category: "inventory",
    labelEn: "Approve FG Daily Stocktake",
    labelAr: "اعتماد جرد المنتج التام اليومي",
  },
  inventoryReopenFgDailyStocktake: {
    category: "inventory",
    labelEn: "Reopen FG Daily Stocktake",
    labelAr: "إعادة فتح جرد المنتج التام",
  },
  inventoryToggleFgStocktakeUnlock: {
    category: "inventory",
    labelEn: "Toggle FG Stocktake Lock",
    labelAr: "فتح/قفل جرد المنتج التام",
  },

  // Finance & Treasury
  financePostCashVoucher: {
    category: "finance",
    labelEn: "Post Cash Safe Voucher",
    labelAr: "ترحيل إذن خزينة نقدية",
  },
  financeApproveCashVoucher: {
    category: "finance",
    labelEn: "Approve Cash Voucher",
    labelAr: "اعتماد إذن خزينة",
  },
  financeRejectCashVoucher: {
    category: "finance",
    labelEn: "Reject Cash Voucher",
    labelAr: "رفض إذن خزينة",
  },
  financeReverseCashVoucher: {
    category: "finance",
    labelEn: "Reverse Cash Voucher",
    labelAr: "عكس إذن خزينة",
  },
  financeUpdateCashVoucher: {
    category: "finance",
    labelEn: "Update Cash Voucher Metadata",
    labelAr: "تحديث بيانات إذن خزينة",
  },
  financeInitiateInterSafeTransfer: {
    category: "finance",
    labelEn: "Initiate Inter-Safe Transfer",
    labelAr: "بدء تحويل بين الخزائن",
  },
  financeConfirmInterSafeTransfer: {
    category: "finance",
    labelEn: "Confirm Inter-Safe Transfer",
    labelAr: "استلام تحويل بين الخزائن",
  },
  financeRejectInterSafeTransfer: {
    category: "finance",
    labelEn: "Reject Inter-Safe Transfer",
    labelAr: "رفض تحويل بين الخزائن",
  },
  financeExecuteChangeExchange: {
    category: "finance",
    labelEn: "Safe Change / Fakka Exchange",
    labelAr: "تبديل فكة الخزينة",
  },
  financeExecuteSafeCountAudit: {
    category: "finance",
    labelEn: "Safe Physical Cash Count Audit",
    labelAr: "جرد الخزينة الفعلي",
  },
  financePostManualJournalEntry: {
    category: "finance",
    labelEn: "Post Manual Journal Entry",
    labelAr: "ترحيل قيد يومية يدوي",
  },
  financeReverseJournalEntry: {
    category: "finance",
    labelEn: "Reverse Journal Entry",
    labelAr: "عكس قيد يومية",
  },
  financePostBankTransaction: {
    category: "finance",
    labelEn: "Post Bank Transaction",
    labelAr: "ترحيل حركة بنكية",
  },
  financeUpdateBankTransaction: {
    category: "finance",
    labelEn: "Update Bank Transaction",
    labelAr: "تحديث حركة بنكية",
  },
  financeToggleBankTxRevised: {
    category: "finance",
    labelEn: "Toggle Bank Tx Review Flag",
    labelAr: "تغيير حالة مراجعة حركة بنكية",
  },
  financeReverseBankTransaction: {
    category: "finance",
    labelEn: "Reverse Bank Transaction",
    labelAr: "عكس حركة بنكية",
  },
  financeSaveGlobalBankOrdering: {
    category: "finance",
    labelEn: "Save Global Bank Priority Order",
    labelAr: "حفظ أولوية وترتيب الحسابات البنكية",
  },
  financePostLoanInstallment: {
    category: "finance",
    labelEn: "Post Loan Installment (Split GL)",
    labelAr: "ترحيل سداد قسط قرض",
  },
  financePostOverdraftCharges: {
    category: "finance",
    labelEn: "Post Overdraft Interest & Fees",
    labelAr: "ترحيل فوائد وعمولات الجاري المدين",
  },
  financeGetAiNavConfigStatus: {
    category: "finance",
    labelEn: "Inspect AI NAV Provider Status",
    labelAr: "فحص حالة مزود ذكاء أسعار الوثائق",
  },
  financeSaveAiNavConfig: {
    category: "finance",
    labelEn: "Save AI NAV Provider Secret",
    labelAr: "حفظ إعدادات مزود أسعار الوثائق",
  },
  financeFetchInvestmentFundNav: {
    category: "finance",
    labelEn: "Manual Investment Fund NAV Fetch",
    labelAr: "جلب سعر وثيقة الصندوق يدوياً",
  },
  scheduledFetchInvestmentNavs: {
    category: "scheduled",
    labelEn: "11:00 AM Cairo Daily Fund NAV Lookup",
    labelAr: "جلب أسعار صناديق الاستثمار 11 صباحاً",
  },
  financeApplyInvestmentNavUpdate: {
    category: "finance",
    labelEn: "Confirm & Post Daily Fund NAV / Trade",
    labelAr: "اعتماد وتحديث حركة العائد اليومي للصندوق",
  },
  financeReleaseDuesBatchPayment: {
    category: "finance",
    labelEn: "Release Supplier Dues Batch",
    labelAr: "صرف دفعة مستحقات موردين",
  },
  financeIssueWhtNote: {
    category: "finance",
    labelEn: "Issue WHT Tax Certificate",
    labelAr: "إصدار إشعار خصم ضريبي (WHT)",
  },
  financeAllocateSupplierPaymentsToDues: {
    category: "finance",
    labelEn: "Allocate Supplier Payments to Dues",
    labelAr: "تخصيص دفعات الموردين على المستحقات",
  },
  financeReverseSupplierPaymentAllocation: {
    category: "finance",
    labelEn: "Reverse Supplier Payment Allocation",
    labelAr: "عكس تخصيص دفعات مورد",
  },
  financePrepareClientCollectionVoucher: {
    category: "finance",
    labelEn: "Prepare Client Collection Voucher",
    labelAr: "إعداد إذن تحصيل عميل لمتابعة المستحقات",
  },
  financeCancelPreparedDuesVoucher: {
    category: "finance",
    labelEn: "Cancel Prepared Dues Voucher",
    labelAr: "إلغاء إذن سداد/تحصيل مُجهز",
  },
  financeSyncOpeningFgInventoryGl: {
    category: "finance",
    labelEn: "Sync Opening FG Inventory GL",
    labelAr: "ترحيل أرصدة افتتاحية منتج تام للقيود",
  },
  financeSyncOpeningTreasuryGl: {
    category: "finance",
    labelEn: "Sync Opening Treasury GL",
    labelAr: "ترحيل أرصدة افتتاحية الخزائن والبنوك للقيود",
  },
  financeApplyClientAdvanceToInvoices: {
    category: "finance",
    labelEn: "Apply Client Advance to Invoices",
    labelAr: "تسوية دفعة مقدمة على فواتير عميل",
  },
  financeReverseClientAdvanceSettlement: {
    category: "finance",
    labelEn: "Reverse Client Advance Settlement",
    labelAr: "عكس تسوية دفعة مقدمة",
  },
  financeApplyClientManyToManySettlement: {
    category: "finance",
    labelEn: "Client Many-to-Many Settlement",
    labelAr: "تسوية مجمعة لحسابات عميل",
  },
  financeReverseClientManyToManySettlement: {
    category: "finance",
    labelEn: "Reverse Client Settlement",
    labelAr: "عكس تسوية حسابات عميل",
  },

  // Auth & Communications
  claimUserClaimsOnLogin: {
    category: "auth",
    labelEn: "User Login & Claims Verification",
    labelAr: "التحقق من صلاحيات دخول المستخدم",
  },
  syncErpUserClaims: {
    category: "auth",
    labelEn: "Sync User Permissions & Claims",
    labelAr: "مزامنة صلاحيات المستخدمين",
  },
  createEmployeeAuthAccount: {
    category: "auth",
    labelEn: "Create Employee Login Account",
    labelAr: "إنشاء حساب دخول موظف",
  },
  prepareErpPasswordReset: {
    category: "auth",
    labelEn: "Password Reset Email Delivery",
    labelAr: "إرسال رابط إعادة تعيين كلمة المرور",
  },
  getSmtpConfigStatus: {
    category: "auth",
    labelEn: "Check SMTP Mailer Status",
    labelAr: "فحص حالة إعدادات البريد",
  },
  saveSmtpConfig: {
    category: "auth",
    labelEn: "Save SMTP Configuration",
    labelAr: "حفظ إعدادات البريد الإلكتروني",
  },
  sendTestSmtpEmail: {
    category: "auth",
    labelEn: "Send Test SMTP Email",
    labelAr: "إرسال بريد اختباري",
  },
};

const CATEGORY_LABELS = {
  scheduled: { labelEn: "Scheduled Jobs & Backups", labelAr: "المهام المجدولة والنسخ الاحتياطي" },
  sales: { labelEn: "Sales, Dispatch & Invoicing", labelAr: "المبيعات والشحن والفواتير" },
  eta: { labelEn: "ETA E-Invoicing Portal", labelAr: "منظومة الضرائب الإلكترونية" },
  inventory: { labelEn: "Inventory & Production", labelAr: "المخازن والإنتاج" },
  finance: { labelEn: "Finance, Safes & Accounting", labelAr: "المالية والخزائن والقيود" },
  auth: { labelEn: "Authentication & Emails", labelAr: "الدخول والصلاحيات والبريد" },
  system: { labelEn: "System & Diagnostics", labelAr: "النظام والتشخيص" },
};

const NORMALIZED_FUNCTION_MAP = new Map(
  Object.keys(ERP_FUNCTION_CATALOG).map((fnName) => [
    fnName.toLowerCase().replace(/[^a-z0-9]/g, ""),
    fnName,
  ])
);

let warmMemoryCache = null;

function resolveProjectId() {
  return (
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    getApp()?.options?.projectId ||
    "al-tawoos-erp"
  );
}

/**
 * Returns parts in a given IANA timezone and computes exact UTC timestamp for local wall-clock time.
 */
function getZonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  if (parts.hour === 24) parts.hour = 0;
  return parts;
}

function zonedWallClockToUtcDate(year, month, day, hour = 0, minute = 0, second = 0, timeZone = "America/Los_Angeles") {
  // Initial guess in UTC, then adjust iteratively by comparing formatted wall-clock in target timeZone (handles PST/PDT transitions).
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 3; i += 1) {
    const actual = getZonedParts(new Date(utcMs), timeZone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const desiredAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    const diff = desiredAsUtc - actualAsUtc;
    if (diff === 0) break;
    utcMs += diff;
  }
  return new Date(utcMs);
}

export function getPacificQuotaWindows(nowMs = Date.now()) {
  const now = new Date(nowMs);
  const ptNow = getZonedParts(now, "America/Los_Angeles");
  const todayStart = zonedWallClockToUtcDate(ptNow.year, ptNow.month, ptNow.day, 0, 0, 0, "America/Los_Angeles");
  const monthStart = zonedWallClockToUtcDate(ptNow.year, ptNow.month, 1, 0, 0, 0, "America/Los_Angeles");
  const pad = (n) => String(n).padStart(2, "0");

  return {
    nowIso: now.toISOString(),
    todayStartIso: todayStart.toISOString(),
    monthStartIso: monthStart.toISOString(),
    ptDateKey: `${ptNow.year}-${pad(ptNow.month)}-${pad(ptNow.day)}`,
    ptMonthKey: `${ptNow.year}-${pad(ptNow.month)}`,
    activeConnectionStartIso: new Date(nowMs - 60 * 60 * 1000).toISOString(),
  };
}

function getPacificDateKeyFromIso(isoStr) {
  const parts = getZonedParts(new Date(isoStr), "America/Los_Angeles");
  const pad = (n) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function readNumericPointValue(valObj) {
  if (!valObj) return 0;
  if (valObj.int64Value !== undefined) return Number(valObj.int64Value) || 0;
  if (valObj.doubleValue !== undefined) return Number(valObj.doubleValue) || 0;
  return 0;
}

async function fetchTimeSeriesList(projectId, accessToken, params) {
  const allSeries = [];
  let pageToken = "";

  do {
    const qs = new URLSearchParams();
    qs.set("filter", params.filter);
    qs.set("interval.startTime", params.startTime);
    qs.set("interval.endTime", params.endTime);
    if (params.alignmentPeriod) qs.set("aggregation.alignmentPeriod", params.alignmentPeriod);
    if (params.perSeriesAligner) qs.set("aggregation.perSeriesAligner", params.perSeriesAligner);
    if (params.crossSeriesReducer) qs.set("aggregation.crossSeriesReducer", params.crossSeriesReducer);
    if (Array.isArray(params.groupByFields)) {
      params.groupByFields.forEach((f) => qs.append("aggregation.groupByFields", f));
    }
    qs.set("view", params.view || "FULL");
    qs.set("pageSize", "1000");
    if (pageToken) qs.set("pageToken", pageToken);

    const url = `${MONITORING_BASE}/projects/${encodeURIComponent(projectId)}/timeSeries?${qs.toString()}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      let bodyText = "";
      try {
        bodyText = await res.text();
      } catch {
        bodyText = res.statusText;
      }
      const err = new Error(`Cloud Monitoring API HTTP ${res.status}: ${bodyText}`);
      err.httpStatus = res.status;
      err.rawBody = bodyText;
      throw err;
    }

    const json = await res.json();
    if (Array.isArray(json.timeSeries)) {
      allSeries.push(...json.timeSeries);
    }
    pageToken = json.nextPageToken || "";
  } while (pageToken);

  return allSeries;
}

async function safeOptionalTimeSeries(projectId, accessToken, params) {
  try {
    return { ok: true, series: await fetchTimeSeriesList(projectId, accessToken, params) };
  } catch (err) {
    // Propagate project-wide auth / disabled-API failures so the admin sees setup instructions
    if (err.httpStatus === 403 || err.httpStatus === 401) {
      throw err;
    }
    return { ok: false, series: [], warning: err.message };
  }
}

function sumTimeSeriesPoints(seriesList = []) {
  let total = 0;
  for (const s of seriesList) {
    for (const pt of s.points || []) {
      total += readNumericPointValue(pt.value);
    }
  }
  return Math.round(total);
}

function maxLatestPoint(seriesList = []) {
  let latestMs = 0;
  let latestVal = 0;
  let peakVal = 0;
  for (const s of seriesList) {
    for (const pt of s.points || []) {
      const v = readNumericPointValue(pt.value);
      if (v > peakVal) peakVal = v;
      const endMs = Date.parse(pt.interval?.endTime || "");
      if (endMs >= latestMs) {
        latestMs = endMs;
        latestVal = v;
      }
    }
  }
  return { latest: Math.round(latestVal), peak1h: Math.round(peakVal) };
}

/**
 * Groups Cloud Monitoring hourly points by America/Los_Angeles calendar day so daily
 * free-tier allowances are deducted per Pacific day rather than once per month.
 */
function computeDailyBucketOverage(seriesList = [], dailyFreeLimit, ratePer100k) {
  const byPtDay = new Map();
  for (const s of seriesList) {
    for (const pt of s.points || []) {
      const endIso = pt.interval?.endTime || pt.interval?.startTime;
      if (!endIso) continue;
      // Subtract 1ms from endTime so a bucket ending exactly at 00:00 PT belongs to the prior hour's PT day
      const ptDay = getPacificDateKeyFromIso(new Date(Date.parse(endIso) - 1).toISOString());
      const val = readNumericPointValue(pt.value);
      byPtDay.set(ptDay, (byPtDay.get(ptDay) || 0) + val);
    }
  }

  let totalOps = 0;
  let billableOps = 0;
  for (const dayTotal of byPtDay.values()) {
    const rounded = Math.round(dayTotal);
    totalOps += rounded;
    if (rounded > dailyFreeLimit) {
      billableOps += rounded - dailyFreeLimit;
    }
  }

  return {
    mtdTotal: Math.round(totalOps),
    mtdBillableOps: Math.round(billableOps),
    mtdEstimatedUsd: Number(((billableOps / 100_000) * ratePer100k).toFixed(4)),
    daysObserved: byPtDay.size,
  };
}

function resolveCanonicalFunctionKey(rawName = "") {
  const cleaned = String(rawName || "").trim();
  if (!cleaned) return "unknown";
  if (ERP_FUNCTION_CATALOG[cleaned]) return cleaned;
  const normalized = cleaned.toLowerCase().replace(/[^a-z0-9]/g, "");
  return NORMALIZED_FUNCTION_MAP.get(normalized) || cleaned;
}

function aggregateFunctionExecutions(cfSeries = [], runSeries = []) {
  // Build map keyed by canonical function name -> { invocations, errors, source }
  // Prefer cloudfunctions metric when present for a function, fallback to run.googleapis.com
  // for Gen-2 services that only emit Cloud Run request metrics.
  const cfMap = new Map();
  for (const s of cfSeries) {
    const rawFn = s.resource?.labels?.function_name || "unknown";
    const key = resolveCanonicalFunctionKey(rawFn);
    const status = String(s.metric?.labels?.status || "ok").toLowerCase();
    const count = (s.points || []).reduce((acc, p) => acc + readNumericPointValue(p.value), 0);
    const entry = cfMap.get(key) || { invocations: 0, errors: 0 };
    entry.invocations += count;
    if (status !== "ok") entry.errors += count;
    cfMap.set(key, entry);
  }

  const runMap = new Map();
  for (const s of runSeries) {
    const rawSvc = s.resource?.labels?.service_name || "unknown";
    const key = resolveCanonicalFunctionKey(rawSvc);
    const codeClass = String(s.metric?.labels?.response_code_class || "2xx").toLowerCase();
    const count = (s.points || []).reduce((acc, p) => acc + readNumericPointValue(p.value), 0);
    const entry = runMap.get(key) || { invocations: 0, errors: 0 };
    entry.invocations += count;
    if (codeClass === "5xx" || codeClass === "4xx") entry.errors += count;
    runMap.set(key, entry);
  }

  const allKeys = new Set([...cfMap.keys(), ...runMap.keys()]);
  const merged = new Map();
  for (const key of allKeys) {
    const cf = cfMap.get(key);
    const run = runMap.get(key);
    // Avoid double-counting Gen-2 functions if both metrics exist for the same service
    const chosen = cf && cf.invocations > 0 ? cf : run || { invocations: 0, errors: 0 };
    if (chosen.invocations <= 0 && chosen.errors <= 0) continue;
    merged.set(key, {
      invocations: Math.round(chosen.invocations),
      errors: Math.round(chosen.errors),
    });
  }
  return merged;
}

function buildRankedTaskInsights(todayFnMap, mtdFnMap) {
  const allKeys = new Set([...todayFnMap.keys(), ...mtdFnMap.keys()]);
  const totalToday = Array.from(todayFnMap.values()).reduce((s, v) => s + v.invocations, 0);
  const totalMtd = Array.from(mtdFnMap.values()).reduce((s, v) => s + v.invocations, 0);

  const tasks = [];
  const categoryTotals = new Map();

  for (const key of allKeys) {
    const meta = ERP_FUNCTION_CATALOG[key] || {
      category: "system",
      labelEn: key,
      labelAr: key,
    };
    const todayStats = todayFnMap.get(key) || { invocations: 0, errors: 0 };
    const mtdStats = mtdFnMap.get(key) || { invocations: 0, errors: 0 };

    tasks.push({
      functionName: key,
      category: meta.category,
      categoryLabelEn: CATEGORY_LABELS[meta.category]?.labelEn || "System",
      categoryLabelAr: CATEGORY_LABELS[meta.category]?.labelAr || "النظام",
      labelEn: meta.labelEn,
      labelAr: meta.labelAr,
      todayInvocations: todayStats.invocations,
      todayErrors: todayStats.errors,
      mtdInvocations: mtdStats.invocations,
      mtdErrors: mtdStats.errors,
      todaySharePct: totalToday > 0 ? Number(((todayStats.invocations / totalToday) * 100).toFixed(1)) : 0,
      mtdSharePct: totalMtd > 0 ? Number(((mtdStats.invocations / totalMtd) * 100).toFixed(1)) : 0,
    });

    const catEntry = categoryTotals.get(meta.category) || {
      category: meta.category,
      labelEn: CATEGORY_LABELS[meta.category]?.labelEn || "System",
      labelAr: CATEGORY_LABELS[meta.category]?.labelAr || "النظام",
      todayInvocations: 0,
      mtdInvocations: 0,
      mtdErrors: 0,
    };
    catEntry.todayInvocations += todayStats.invocations;
    catEntry.mtdInvocations += mtdStats.invocations;
    catEntry.mtdErrors += mtdStats.errors;
    categoryTotals.set(meta.category, catEntry);
  }

  tasks.sort((a, b) => b.mtdInvocations - a.mtdInvocations || b.todayInvocations - a.todayInvocations);

  const categories = Array.from(categoryTotals.values())
    .map((c) => ({
      ...c,
      mtdSharePct: totalMtd > 0 ? Number(((c.mtdInvocations / totalMtd) * 100).toFixed(1)) : 0,
      todaySharePct: totalToday > 0 ? Number(((c.todayInvocations / totalToday) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.mtdInvocations - a.mtdInvocations);

  return {
    totalTodayInvocations: totalToday,
    totalMtdInvocations: totalMtd,
    topTasks: tasks.slice(0, 20),
    categories,
  };
}

function classifyMonitoringError(err, projectId) {
  const msg = String(err?.rawBody || err?.message || "");
  const lower = msg.toLowerCase();
  if (lower.includes("has not been used in project") || lower.includes("it is disabled")) {
    return {
      ok: false,
      errorCode: "MONITORING_API_DISABLED",
      projectId,
      messageEn: "Google Cloud Monitoring API (monitoring.googleapis.com) is not enabled on this project yet.",
      messageAr: "واجهة Google Cloud Monitoring API غير مفعلة بعد على هذا المشروع.",
      setupUrl: `https://console.cloud.google.com/apis/library/monitoring.googleapis.com?project=${projectId}`,
    };
  }
  if (err?.httpStatus === 403 || lower.includes("permission_denied") || lower.includes("permission")) {
    return {
      ok: false,
      errorCode: "IAM_PERMISSION_DENIED",
      projectId,
      messageEn: "The Cloud Functions runtime service account needs the 'Monitoring Viewer' (roles/monitoring.viewer) IAM role to read quota telemetry.",
      messageAr: "حساب خدمة Cloud Functions يحتاج إلى صلاحية Monitoring Viewer (roles/monitoring.viewer) لقراءة إحصائيات الاستهلاك.",
      setupUrl: `https://console.cloud.google.com/iam-admin/iam?project=${projectId}`,
      requiredRole: "roles/monitoring.viewer",
    };
  }
  return {
    ok: false,
    errorCode: "MONITORING_FETCH_FAILED",
    projectId,
    messageEn: msg || "Failed to retrieve Cloud Monitoring metrics.",
    messageAr: msg || "تعذر جلب إحصائيات الاستهلاك من Google Cloud Monitoring.",
  };
}

async function fetchLiveQuotaSnapshot(projectId) {
  const cred = applicationDefault();
  const tokenObj = await cred.getAccessToken();
  const accessToken = tokenObj?.access_token;
  if (!accessToken) {
    throw new Error("Could not acquire Google Cloud access token from applicationDefault().");
  }

  const windows = getPacificQuotaWindows(Date.now());

  const [
    readsTodayRes,
    writesTodayRes,
    deletesTodayRes,
    readsMtdRes,
    writesMtdRes,
    deletesMtdRes,
    activeConnRes,
    cfTodayRes,
    cfMtdRes,
    runTodayRes,
    runMtdRes,
    hostingTodayRes,
    hostingMtdRes,
  ] = await Promise.all([
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/read_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/write_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/delete_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/read_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/write_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/document/delete_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firestore.googleapis.com/network/active_connections"',
      startTime: windows.activeConnectionStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "300s",
      perSeriesAligner: "ALIGN_MAX",
      crossSeriesReducer: "REDUCE_MAX",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="cloudfunctions.googleapis.com/function/execution_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
      groupByFields: ["resource.labels.function_name", "metric.labels.status"],
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="cloudfunctions.googleapis.com/function/execution_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "86400s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
      groupByFields: ["resource.labels.function_name", "metric.labels.status"],
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="run.googleapis.com/request_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
      groupByFields: ["resource.labels.service_name", "metric.labels.response_code_class"],
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="run.googleapis.com/request_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "86400s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
      groupByFields: ["resource.labels.service_name", "metric.labels.response_code_class"],
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firebasehosting.googleapis.com/network/sent_bytes_count"',
      startTime: windows.todayStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "3600s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
    safeOptionalTimeSeries(projectId, accessToken, {
      filter: 'metric.type="firebasehosting.googleapis.com/network/sent_bytes_count"',
      startTime: windows.monthStartIso,
      endTime: windows.nowIso,
      alignmentPeriod: "86400s",
      perSeriesAligner: "ALIGN_SUM",
      crossSeriesReducer: "REDUCE_SUM",
    }),
  ]);

  const readsToday = sumTimeSeriesPoints(readsTodayRes.series);
  const writesToday = sumTimeSeriesPoints(writesTodayRes.series);
  const deletesToday = sumTimeSeriesPoints(deletesTodayRes.series);

  const readsMtdStats = computeDailyBucketOverage(
    readsMtdRes.series,
    FREE_TIER_LIMITS.firestoreReadsDaily,
    BLAZE_BASELINE_RATES.firestoreReadPer100k
  );
  const writesMtdStats = computeDailyBucketOverage(
    writesMtdRes.series,
    FREE_TIER_LIMITS.firestoreWritesDaily,
    BLAZE_BASELINE_RATES.firestoreWritePer100k
  );
  const deletesMtdStats = computeDailyBucketOverage(
    deletesMtdRes.series,
    FREE_TIER_LIMITS.firestoreDeletesDaily,
    BLAZE_BASELINE_RATES.firestoreDeletePer100k
  );

  const activeConnStats = maxLatestPoint(activeConnRes.series);

  const todayFnMap = aggregateFunctionExecutions(cfTodayRes.series, runTodayRes.series);
  const mtdFnMap = aggregateFunctionExecutions(cfMtdRes.series, runMtdRes.series);
  const taskInsights = buildRankedTaskInsights(todayFnMap, mtdFnMap);

  const hostingTodayBytes = sumTimeSeriesPoints(hostingTodayRes.series);
  const hostingMtdBytes = sumTimeSeriesPoints(hostingMtdRes.series);

  const readsPct = (readsToday / FREE_TIER_LIMITS.firestoreReadsDaily) * 100;
  const writesPct = (writesToday / FREE_TIER_LIMITS.firestoreWritesDaily) * 100;
  const deletesPct = (deletesToday / FREE_TIER_LIMITS.firestoreDeletesDaily) * 100;
  const functionsPct = (taskInsights.totalMtdInvocations / FREE_TIER_LIMITS.functionsInvocationsMonthly) * 100;
  const hostingPct = (hostingMtdBytes / FREE_TIER_LIMITS.hostingEgressBytesMonthly) * 100;

  const candidates = [
    { key: "firestore_reads", pct: readsPct, labelEn: "Firestore Reads (Today PT)", labelAr: "قراءات Firestore (اليوم)" },
    { key: "firestore_writes", pct: writesPct, labelEn: "Firestore Writes (Today PT)", labelAr: "كتابات Firestore (اليوم)" },
    { key: "firestore_deletes", pct: deletesPct, labelEn: "Firestore Deletes (Today PT)", labelAr: "عمليات حذف Firestore (اليوم)" },
    { key: "functions_invocations", pct: functionsPct, labelEn: "Cloud Functions (MTD)", labelAr: "استدعاءات الدوال السحابية (الشهر)" },
    { key: "hosting_egress", pct: hostingPct, labelEn: "Hosting Bandwidth (MTD)", labelAr: "باندويث الاستضافة (الشهر)" },
  ].sort((a, b) => b.pct - a.pct);

  const peak = candidates[0];

  const todayEstimatedOverageUsd = Number(
    (
      (Math.max(0, readsToday - FREE_TIER_LIMITS.firestoreReadsDaily) / 100_000) *
        BLAZE_BASELINE_RATES.firestoreReadPer100k +
      (Math.max(0, writesToday - FREE_TIER_LIMITS.firestoreWritesDaily) / 100_000) *
        BLAZE_BASELINE_RATES.firestoreWritePer100k +
      (Math.max(0, deletesToday - FREE_TIER_LIMITS.firestoreDeletesDaily) / 100_000) *
        BLAZE_BASELINE_RATES.firestoreDeletePer100k
    ).toFixed(4)
  );

  const functionsBillableMtd = Math.max(0, taskInsights.totalMtdInvocations - FREE_TIER_LIMITS.functionsInvocationsMonthly);
  const functionsMtdEstimatedUsd = Number(
    ((functionsBillableMtd / 1_000_000) * BLAZE_BASELINE_RATES.functionsInvocationPer1M).toFixed(4)
  );

  const hostingBillableGb = Math.max(
    0,
    (hostingMtdBytes - FREE_TIER_LIMITS.hostingEgressBytesMonthly) / (1024 * 1024 * 1024)
  );
  const hostingMtdEstimatedUsd = Number((hostingBillableGb * BLAZE_BASELINE_RATES.hostingEgressPerGb).toFixed(4));

  const mtdEstimatedOverageUsd = Number(
    (
      readsMtdStats.mtdEstimatedUsd +
      writesMtdStats.mtdEstimatedUsd +
      deletesMtdStats.mtdEstimatedUsd +
      functionsMtdEstimatedUsd +
      hostingMtdEstimatedUsd
    ).toFixed(4)
  );

  return {
    ok: true,
    projectId,
    fetchedAtMs: Date.now(),
    fetchedAtIso: new Date().toISOString(),
    windows,
    summary: {
      peakUtilizationPct: Number(peak.pct.toFixed(1)),
      bottleneckKey: peak.key,
      bottleneckLabelEn: peak.labelEn,
      bottleneckLabelAr: peak.labelAr,
      statusLevel: peak.pct >= 95 ? "critical" : peak.pct >= 70 ? "warning" : "healthy",
      todayEstimatedOverageUsd,
      mtdEstimatedOverageUsd,
    },
    firestore: {
      reads: {
        today: readsToday,
        dailyFreeLimit: FREE_TIER_LIMITS.firestoreReadsDaily,
        todayPct: Number(readsPct.toFixed(1)),
        mtdTotal: readsMtdStats.mtdTotal,
        mtdBillableOps: readsMtdStats.mtdBillableOps,
        mtdEstimatedUsd: readsMtdStats.mtdEstimatedUsd,
      },
      writes: {
        today: writesToday,
        dailyFreeLimit: FREE_TIER_LIMITS.firestoreWritesDaily,
        todayPct: Number(writesPct.toFixed(1)),
        mtdTotal: writesMtdStats.mtdTotal,
        mtdBillableOps: writesMtdStats.mtdBillableOps,
        mtdEstimatedUsd: writesMtdStats.mtdEstimatedUsd,
      },
      deletes: {
        today: deletesToday,
        dailyFreeLimit: FREE_TIER_LIMITS.firestoreDeletesDaily,
        todayPct: Number(deletesPct.toFixed(1)),
        mtdTotal: deletesMtdStats.mtdTotal,
        mtdBillableOps: deletesMtdStats.mtdBillableOps,
        mtdEstimatedUsd: deletesMtdStats.mtdEstimatedUsd,
      },
      activeConnectionsLatest: activeConnStats.latest,
      activeConnectionsPeak1h: activeConnStats.peak1h,
    },
    functionsUsage: {
      todayInvocations: taskInsights.totalTodayInvocations,
      mtdInvocations: taskInsights.totalMtdInvocations,
      monthlyFreeLimit: FREE_TIER_LIMITS.functionsInvocationsMonthly,
      mtdPct: Number(functionsPct.toFixed(1)),
      mtdEstimatedUsd: functionsMtdEstimatedUsd,
      topTasks: taskInsights.topTasks,
      categories: taskInsights.categories,
    },
    hostingUsage: {
      todayBytes: hostingTodayBytes,
      mtdBytes: hostingMtdBytes,
      monthlyFreeBytes: FREE_TIER_LIMITS.hostingEgressBytesMonthly,
      mtdPct: Number(hostingPct.toFixed(1)),
      mtdEstimatedUsd: hostingMtdEstimatedUsd,
    },
    pricingMeta: {
      currency: "USD",
      rates: BLAZE_BASELINE_RATES,
      cacheTtlMinutes: 30,
      timezoneNote: "America/Los_Angeles",
    },
  };
}

export const systemGetFirebaseQuota = onCall(
  {
    region: QUOTA_REGION,
    cors: true,
    maxInstances: 5,
  },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "General Admin privileges are required to view Firebase quota telemetry."
      );
    }

    const projectId = resolveProjectId();
    const forceRefresh = Boolean(request.data?.forceRefresh);
    const nowMs = Date.now();
    const db = getFirestore();
    const cacheRef = db.collection(CACHE_COLLECTION).doc(CACHE_DOC_ID);

    if (!forceRefresh && warmMemoryCache?.ok && nowMs - warmMemoryCache.fetchedAtMs < CACHE_TTL_MS) {
      return {
        ...warmMemoryCache,
        cacheHit: true,
        cacheSource: "memory",
        nextSyncInSeconds: Math.max(0, Math.round((CACHE_TTL_MS - (nowMs - warmMemoryCache.fetchedAtMs)) / 1000)),
      };
    }

    if (!forceRefresh) {
      try {
        const snap = await cacheRef.get();
        if (snap.exists) {
          const cached = snap.data();
          if (cached?.ok && nowMs - Number(cached.fetchedAtMs || 0) < CACHE_TTL_MS) {
            warmMemoryCache = cached;
            return {
              ...cached,
              cacheHit: true,
              cacheSource: "firestore",
              nextSyncInSeconds: Math.max(
                0,
                Math.round((CACHE_TTL_MS - (nowMs - Number(cached.fetchedAtMs || 0))) / 1000)
              ),
            };
          }
        }
      } catch (cacheReadErr) {
        console.warn("[QuotaMonitor] Cache read warning:", cacheReadErr?.message);
      }
    } else if (warmMemoryCache?.ok && nowMs - warmMemoryCache.fetchedAtMs < FORCE_REFRESH_COOLDOWN_MS) {
      return {
        ...warmMemoryCache,
        cacheHit: true,
        cacheSource: "cooldown",
        nextSyncInSeconds: Math.max(
          0,
          Math.round((CACHE_TTL_MS - (nowMs - warmMemoryCache.fetchedAtMs)) / 1000)
        ),
      };
    }

    try {
      const fresh = await fetchLiveQuotaSnapshot(projectId);
      warmMemoryCache = fresh;
      try {
        await cacheRef.set(fresh);
      } catch (cacheWriteErr) {
        console.warn("[QuotaMonitor] Cache write warning:", cacheWriteErr?.message);
      }
      return {
        ...fresh,
        cacheHit: false,
        cacheSource: "live_monitoring",
        nextSyncInSeconds: Math.round(CACHE_TTL_MS / 1000),
      };
    } catch (err) {
      console.error("[QuotaMonitor] Cloud Monitoring error:", err?.message || err);
      return classifyMonitoringError(err, projectId);
    }
  }
);

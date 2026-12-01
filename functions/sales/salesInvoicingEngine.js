/**
 * Server-Side Sales Invoicing & Delivery Note Engine (Phase 1)
 *
 * Regional me-central1 Callable Cloud Functions:
 *  - salesCommitInvoiceDocument: Atomic validation (Cash Sales guard, duplicate/split-load
 *    check, monotonic per-serial v1/v2 versioning), immutable `sales_invoices/{docId}`
 *    persistence with frozen `modelSnapshot`, parent `sales_orders/{orderId}.invoicing`
 *    stamping, and `audit_logs` trail.
 *  - salesVoidInvoiceDocument: Audited voiding with mandatory reason, ETA/GL Phase 2 lock
 *    guard, and atomic `sales_orders/{orderId}.invoicing` summary recomputation.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { computeInvoicePaymentRollup } from "./salesAccountingHelpers.js";
import { syncOrderDeliveryGlCore } from "./salesAccountingEngine.js";

const VALID_DOC_TYPES = new Set(["Tawoos", "PL", "DeliveryNote"]);
const DEFAULT_ETA_CASH_SALES_CAP = 25000;

function getSequenceType(docType) {
  return docType === "DeliveryNote" ? "dn" : "tax";
}

function normalizeSerial(raw) {
  const clean = String(raw ?? "")
    .trim()
    .replace(/^#/, "")
    .trim();
  if (!clean) {
    return { clean: "", numeric: 0, isNumericValid: false };
  }
  if (/^\d+$/.test(clean)) {
    const numeric = parseInt(clean, 10);
    return {
      clean,
      numeric: Number.isFinite(numeric) && numeric > 0 ? numeric : 0,
      isNumericValid: Number.isFinite(numeric) && numeric > 0,
    };
  }
  const prefixedMatch = /^[A-Za-z][A-Za-z0-9_-]{0,15}[-/]?(\d+)$/.exec(clean);
  if (prefixedMatch) {
    const numeric = parseInt(prefixedMatch[1], 10);
    return {
      clean,
      numeric: Number.isFinite(numeric) && numeric > 0 ? numeric : 0,
      isNumericValid: Number.isFinite(numeric) && numeric > 0,
    };
  }
  return { clean, numeric: 0, isNumericValid: false };
}

function sanitizeDocIdPart(val) {
  return String(val || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "_");
}

function buildOrderInvoicingSummary(activeDocsForOrder = [], nowIso = new Date().toISOString()) {
  const byType = { Tawoos: null, PL: null, DeliveryNote: null };
  const activeSlicesMap = new Map();

  for (const d of activeDocsForOrder) {
    if (!d) continue;
    const st = String(d.status || "issued").toLowerCase();
    if (st === "voided" || st === "superseded" || d.isLatestVersion === false) continue;
    if (!VALID_DOC_TYPES.has(d.docType)) continue;

    const sliceKey = `${d.docType}::${d.sliceIndex ?? "_single"}`;
    const entry = {
      docId: d.docId || d.id || "",
      docType: d.docType,
      serialNo: String(d.serialNo || ""),
      version: Number(d.version || 1),
      sliceIndex: d.sliceIndex ?? null,
      sliceTotal: d.sliceTotal ?? null,
      isInternalTaxTransformation: Boolean(d.isInternalTaxTransformation),
      transformationMode: d.transformationMode || null,
      invoiceDate: String(d.invoiceDate || ""),
      cashSales: Boolean(d.cashSales),
      isSplitLoad: Boolean(d.isSplitLoad),
      sourceOrderFingerprint: String(d.sourceOrderFingerprint || ""),
      grandTotal: Number(d.totals?.grandTotal || 0),
      committedAt: d.createdAt || nowIso,
      etaStatus: d.etaStatus || "not_submitted",
    };

    const existingSlice = activeSlicesMap.get(sliceKey);
    if (!existingSlice || entry.version >= existingSlice.version) {
      activeSlicesMap.set(sliceKey, entry);
    }

    const prev = byType[d.docType];
    if (!prev || entry.version >= prev.version) {
      byType[d.docType] = entry;
    }
  }

  const slices = Array.from(activeSlicesMap.values()).sort(
    (a, b) => Number(a.sliceIndex || 0) - Number(b.sliceIndex || 0)
  );

  return {
    invoicing: {
      tawoos: byType.Tawoos,
      pl: byType.PL,
      deliveryNote: byType.DeliveryNote,
      slices,
      hasAnyIssued: slices.length > 0,
      lastUpdatedAt: nowIso,
    },
    invoiceNoTawoos: byType.Tawoos?.serialNo || null,
    invoiceNoPL: byType.PL?.serialNo || null,
    deliveryNoteNo: byType.DeliveryNote?.serialNo || null,
  };
}

function validateSerialConflictsForTarget({
  sameSerialDocs = [],
  sequenceType,
  orderId,
  orderClientId,
  docType,
  invoiceDate,
  isSplitLoad,
  serialClean,
  excludeDocId = "",
}) {
  const activeSameSeqDocs = sameSerialDocs.filter((d) => {
    if (!d) return false;
    if (excludeDocId && (d.id === excludeDocId || d.docId === excludeDocId)) return false;
    if ((d.sequenceType || getSequenceType(d.docType)) !== sequenceType) return false;
    const st = String(d.status || "issued").toLowerCase();
    return st !== "voided" && st !== "superseded" && d.isLatestVersion !== false;
  });

  // Prevent Tawoos & PL sharing same serial on the same order
  const sameOrderDiffType = activeSameSeqDocs.find(
    (d) => d.orderId === orderId && d.docType !== docType
  );
  if (sameOrderDiffType) {
    throw new HttpsError(
      "already-exists",
      `Serial #${serialClean} is already assigned to ${sameOrderDiffType.docType} on this order.`
    );
  }

  // Check other orders holding the same sequence + serial
  const otherOrderActiveDocs = activeSameSeqDocs.filter((d) => d.orderId !== orderId);
  if (otherOrderActiveDocs.length > 0) {
    if (!isSplitLoad) {
      const conflict = otherOrderActiveDocs[0];
      throw new HttpsError(
        "already-exists",
        `Serial #${serialClean} is already issued to order #${conflict.orderNo || conflict.orderId}. Enable Split-Load Share only for identical Client + Date + Doc Type.`
      );
    }
    const mismatch = otherOrderActiveDocs.find(
      (d) =>
        String(d.clientId || "") !== String(orderClientId || "") ||
        String(d.invoiceDate || "") !== invoiceDate ||
        String(d.docType || "") !== docType
    );
    if (mismatch) {
      throw new HttpsError(
        "failed-precondition",
        `Split-Load Share requires identical Client, Invoice Date, and Document Type as order #${mismatch.orderNo || mismatch.orderId}.`
      );
    }
  }
}

function appendOrderDateSyncAudit(order, { prevOrderInvoiceDate, invoiceDate, docType, serialClean, actor, nowIso }) {
  const existingOrderAudit = Array.isArray(order?.auditTrail) ? order.auditTrail : [];
  return [
    ...existingOrderAudit,
    {
      id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      action: "invoice_date_synced_from_invoicing",
      performedBy: actor.effectiveUserName,
      performedById: actor.effectiveUserId,
      timestamp: nowIso,
      summaryAr: `تم تعديل تاريخ الفاتورة على أمر البيع من ${prevOrderInvoiceDate || "غير محدد"} إلى ${invoiceDate} أثناء تحديث ${docType} #${serialClean}`,
      summaryEn: `Synced Sales Order Invoice Date from ${prevOrderInvoiceDate || "unset"} to ${invoiceDate} during update of ${docType} #${serialClean}`,
      changes: {
        metadata: [
          {
            labelAr: "تاريخ الفاتورة",
            labelEn: "Invoice Date",
            oldValue: prevOrderInvoiceDate || "—",
            newValue: invoiceDate,
          },
        ],
      },
    },
  ];
}

export const salesCommitInvoiceDocument = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const orderId = String(data.orderId || "").trim();
    const docType = String(data.docType || "").trim();
    const serialInfo = normalizeSerial(data.serialNo);
    const invoiceDate = String(data.invoiceDate || "").trim().slice(0, 10);
    const isSplitLoad = Boolean(data.isSplitLoad);
    const cashSales = Boolean(data.cashSales);
    const hideBonus = docType === "DeliveryNote" ? Boolean(data.hideBonus) : false;
    const lang = data.lang === "en" ? "en" : "ar";
    const revisionReason = String(data.revisionReason || "").trim();
    const sourceOrderFingerprint = String(data.sourceOrderFingerprint || "").trim();
    const modelSnapshot = data.modelSnapshot || null;
    const sliceIndex =
      data.sliceIndex !== null && data.sliceIndex !== undefined && Number(data.sliceIndex) > 0
        ? Math.floor(Number(data.sliceIndex))
        : null;
    const sliceTotal =
      data.sliceTotal !== null && data.sliceTotal !== undefined && Number(data.sliceTotal) > 0
        ? Math.floor(Number(data.sliceTotal))
        : null;
    const isInternalTaxTransformation = Boolean(data.isInternalTaxTransformation);
    const transformationMode = data.transformationMode ? String(data.transformationMode).trim() : null;
    const transformationReason = String(data.transformationReason || "").trim();

    if (!orderId) {
      throw new HttpsError("invalid-argument", "orderId is required.");
    }
    if (!VALID_DOC_TYPES.has(docType)) {
      throw new HttpsError("invalid-argument", "Invalid docType. Expected Tawoos, PL, or DeliveryNote.");
    }
    if (!serialInfo.clean) {
      throw new HttpsError("invalid-argument", "serialNo is required.");
    }
    if (!invoiceDate) {
      throw new HttpsError("invalid-argument", "invoiceDate is required.");
    }
    if (!modelSnapshot || typeof modelSnapshot !== "object") {
      throw new HttpsError("invalid-argument", "modelSnapshot is required.");
    }

    const sequenceType = getSequenceType(docType);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const orderRef = db.collection("sales_orders").doc(orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw new HttpsError("not-found", `Sales order ${orderId} does not exist.`);
      }
      const order = { id: orderSnap.id, ...orderSnap.data() };

      const confStatus = String(order.confirmationStatus || "").toLowerCase();
      const ordStatus = String(order.status || "").toLowerCase();
      if (confStatus === "canceled" || confStatus === "cancelled" || ordStatus === "canceled" || ordStatus === "cancelled") {
        throw new HttpsError("failed-precondition", "Cannot issue invoice for a canceled order.");
      }
      const isChildMerged =
        Boolean(order.splitParentId) &&
        (String(order.invoiceSplitMode || order.splitStatus || "").toLowerCase() === "merged_on_parent" ||
          String(order.billingScope || "").toLowerCase() === "covered_by_parent_invoice");
      if (isChildMerged) {
        throw new HttpsError(
          "failed-precondition",
          "Split child portion merged on parent cannot be invoiced separately."
        );
      }

      const isParentSplit =
        Boolean(order.isSplitParent || (Array.isArray(order.splitChildren) && order.splitChildren.length > 0));
      const isParentMerged =
        String(order.invoiceSplitMode || "").toLowerCase() === "merged_on_parent" ||
        String(order.billingScope || "").toLowerCase() === "merged_on_parent";
      if (isParentSplit && !isParentMerged) {
        throw new HttpsError(
          "failed-precondition",
          "Split parent order with separate per-portion invoicing cannot be invoiced as a single parent document."
        );
      }

      // Tax Invoices must have an ETA Code or Large/Small Barcode on every line item
      if (docType === "Tawoos" || docType === "PL") {
        const snapLines = Array.isArray(modelSnapshot?.lines) ? modelSnapshot.lines : [];
        const missingCodeLine = snapLines.find(
          (l) => !String(l?.barcode || l?.etaCode || "").trim()
        );
        if (missingCodeLine) {
          throw new HttpsError(
            "failed-precondition",
            `Tax Invoice blocked: item "${missingCodeLine.nameAr || missingCodeLine.nameEn || missingCodeLine.productCode || "Unknown"}" is missing a selected Barcode or ETA Code.`
          );
        }
      }

      const clientRef = order.clientId ? db.collection("clients").doc(String(order.clientId)) : null;
      const profileRef = db.collection("system_config").doc("company_profile");
      const [clientSnap, profileSnap, sameSerialSnap, sameOrderDocsSnap] = await Promise.all([
        clientRef ? tx.get(clientRef) : Promise.resolve(null),
        tx.get(profileRef),
        tx.get(db.collection("sales_invoices").where("serialNo", "==", serialInfo.clean)),
        tx.get(db.collection("sales_invoices").where("orderId", "==", orderId)),
      ]);

      const profileData = profileSnap?.exists ? profileSnap.data() : {};
      const etaCashSalesCap =
        Number.isFinite(Number(profileData?.etaCashSalesCapEgp)) && Number(profileData.etaCashSalesCapEgp) >= 1000
          ? Number(profileData.etaCashSalesCapEgp)
          : DEFAULT_ETA_CASH_SALES_CAP;

      const clientData = clientSnap && clientSnap.exists ? clientSnap.data() : {};
      const clientTaxCard = String(
        clientData?.taxCardNumber ||
          clientData?.taxCard ||
          clientData?.taxNumber ||
          order.clientTaxCard ||
          modelSnapshot?.buyer?.taxCard ||
          ""
      ).trim();

      // Server-side Cash Sales (بيع نقدي) guard for Tax Invoices when client has no Tax Card
      if ((docType === "Tawoos" || docType === "PL") && !clientTaxCard && !cashSales) {
        throw new HttpsError(
          "failed-precondition",
          "Buyer tax registration is blank. Cash Sales (بيع نقدي) confirmation is required before saving a Tax Invoice."
        );
      }

      const incomingGrandTotal = Number(modelSnapshot?.totals?.grandTotal || 0);
      if ((docType === "Tawoos" || docType === "PL") && cashSales && incomingGrandTotal > etaCashSalesCap + 0.01) {
        throw new HttpsError(
          "failed-precondition",
          `Cash Sales (بيع نقدي) tax invoice total (${incomingGrandTotal.toFixed(2)} EGP) exceeds ETA cap of ${etaCashSalesCap} EGP. Split into multiple <=25k slices or issue a partial endorsement.`
        );
      }

      validateSerialConflictsForTarget({
        sameSerialDocs: sameSerialSnap.docs.map((d) => ({ ref: d.ref, id: d.id, ...d.data() })),
        sequenceType,
        orderId,
        orderClientId: order.clientId,
        docType,
        invoiceDate,
        isSplitLoad,
        serialClean: serialInfo.clean,
      });

      // Existing docs on this order for same docType & sliceIndex
      const orderAllDocs = sameOrderDocsSnap.docs.map((d) => ({
        ref: d.ref,
        id: d.id,
        ...d.data(),
      }));

      const matchesSameSlot = (d) => {
        if (d.docType !== docType) return false;
        const dSlice = d.sliceIndex !== null && d.sliceIndex !== undefined ? Number(d.sliceIndex) : null;
        return dSlice === sliceIndex;
      };

      const sameSlotDocs = orderAllDocs.filter(matchesSameSlot);
      const validLockedSlotDoc = sameSlotDocs.find((d) => {
        const st = String(d.status || "issued").toLowerCase();
        const etaSt = String(d.etaStatus || "").toLowerCase();
        return (
          st !== "voided" &&
          st !== "superseded" &&
          d.isLatestVersion !== false &&
          (etaSt === "valid" || etaSt === "external_valid")
        );
      });
      if (validLockedSlotDoc) {
        throw new HttpsError(
          "failed-precondition",
          `Document #${validLockedSlotDoc.serialNo} is already Valid on ETA Portal and cannot be revised.`
        );
      }
      const maxExistingVersion = sameSlotDocs.reduce(
        (mx, d) => Math.max(mx, Number(d.version || 1)),
        0
      );
      const version = maxExistingVersion + 1;

      const prefix = docType === "DeliveryNote" ? "DN" : docType === "PL" ? "PL" : "INV";
      const sliceSuffix = sliceIndex ? `-s${sliceIndex}` : "";
      const newDocId = `${prefix}-${sanitizeDocIdPart(serialInfo.clean)}-${sanitizeDocIdPart(orderId)}${sliceSuffix}-v${version}`;
      const newDocRef = db.collection("sales_invoices").doc(newDocId);

      const snapshotTotals = {
        totalQty: Number(modelSnapshot?.totals?.totalQty || 0),
        totalBonus: Number(modelSnapshot?.totals?.totalBonus || 0),
        grossSubtotal: Number(modelSnapshot?.totals?.grossSubtotal || 0),
        subtotal14: Number(
          modelSnapshot?.totals?.subtotal14 ??
            modelSnapshot?.groups?.vat14?.subtotal ??
            0
        ),
        subtotal0: Number(
          modelSnapshot?.totals?.subtotal0 ??
            modelSnapshot?.groups?.vat0?.subtotal ??
            0
        ),
        netTotal: Number(modelSnapshot?.totals?.netPreTaxTotal || 0),
        vatTotal: Number(modelSnapshot?.totals?.vatTotal || 0),
        whtTotal: Number(modelSnapshot?.totals?.whtTotal || 0),
        grandTotal: Number(modelSnapshot?.totals?.grandTotal || 0),
      };

      const orderNo = String(order.serial || order.id || "");
      const clientName = String(
        modelSnapshot?.buyer?.nameAr || order.clientName || clientData?.tradeNameAr || clientData?.name || ""
      );
      const branchName = String(
        modelSnapshot?.buyer?.branchName || order.branchName || ""
      );

      const frozenModelSnapshot = {
        ...modelSnapshot,
        docType,
        serialNo: serialInfo.clean,
        version,
        invoiceDate,
        cashSales,
        hideBonus,
        lang,
        isSplitLoad,
        sourceOrderFingerprint,
      };

      // Carry forward any active payment allocations from previous version of this exact slot
      const sameSlotActiveOldDocs = orderAllDocs.filter(
        (existingDoc) =>
          matchesSameSlot(existingDoc) &&
          String(existingDoc.status || "issued").toLowerCase() !== "voided" &&
          existingDoc.isLatestVersion !== false
      );
      const carriedAllocations = [];
      sameSlotActiveOldDocs.forEach((oldDoc) => {
        if (Array.isArray(oldDoc.paymentAllocations)) {
          oldDoc.paymentAllocations.forEach((a) => {
            if (a && !a.reversed) carriedAllocations.push(a);
          });
        }
      });
      const initialPaymentRollup = computeInvoicePaymentRollup(
        snapshotTotals.grandTotal,
        carriedAllocations
      );

      const newInvoiceDoc = {
        id: newDocId,
        docId: newDocId,
        orderId,
        orderNo,
        clientId: String(order.clientId || ""),
        clientName,
        branchId: String(order.branchId || ""),
        branchName,
        docType,
        sequenceType,
        serialNo: serialInfo.clean,
        serialNumberNumeric: serialInfo.numeric,
        version,
        isLatestVersion: true,
        status: "issued",
        invoiceDate,
        isSplitLoad,
        sliceIndex,
        sliceTotal,
        isInternalTaxTransformation,
        transformationMode,
        transformationReason: transformationReason || null,
        cashSales,
        hideBonus,
        lang,
        revisionReason: revisionReason || null,
        sourceOrderFingerprint,
        poNumber: String(modelSnapshot?.poNumber || ""),
        totals: snapshotTotals,
        modelSnapshot: frozenModelSnapshot,
        // Payment tracking (independent from logistics fulfillmentStatus)
        paymentAllocations: carriedAllocations,
        paidAmount: initialPaymentRollup.paidAmount,
        remainingAmount: initialPaymentRollup.remainingAmount,
        paymentStatus: initialPaymentRollup.paymentStatus,
        // Print & PDF usage tracking
        printCount: 0,
        pdfCount: 0,
        lastPrintedAt: null,
        lastPrintedBy: null,
        lastPrintedByName: null,
        lastPdfAt: null,
        lastPdfBy: null,
        lastPdfByName: null,
        outputHistory: [],
        // Phase 2 integration placeholders (Egypt ETA & Finance AR/GL)
        etaUuid: null,
        etaStatus: "not_submitted",
        etaPdfUrl: null,
        glPosted: false,
        glEntryId: null,
        createdAt: nowIso,
        createdAtServer: FieldValue.serverTimestamp(),
        createdBy: actor.effectiveUserId,
        createdByName: actor.effectiveUserName,
      };

      // Supersede any previous non-voided latest doc for this exact (orderId, docType, sliceIndex)
      const updatedOrderDocs = [];
      for (const existingDoc of orderAllDocs) {
        if (
          matchesSameSlot(existingDoc) &&
          String(existingDoc.status || "issued").toLowerCase() !== "voided" &&
          existingDoc.isLatestVersion !== false
        ) {
          tx.update(existingDoc.ref, {
            status: "superseded",
            isLatestVersion: false,
            supersededAt: nowIso,
            supersededBy: actor.effectiveUserId,
            supersededByName: actor.effectiveUserName,
            supersededByDocId: newDocId,
          });
        } else {
          updatedOrderDocs.push(existingDoc);
        }
      }
      updatedOrderDocs.push(newInvoiceDoc);

      tx.set(newDocRef, newInvoiceDoc);

      const orderSummaryUpdate = buildOrderInvoicingSummary(updatedOrderDocs, nowIso);
      const prevOrderInvoiceDate = String(order.invoiceDate || "").slice(0, 10);
      const orderDateChanged = Boolean(invoiceDate && invoiceDate !== prevOrderInvoiceDate);
      if (orderDateChanged) {
        orderSummaryUpdate.invoiceDate = invoiceDate;
        orderSummaryUpdate.auditTrail = appendOrderDateSyncAudit(order, {
          prevOrderInvoiceDate,
          invoiceDate,
          docType,
          serialClean: serialInfo.clean,
          actor,
          nowIso,
        });
      }
      if (isInternalTaxTransformation && (docType === "Tawoos" || docType === "PL")) {
        const activeTaxSlices = (orderSummaryUpdate.invoicing?.slices || []).filter(
          (s) => s.docType === "Tawoos" || s.docType === "PL"
        );
        const totalEndorsedAmount = activeTaxSlices.reduce(
          (sum, s) => sum + Number(s.grandTotal || 0),
          0
        );
        orderSummaryUpdate.vatMode = "inclusive";
        orderSummaryUpdate.originalVatModeBeforeTransform =
          order.originalVatModeBeforeTransform || order.vatMode || "none";
        orderSummaryUpdate.internalTaxTransformation = {
          enabled: true,
          mode: transformationMode || order.internalTaxTransformation?.mode || "full",
          reason: transformationReason || order.internalTaxTransformation?.reason || "",
          transformedAt: order.internalTaxTransformation?.transformedAt || nowIso,
          transformedBy: order.internalTaxTransformation?.transformedBy || actor.effectiveUserId,
          transformedByName: order.internalTaxTransformation?.transformedByName || actor.effectiveUserName,
          lastSliceUpdatedAt: nowIso,
          endorsedAmount: Math.round((totalEndorsedAmount + Number.EPSILON) * 100) / 100,
          originalOrderAmount: Number(order.grandTotal || 0),
          sliceCount: activeTaxSlices.length,
          etaCapApplied: etaCashSalesCap,
        };
      }
      tx.update(orderRef, orderSummaryUpdate);

      writeAuditLogInTx(tx, db, {
        action: "SALES_INVOICE_COMMITTED",
        module: "sales",
        collectionName: "sales_invoices",
        docId: newDocId,
        actor,
        summary: `Committed ${docType} #${serialInfo.clean} (v${version}) for order #${orderNo}${orderDateChanged ? ` (synced order invoiceDate ${prevOrderInvoiceDate || '—'} -> ${invoiceDate})` : ""}`,
        before: orderDateChanged ? { invoiceDate: prevOrderInvoiceDate || null } : undefined,
        after: {
          docId: newDocId,
          orderId,
          orderNo,
          docType,
          serialNo: serialInfo.clean,
          version,
          invoiceDate,
          orderInvoiceDateSynced: orderDateChanged,
          isSplitLoad,
          cashSales,
          grandTotal: snapshotTotals.grandTotal,
        },
      });

      return {
        success: true,
        docId: newDocId,
        orderId,
        docType,
        serialNo: serialInfo.clean,
        version,
        invoiceDate,
        orderInvoiceDateSynced: orderDateChanged,
        shouldSyncDeliveryGl:
          ["delivered", "paid"].includes(String(order.fulfillmentStatus || "").toLowerCase()) ||
          orderAllDocs.some((d) => Boolean(d.glPosted)),
      };
    });

    if (result?.shouldSyncDeliveryGl) {
      await syncOrderDeliveryGlCore(db, result.orderId, actor);
    }

    return result;
  }
);

export const salesVoidInvoiceDocument = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const docId = String(data.docId || "").trim();
    const voidReason = String(data.voidReason || "").trim();

    if (!docId) {
      throw new HttpsError("invalid-argument", "docId is required.");
    }
    if (!voidReason || voidReason.length < 3) {
      throw new HttpsError("invalid-argument", "A voidReason (at least 3 characters) is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const invRef = db.collection("sales_invoices").doc(docId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpsError("not-found", `Invoice document ${docId} does not exist.`);
      }
      const invData = { id: invSnap.id, ...invSnap.data() };
      const st = String(invData.status || "issued").toLowerCase();
      if (st === "voided") {
        throw new HttpsError("failed-precondition", "This invoice document is already voided.");
      }
      if (
        invData.etaStatus === "submitted" ||
        invData.etaStatus === "valid" ||
        invData.etaStatus === "external_valid"
      ) {
        throw new HttpsError("failed-precondition", "Cannot void an invoice already submitted to ETA.");
      }
      if (invData.glPosted === true) {
        throw new HttpsError("failed-precondition", "Cannot void an invoice already posted to General Ledger.");
      }

      const orderId = String(invData.orderId || "").trim();
      const orderRef = orderId ? db.collection("sales_orders").doc(orderId) : null;
      const [orderSnap, sameOrderDocsSnap] = await Promise.all([
        orderRef ? tx.get(orderRef) : Promise.resolve(null),
        orderId
          ? tx.get(db.collection("sales_invoices").where("orderId", "==", orderId))
          : Promise.resolve(null),
      ]);

      tx.update(invRef, {
        status: "voided",
        isLatestVersion: false,
        voidedAt: nowIso,
        voidedAtServer: FieldValue.serverTimestamp(),
        voidedBy: actor.effectiveUserId,
        voidedByName: actor.effectiveUserName,
        voidReason,
      });

      if (orderRef && orderSnap?.exists && sameOrderDocsSnap) {
        const orderData = orderSnap.data() || {};
        const remainingDocs = sameOrderDocsSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((d) => d.id !== docId);
        const orderSummaryUpdate = buildOrderInvoicingSummary(remainingDocs, nowIso);

        if (orderData.internalTaxTransformation?.enabled) {
          const remainingTaxSlices = (orderSummaryUpdate.invoicing?.slices || []).filter(
            (s) => s.docType === "Tawoos" || s.docType === "PL"
          );
          if (remainingTaxSlices.length === 0) {
            orderSummaryUpdate.vatMode = orderData.originalVatModeBeforeTransform || "none";
            orderSummaryUpdate.internalTaxTransformation = {
              ...orderData.internalTaxTransformation,
              enabled: false,
              endorsedAmount: 0,
              sliceCount: 0,
              revertedAt: nowIso,
              revertedByName: actor.effectiveUserName,
            };
          } else {
            const remAmt = remainingTaxSlices.reduce((s, sl) => s + Number(sl.grandTotal || 0), 0);
            orderSummaryUpdate.internalTaxTransformation = {
              ...orderData.internalTaxTransformation,
              endorsedAmount: Math.round((remAmt + Number.EPSILON) * 100) / 100,
              sliceCount: remainingTaxSlices.length,
              lastSliceUpdatedAt: nowIso,
            };
          }
        }
        tx.update(orderRef, orderSummaryUpdate);
      }

      writeAuditLogInTx(tx, db, {
        action: "SALES_INVOICE_VOIDED",
        module: "sales",
        collectionName: "sales_invoices",
        docId,
        actor,
        summary: `Voided ${invData.docType} #${invData.serialNo} (v${invData.version || 1}) — ${voidReason}`,
        before: { status: invData.status, serialNo: invData.serialNo, version: invData.version || 1 },
        after: { status: "voided", voidReason },
      });

      return {
        success: true,
        docId,
        orderId,
        docType: invData.docType,
        serialNo: invData.serialNo,
      };
    });

    return result;
  }
);

export const salesRecordInvoiceOutputEvent = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const docId = String(data.docId || "").trim();
    const outputType = String(data.outputType || "").trim().toLowerCase();
    const lang = data.lang === "en" ? "en" : "ar";

    if (!docId) {
      throw new HttpsError("invalid-argument", "docId is required.");
    }
    if (outputType !== "print" && outputType !== "pdf") {
      throw new HttpsError("invalid-argument", "outputType must be 'print' or 'pdf'.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const invRef = db.collection("sales_invoices").doc(docId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpsError("not-found", `Invoice document ${docId} does not exist.`);
      }
      const invData = { id: invSnap.id, ...invSnap.data() };

      const prevPrintCount = Number(invData.printCount || 0);
      const prevPdfCount = Number(invData.pdfCount || 0);
      const nextPrintCount = outputType === "print" ? prevPrintCount + 1 : prevPrintCount;
      const nextPdfCount = outputType === "pdf" ? prevPdfCount + 1 : prevPdfCount;

      const prevHistory = Array.isArray(invData.outputHistory) ? invData.outputHistory : [];
      const newEntry = {
        type: outputType,
        lang,
        at: nowIso,
        byId: actor.effectiveUserId,
        byName: actor.effectiveUserName,
      };
      const updatedHistory = [newEntry, ...prevHistory].slice(0, 25);

      const patch = {
        printCount: nextPrintCount,
        pdfCount: nextPdfCount,
        outputHistory: updatedHistory,
      };
      if (outputType === "print") {
        patch.lastPrintedAt = nowIso;
        patch.lastPrintedBy = actor.effectiveUserId;
        patch.lastPrintedByName = actor.effectiveUserName;
      } else {
        patch.lastPdfAt = nowIso;
        patch.lastPdfBy = actor.effectiveUserId;
        patch.lastPdfByName = actor.effectiveUserName;
      }

      tx.update(invRef, patch);

      writeAuditLogInTx(tx, db, {
        action: outputType === "pdf" ? "SALES_INVOICE_PDF_DOWNLOADED" : "SALES_INVOICE_PRINTED",
        module: "sales",
        collectionName: "sales_invoices",
        docId,
        actor,
        summary: `${outputType === "pdf" ? "Exported PDF for" : "Printed"} ${invData.docType} #${invData.serialNo}${Number(invData.version || 1) > 1 ? ` (v${invData.version})` : ""} (${lang.toUpperCase()})`,
        before: { printCount: prevPrintCount, pdfCount: prevPdfCount },
        after: { printCount: nextPrintCount, pdfCount: nextPdfCount, outputType, lang },
      });

      return {
        success: true,
        docId,
        outputType,
        printCount: nextPrintCount,
        pdfCount: nextPdfCount,
        entry: newEntry,
      };
    });

    return result;
  }
);

export const salesUpdateInvoiceSerialAndDate = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const docId = String(data.docId || "").trim();
    const serialInfo = normalizeSerial(data.serialNo);
    const invoiceDate = String(data.invoiceDate || "").trim().slice(0, 10);
    const hasExplicitSplitFlag = data.isSplitLoad !== undefined && data.isSplitLoad !== null;

    if (!docId) {
      throw new HttpsError("invalid-argument", "docId is required.");
    }
    if (!serialInfo.clean) {
      throw new HttpsError("invalid-argument", "serialNo is required.");
    }
    if (!invoiceDate || !/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
      throw new HttpsError("invalid-argument", "Valid invoiceDate (YYYY-MM-DD) is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const invRef = db.collection("sales_invoices").doc(docId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpsError("not-found", `Invoice document ${docId} does not exist.`);
      }
      const invData = { id: invSnap.id, ...invSnap.data() };
      const st = String(invData.status || "issued").toLowerCase();
      if (st === "voided" || st === "superseded" || invData.isLatestVersion === false) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot edit serial or date of a voided or superseded document."
        );
      }
      if (invData.glPosted === true) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot edit serial or date after General Ledger posting."
        );
      }

      // Enforce ETA lock ONLY when document is Valid or External Valid on ETA Portal
      const localEtaStatus = String(invData.etaStatus || "").toLowerCase();
      if (localEtaStatus === "valid" || localEtaStatus === "external_valid") {
        throw new HttpsError(
          "failed-precondition",
          "Cannot edit serial or date because this invoice is already Valid on the ETA Portal."
        );
      }

      // Double-check synced portal cache if UUID exists (skip lock for external_mismatch so user can fix discrepancy)
      if (invData.etaUuid && localEtaStatus !== "external_mismatch") {
        const env = invData.etaEnvironment || "preprod";
        const portalRef = db.collection("eta_portal_documents").doc(`${env}_${invData.etaUuid}`);
        const portalSnap = await tx.get(portalRef);
        if (portalSnap.exists && String(portalSnap.data()?.status || "").toLowerCase() === "valid") {
          throw new HttpsError(
            "failed-precondition",
            "Cannot edit serial or date because this invoice is Valid on the ETA Portal."
          );
        }
      }

      const orderId = String(invData.orderId || "").trim();
      const docType = String(invData.docType || "Tawoos");
      const sequenceType = invData.sequenceType || getSequenceType(docType);
      const nextIsSplitLoad = hasExplicitSplitFlag
        ? Boolean(data.isSplitLoad)
        : Boolean(invData.isSplitLoad);

      const orderRef = orderId ? db.collection("sales_orders").doc(orderId) : null;
      const [orderSnap, sameSerialSnap, sameOrderDocsSnap] = await Promise.all([
        orderRef ? tx.get(orderRef) : Promise.resolve(null),
        tx.get(db.collection("sales_invoices").where("serialNo", "==", serialInfo.clean)),
        orderId
          ? tx.get(db.collection("sales_invoices").where("orderId", "==", orderId))
          : Promise.resolve(null),
      ]);

      const orderData = orderSnap?.exists ? { id: orderSnap.id, ...orderSnap.data() } : {};
      validateSerialConflictsForTarget({
        sameSerialDocs: sameSerialSnap.docs.map((d) => ({ ref: d.ref, id: d.id, ...d.data() })),
        sequenceType,
        orderId,
        orderClientId: invData.clientId || orderData.clientId || "",
        docType,
        invoiceDate,
        isSplitLoad: nextIsSplitLoad,
        serialClean: serialInfo.clean,
        excludeDocId: docId,
      });

      const prevSerial = String(invData.serialNo || "");
      const prevDate = String(invData.invoiceDate || "");
      const serialChanged = prevSerial !== serialInfo.clean;
      const dateChanged = prevDate !== invoiceDate;

      const prevSnapshot = invData.modelSnapshot && typeof invData.modelSnapshot === "object"
        ? invData.modelSnapshot
        : {};
      const updatedSnapshot = {
        ...prevSnapshot,
        serialNo: serialInfo.clean,
        serialNumberNumeric: serialInfo.numeric,
        invoiceDate,
        isSplitLoad: nextIsSplitLoad,
      };

      const invPatch = {
        serialNo: serialInfo.clean,
        serialNumberNumeric: serialInfo.numeric,
        invoiceDate,
        isSplitLoad: nextIsSplitLoad,
        modelSnapshot: updatedSnapshot,
        updatedAt: nowIso,
        updatedAtServer: FieldValue.serverTimestamp(),
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };

      // Reset rejected / stale / mismatched non-Valid ETA status whenever metadata changes so user can re-push cleanly
      if (
        localEtaStatus !== "not_submitted" &&
        (serialChanged ||
          dateChanged ||
          localEtaStatus === "invalid" ||
          localEtaStatus === "rejected" ||
          localEtaStatus === "external_mismatch")
      ) {
        invPatch.etaStatus = "not_submitted";
        invPatch.etaValidationErrors = [];
        invPatch.etaLastError = null;
        invPatch.etaExternalComparison = null;
        invPatch.etaSubmissionSource = null;
        invPatch.etaUuid = null;
        invPatch.etaLongId = null;
        invPatch.etaSubmissionId = null;
        invPatch.etaPublicUrl = null;
        invPatch.etaPdfUrl = null;
        invPatch.etaPdfArchived = false;
        invPatch.etaPdfArchivedStatus = null;
        invPatch.etaPdfFileName = null;
        invPatch.etaPdfSizeBytes = null;
      }

      tx.update(invRef, invPatch);

      let orderInvoiceDateSynced = false;
      if (orderRef && orderSnap?.exists && sameOrderDocsSnap) {
        const updatedOrderDocs = sameOrderDocsSnap.docs.map((d) =>
          d.id === docId ? { id: d.id, ...d.data(), ...invPatch } : { id: d.id, ...d.data() }
        );
        const orderSummaryUpdate = buildOrderInvoicingSummary(updatedOrderDocs, nowIso);
        const prevOrderInvoiceDate = String(orderData.invoiceDate || "").slice(0, 10);
        if (invoiceDate && invoiceDate !== prevOrderInvoiceDate) {
          orderInvoiceDateSynced = true;
          orderSummaryUpdate.invoiceDate = invoiceDate;
          orderSummaryUpdate.auditTrail = appendOrderDateSyncAudit(orderData, {
            prevOrderInvoiceDate,
            invoiceDate,
            docType,
            serialClean: serialInfo.clean,
            actor,
            nowIso,
          });
        }
        tx.update(orderRef, orderSummaryUpdate);
      }

      writeAuditLogInTx(tx, db, {
        action: "SALES_INVOICE_SERIAL_DATE_UPDATED",
        module: "sales",
        collectionName: "sales_invoices",
        docId,
        actor,
        summary: `Updated ${docType} #${prevSerial} -> #${serialInfo.clean}, Date ${prevDate} -> ${invoiceDate} (Order #${invData.orderNo || orderId})`,
        before: { serialNo: prevSerial, invoiceDate: prevDate, etaStatus: invData.etaStatus || "not_submitted" },
        after: {
          serialNo: serialInfo.clean,
          invoiceDate,
          etaStatus: invPatch.etaStatus || invData.etaStatus || "not_submitted",
          orderInvoiceDateSynced,
        },
      });

      return {
        success: true,
        docId,
        orderId,
        docType,
        serialNo: serialInfo.clean,
        invoiceDate,
        isSplitLoad: nextIsSplitLoad,
        etaStatus: invPatch.etaStatus || invData.etaStatus || "not_submitted",
        orderInvoiceDateSynced,
        modelSnapshot: updatedSnapshot,
      };
    });

    return result;
  }
);

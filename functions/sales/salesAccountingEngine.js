/**
 * Server-Side Sales Delivery Recognition & General Ledger Sync Engine (`me-central1`)
 *
 * - Automatically posts balanced double-entry journal entries (`JE-SINV-{docId}`) when
 *   Sales Orders reach `delivered` (or when invoices are committed on delivered orders).
 * - Automatically reverses GL entries (`JE-REV-SINV-{docId}`) when orders revert from
 *   `delivered`, when revisions supersede an earlier GL-posted version, or when a
 *   Delivery Note is converted via Internal Tax Transformation.
 * - Provides General-Admin backfill (`salesBackfillDeliveredInvoicesGl`) to post any
 *   historical delivered invoices + ensure `2020205` exists in `chart_of_accounts`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";
import {
  buildSalesInvoiceJournalEntry,
  computeOrderPaymentRollup,
  shouldSuppressDeliveryNoteGl,
} from "./salesAccountingHelpers.js";

const DELIVERED_FULFILLMENT_STATUSES = new Set(["delivered", "paid"]);

export async function ensureCustomerAdvancesCoaExists(db) {
  const accRef = db.collection("chart_of_accounts").doc("2020205");
  const snap = await accRef.get();
  if (!snap.exists) {
    const nowIso = new Date().toISOString();
    await accRef.set({
      id: "2020205",
      code: "2020205",
      nameAr: "دفعات مقدمة من العملاء",
      nameEn: "Customer Advances (Unearned Revenue)",
      level: 4,
      accountType: "sub",
      parentCode: "20202",
      parentAccountId: "20202",
      statement: "balance_sheet",
      reportCategory: "current_liability",
      statementImpact: "add",
      nature: "credit",
      cashFlowCategory: "operating",
      subType: "client",
      requiresCostCenter: false,
      allowPosting: true,
      displayOrder: 62.5,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
}

export async function syncOrderDeliveryGlCore(db, orderId, actor) {
  const cleanOrderId = String(orderId || "").trim();
  if (!cleanOrderId) {
    throw new HttpsError("invalid-argument", "orderId is required.");
  }

  // Pre-query order invoices & accounting links outside transaction
  const [invQuerySnap, linksSnap] = await Promise.all([
    db.collection("sales_invoices").where("orderId", "==", cleanOrderId).get(),
    db.collection("system_config").doc("accounting_links").get(),
  ]);
  const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
  const invIds = invQuerySnap.docs.map((d) => d.id);

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection("sales_orders").doc(cleanOrderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", `Sales Order ${cleanOrderId} does not exist.`);
    }
    const orderData = { id: orderSnap.id, ...orderSnap.data() };
    const invRefs = invIds.map((id) => db.collection("sales_invoices").doc(id));
    const invSnaps = invRefs.length > 0 ? await Promise.all(invRefs.map((r) => tx.get(r))) : [];
    const allDocs = invSnaps
      .filter((s) => s.exists)
      .map((s) => ({ id: s.id, docId: s.id, ref: s.ref, ...s.data() }));

    // Also pre-read potential JE & reversal JE docs inside transaction read phase
    const jeRefsToCheck = [];
    allDocs.forEach((d) => {
      const jeId = `JE-SINV-${d.id}`;
      const revId = `JE-REV-SINV-${d.id}`;
      jeRefsToCheck.push({
        docId: d.id,
        jeRef: db.collection("journal_entries").doc(jeId),
        revRef: db.collection("journal_entries").doc(revId),
      });
    });
    const jeCheckResults = await Promise.all(
      jeRefsToCheck.map(async (item) => {
        const [jeSnap, revSnap] = await Promise.all([tx.get(item.jeRef), tx.get(item.revRef)]);
        return { ...item, jeSnap, revSnap };
      })
    );
    const jeCheckMap = new Map(jeCheckResults.map((x) => [x.docId, x]));

    const nowIso = new Date().toISOString();
    const fulf = String(orderData.fulfillmentStatus || "not_yet").toLowerCase();
    const isCanceled = orderData.confirmationStatus === "canceled" || Boolean(orderData.isDeleted);
    const isDelivered = DELIVERED_FULFILLMENT_STATUSES.has(fulf) && !isCanceled;

    const activeDocs = allDocs.filter((d) => {
      const st = String(d.status || "issued").toLowerCase();
      return st !== "voided" && st !== "superseded" && d.isLatestVersion !== false;
    });
    const hasTaxDocs = shouldSuppressDeliveryNoteGl(activeDocs);

    let postedCount = 0;
    let reversedCount = 0;
    let skippedCount = 0;

    const reverseDocGlIfActive = (docObj, reasonText) => {
      const jeEntryInfo = jeCheckMap.get(docObj.id);
      if (!docObj.glPosted && !jeEntryInfo?.jeSnap?.exists) return false;
      if (jeEntryInfo?.revSnap?.exists) {
        // Reversal already written previously; ensure invoice flag stays consistent
        if (docObj.glPosted) {
          tx.update(docObj.ref, { glPosted: false, glReversed: true, updatedAt: nowIso });
        }
        return false;
      }
      const origJeData = jeEntryInfo?.jeSnap?.exists
        ? { id: jeEntryInfo.jeSnap.id, ...jeEntryInfo.jeSnap.data() }
        : buildSalesInvoiceJournalEntry(docObj, {
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
          });
      const revJe = buildServerReversalJournalEntry(origJeData, reasonText, actor.effectiveUserName);
      if (revJe) {
        revJe.orderId = cleanOrderId;
        revJe.clientId = docObj.clientId || orderData.clientId || "";
        revJe.clientName = docObj.clientName || orderData.clientName || "";
        revJe.subLedgerId = revJe.clientId;
        revJe.subLedgerName = revJe.clientName;
        // Preserve tax classification of original entry
        revJe.isTaxOfficial = Boolean(origJeData.isTaxOfficial);
        assertBalancedJournalEntryServer(revJe);
        tx.set(jeEntryInfo.revRef, revJe);
        tx.update(docObj.ref, {
          glPosted: false,
          glReversed: true,
          glReversalEntryId: revJe.id,
          glReversedAt: nowIso,
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "SALES_INVOICE_GL_REVERSED",
          module: "sales",
          collectionName: "journal_entries",
          docId: revJe.id,
          actor,
          summary: `Reversed GL ${origJeData.id} for ${docObj.docType} #${docObj.serialNo} (${reasonText})`,
        });
        reversedCount += 1;
        return true;
      }
      return false;
    };

    if (isDelivered) {
      // 1. Reverse GL for any superseded/voided docs that had been posted before revision
      for (const d of allDocs) {
        const st = String(d.status || "issued").toLowerCase();
        const isSupersededOrVoided = st === "voided" || st === "superseded" || d.isLatestVersion === false;
        if (isSupersededOrVoided && d.glPosted) {
          reverseDocGlIfActive(d, st === "voided" ? "إلغاء المستند" : "تحديث نسخة الفاتورة");
        }
      }

      // 2. Post or suppress active docs
      for (const d of activeDocs) {
        if (d.docType === "DeliveryNote" && hasTaxDocs) {
          if (d.glPosted) {
            reverseDocGlIfActive(d, "تحويل ضريبي داخلي — إحلال فواتير ضريبية");
          } else {
            skippedCount += 1;
          }
          if (!d.glSuppressedByTransformation) {
            tx.update(d.ref, { glSuppressedByTransformation: true });
          }
          continue;
        }

        const jeEntryInfo = jeCheckMap.get(d.id);
        if (d.glPosted && jeEntryInfo?.jeSnap?.exists && !jeEntryInfo?.revSnap?.exists) {
          skippedCount += 1;
          continue;
        }

        // If previously reversed (e.g. order reverted and then re-delivered), use fresh re-post ID or JE-SINV
        const canReuseCanonicalId = !jeEntryInfo?.jeSnap?.exists && !jeEntryInfo?.revSnap?.exists;
        const jePayload = buildSalesInvoiceJournalEntry(d, {
          accountingLinks,
          actorName: actor.effectiveUserName,
          nowIso,
        });
        if (!canReuseCanonicalId) {
          // Order was delivered -> reverted -> re-delivered: allocate a clean deterministic re-delivery ID
          const repostId = `JE-SINV-${d.id}-R${Date.now()}`;
          jePayload.id = repostId;
          jePayload.entryNumber = repostId;
        }
        assertBalancedJournalEntryServer(jePayload);
        const targetJeRef = db.collection("journal_entries").doc(jePayload.id);
        tx.set(targetJeRef, jePayload);
        tx.update(d.ref, {
          glPosted: true,
          glReversed: false,
          glEntryId: jePayload.id,
          glJournalEntryId: jePayload.id,
          glPostedAt: nowIso,
          glPostedBy: actor.effectiveUserId,
          glPostedByName: actor.effectiveUserName,
        });
        writeAuditLogInTx(tx, db, {
          action: "SALES_INVOICE_GL_POSTED",
          module: "sales",
          collectionName: "journal_entries",
          docId: jePayload.id,
          actor,
          summary: `Posted GL ${jePayload.id} on delivery for ${d.docType} #${d.serialNo} (Order #${orderData.orderNo || cleanOrderId}, Total: ${jePayload.totalDebit} EGP)`,
        });
        postedCount += 1;
      }
    } else {
      // Order is NOT delivered (or reverted/canceled) -> reverse any posted active/inactive GL entries
      for (const d of allDocs) {
        if (d.glPosted) {
          reverseDocGlIfActive(
            d,
            isCanceled ? "إلغاء أمر البيع" : "إرجاع حالة التسليم قبل التسليم النهائي"
          );
        }
      }
    }

    // Keep independent order paymentStatus rollup up to date (never touching fulfillmentStatus)
    const payRollup = computeOrderPaymentRollup(activeDocs);
    const currentInvoicing = orderData.invoicing || {};
    const nextSlices = (Array.isArray(currentInvoicing.slices) ? currentInvoicing.slices : []).map((sl) => {
      const matched = activeDocs.find((d) => d.id === sl.docId);
      if (!matched) return sl;
      const wasSuppressed = matched.docType === "DeliveryNote" && hasTaxDocs;
      return {
        ...sl,
        glPosted: isDelivered && !wasSuppressed,
        paymentStatus: matched.paymentStatus || sl.paymentStatus || "unpaid",
        paidAmount: Number(matched.paidAmount ?? sl.paidAmount ?? 0),
      };
    });
    const nextInvoicing = {
      ...currentInvoicing,
      slices: nextSlices,
      lastUpdatedAt: nowIso,
    };
    if (currentInvoicing.tawoos?.docId) {
      const m = activeDocs.find((d) => d.id === currentInvoicing.tawoos.docId);
      if (m) nextInvoicing.tawoos = { ...currentInvoicing.tawoos, glPosted: isDelivered };
    }
    if (currentInvoicing.pl?.docId) {
      const m = activeDocs.find((d) => d.id === currentInvoicing.pl.docId);
      if (m) nextInvoicing.pl = { ...currentInvoicing.pl, glPosted: isDelivered };
    }
    if (currentInvoicing.deliveryNote?.docId) {
      const m = activeDocs.find((d) => d.id === currentInvoicing.deliveryNote.docId);
      if (m) {
        nextInvoicing.deliveryNote = {
          ...currentInvoicing.deliveryNote,
          glPosted: isDelivered && !hasTaxDocs,
        };
      }
    }

    tx.update(orderRef, {
      paymentStatus: payRollup.paymentStatus,
      paidAmount: payRollup.paidAmount,
      remainingAmount: payRollup.remainingAmount,
      totalInvoicedAmount: payRollup.totalInvoicedAmount,
      invoicing: nextInvoicing,
    });

    return {
      success: true,
      orderId: cleanOrderId,
      isDelivered,
      postedCount,
      reversedCount,
      skippedCount,
      paymentStatus: payRollup.paymentStatus,
    };
  });
}

export const salesSyncOrderDeliveryGl = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    return syncOrderDeliveryGlCore(db, data.orderId, actor);
  }
);

export const salesBackfillDeliveredInvoicesGl = onCall(
  { region: "me-central1", cors: true, timeoutSeconds: 120, maxInstances: 5 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can backfill historical delivered invoices to GL."
      );
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    await ensureCustomerAdvancesCoaExists(db);

    const ordersSnap = await db
      .collection("sales_orders")
      .where("fulfillmentStatus", "in", ["delivered", "paid"])
      .get();

    let processedOrders = 0;
    let postedCount = 0;
    let reversedCount = 0;
    let skippedCount = 0;

    for (const snap of ordersSnap.docs) {
      const ord = snap.data() || {};
      if (ord.isDeleted || ord.confirmationStatus === "canceled" || ord.isSplitParent) continue;
      const res = await syncOrderDeliveryGlCore(db, snap.id, actor);
      processedOrders += 1;
      postedCount += res.postedCount || 0;
      reversedCount += res.reversedCount || 0;
      skippedCount += res.skippedCount || 0;
    }

    return {
      success: true,
      processedOrders,
      postedCount,
      reversedCount,
      skippedCount,
    };
  }
);

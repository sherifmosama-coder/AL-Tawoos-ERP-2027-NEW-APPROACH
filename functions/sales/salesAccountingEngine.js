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
  buildSalesCogsJournalEntry,
  buildSalesCogsAdjustmentJournalEntry,
  buildSalesReturnOrderCreditNoteJournalEntry,
  buildSalesReturnCogsJournalEntry,
  computeInvoiceCogsFromTrip,
  computeOrderPaymentRollup,
  evaluateDeliveryNoteTaxTransformation,
  r2,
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

  // Pre-query order invoices, accounting links & catalog opening costs outside transaction
  const [invQuerySnap, linksSnap, prodsSnap] = await Promise.all([
    db.collection("sales_invoices").where("orderId", "==", cleanOrderId).get(),
    db.collection("system_config").doc("accounting_links").get(),
    db.collection("finished_products").get(),
  ]);
  const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
  const invIds = invQuerySnap.docs.map((d) => d.id);
  const fallbackOpeningCostsByCode = {};
  prodsSnap.docs.forEach((pSnap) => {
    const pData = pSnap.data() || {};
    const code = String(pData.code || pSnap.id || "").trim();
    const opts = Array.isArray(pData.packagingOptions) ? pData.packagingOptions : [];
    opts.forEach((opt) => {
      const obCost = Math.max(0, Number(opt?.openingCostPerLarge || 0));
      if (obCost <= 0) return;
      const sfx = String(opt?.suffix || "A").trim();
      if (code) {
        fallbackOpeningCostsByCode[`${code}::${sfx}`] = obCost;
        if (!fallbackOpeningCostsByCode[code]) fallbackOpeningCostsByCode[code] = obCost;
      }
      if (pSnap.id && pSnap.id !== code) {
        fallbackOpeningCostsByCode[`${pSnap.id}::${sfx}`] = obCost;
        if (!fallbackOpeningCostsByCode[pSnap.id]) fallbackOpeningCostsByCode[pSnap.id] = obCost;
      }
    });
  });

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection("sales_orders").doc(cleanOrderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", `Sales Order ${cleanOrderId} does not exist.`);
    }
    const orderData = { id: orderSnap.id, ...orderSnap.data() };
    const dispatchId = String(orderData.fgWarehouseDispatchId || "").trim();
    const dispatchRef = dispatchId ? db.collection("truck_dispatches").doc(dispatchId) : null;
    const retOrdJeId = String(orderData.glReturnOrderEntryId || `JE-SRET-ORD-${cleanOrderId}`).trim();
    const retOrdJeRef = db.collection("journal_entries").doc(retOrdJeId);
    const retOrdRevRef = db.collection("journal_entries").doc(`JE-REV-SRET-ORD-${cleanOrderId}`);
    const retCogsOrdJeId = String(orderData.cogsReturnOrderEntryId || `JE-RET-COGS-ORD-${cleanOrderId}`).trim();
    const retCogsOrdRef = db.collection("journal_entries").doc(retCogsOrdJeId);
    const retCogsOrdRevRef = db.collection("journal_entries").doc(`JE-REV-RET-COGS-ORD-${cleanOrderId}`);
    const salesReturnsCode =
      accountingLinks?.salesReturnsAccount?.primaryCode ||
      accountingLinks?.salesReturnsAccount?.code ||
      "4010102";
    const salesRetCoaRef = db.collection("chart_of_accounts").doc(salesReturnsCode);

    const invRefs = invIds.map((id) => db.collection("sales_invoices").doc(id));
    const [
      dispatchSnap,
      retOrdJeSnap,
      retOrdRevSnap,
      retCogsOrdSnap,
      retCogsOrdRevSnap,
      salesRetCoaSnap,
      ...invSnaps
    ] = await Promise.all([
      dispatchRef ? tx.get(dispatchRef) : Promise.resolve(null),
      tx.get(retOrdJeRef),
      tx.get(retOrdRevRef),
      tx.get(retCogsOrdRef),
      tx.get(retCogsOrdRevRef),
      tx.get(salesRetCoaRef),
      ...invRefs.map((r) => tx.get(r)),
    ]);
    const dispatchData = dispatchSnap?.exists ? dispatchSnap.data() || {} : {};
    const tripSkuCostsByCol =
      dispatchData.tripSkuCostsByCol ||
      orderData.dispatchCogsSnapshot?.tripSkuCostsByCol ||
      {};

    const allDocs = invSnaps
      .filter((s) => s.exists)
      .map((s) => ({ id: s.id, docId: s.id, ref: s.ref, ...s.data() }));

    // Also pre-read potential JE, COGS JE & reversal JE docs inside transaction read phase
    const jeRefsToCheck = [];
    allDocs.forEach((d) => {
      const jeId = String(d.glEntryId || `JE-SINV-${d.id}`).trim();
      const revId = `JE-REV-SINV-${d.id}`;
      const cogsJeId = String(d.cogsEntryId || `JE-COGS-${d.id}`).trim();
      const cogsRevId = `JE-REV-COGS-${d.id}`;
      jeRefsToCheck.push({
        docId: d.id,
        jeRef: db.collection("journal_entries").doc(jeId),
        revRef: db.collection("journal_entries").doc(revId),
        cogsRef: db.collection("journal_entries").doc(cogsJeId),
        cogsRevRef: db.collection("journal_entries").doc(cogsRevId),
      });
    });
    const jeCheckResults = await Promise.all(
      jeRefsToCheck.map(async (item) => {
        const [jeSnap, revSnap, cogsSnap, cogsRevSnap] = await Promise.all([
          tx.get(item.jeRef),
          tx.get(item.revRef),
          tx.get(item.cogsRef),
          tx.get(item.cogsRevRef),
        ]);
        return { ...item, jeSnap, revSnap, cogsSnap, cogsRevSnap };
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
    const dnTransformInfo = evaluateDeliveryNoteTaxTransformation(activeDocs);
    const hasTaxDocs = dnTransformInfo.suppressFull;

    let postedCount = 0;
    let reversedCount = 0;
    let skippedCount = 0;

    const orderTypeClean = String(orderData.orderType || "supply").toLowerCase();
    const isReturnDeduct = orderTypeClean === "return_deduct";
    const isReturnOrder = isReturnDeduct || orderTypeClean === "return_no_deduct";
    const orderGlUpdatePatch = {};

    const reverseDocGlIfActive = (docObj, reasonText) => {
      const jeEntryInfo = jeCheckMap.get(docObj.id);
      let didReverseAny = false;
      const invUpdatePatch = {};

      // A. Reverse COGS GL in lockstep if active
      if ((docObj.cogsPosted || jeEntryInfo?.cogsSnap?.exists) && !jeEntryInfo?.cogsRevSnap?.exists) {
        if (jeEntryInfo?.cogsSnap?.exists) {
          const origCogsData = { id: jeEntryInfo.cogsSnap.id, ...jeEntryInfo.cogsSnap.data() };
          const revCogsJe = buildServerReversalJournalEntry(
            origCogsData,
            reasonText,
            actor.effectiveUserName
          );
          if (revCogsJe) {
            revCogsJe.id = `JE-REV-COGS-${docObj.id}`;
            revCogsJe.entryNumber = revCogsJe.id;
            revCogsJe.sourceDocType = "sales_invoice_cogs_reversal";
            revCogsJe.orderId = cleanOrderId;
            revCogsJe.clientId = docObj.clientId || orderData.clientId || "";
            revCogsJe.clientName = docObj.clientName || orderData.clientName || "";
            revCogsJe.subLedgerId = revCogsJe.clientId;
            revCogsJe.subLedgerName = revCogsJe.clientName;
            revCogsJe.isTaxOfficial = Boolean(origCogsData.isTaxOfficial);
            assertBalancedJournalEntryServer(revCogsJe);
            tx.set(jeEntryInfo.cogsRevRef, revCogsJe);
            invUpdatePatch.cogsPosted = false;
            invUpdatePatch.cogsReversed = true;
            invUpdatePatch.cogsReversalEntryId = revCogsJe.id;
            invUpdatePatch.cogsReversedAt = nowIso;
          }
        }
      } else if (jeEntryInfo?.cogsRevSnap?.exists && docObj.cogsPosted) {
        invUpdatePatch.cogsPosted = false;
        invUpdatePatch.cogsReversed = true;
      }

      if (!docObj.glPosted && !jeEntryInfo?.jeSnap?.exists) {
        if (Object.keys(invUpdatePatch).length > 0) {
          tx.update(docObj.ref, { ...invUpdatePatch, updatedAt: nowIso });
        }
        return false;
      }
      if (jeEntryInfo?.revSnap?.exists) {
        // Reversal already written previously; ensure invoice flag stays consistent
        if (docObj.glPosted || Object.keys(invUpdatePatch).length > 0) {
          tx.update(docObj.ref, {
            glPosted: false,
            glReversed: true,
            ...invUpdatePatch,
            updatedAt: nowIso,
          });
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
        revJe.id = `JE-REV-SINV-${docObj.id}`;
        revJe.entryNumber = revJe.id;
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
          ...invUpdatePatch,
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
        didReverseAny = true;
      } else if (Object.keys(invUpdatePatch).length > 0) {
        tx.update(docObj.ref, { ...invUpdatePatch, updatedAt: nowIso });
      }
      return didReverseAny;
    };

    if (isDelivered) {
      // 1. Reverse GL for any superseded/voided docs that had been posted before revision
      for (const d of allDocs) {
        const st = String(d.status || "issued").toLowerCase();
        const isSupersededOrVoided = st === "voided" || st === "superseded" || d.isLatestVersion === false;
        if (isSupersededOrVoided && (d.glPosted || d.cogsPosted)) {
          reverseDocGlIfActive(d, st === "voided" ? "إلغاء المستند" : "تحديث نسخة الفاتورة");
        }
      }

      // 2. Post, adjust COGS, scale partial residual, or suppress active docs
      for (const d of activeDocs) {
        if (d.docType === "DeliveryNote" && dnTransformInfo.suppressFull) {
          if (d.glPosted || d.cogsPosted) {
            reverseDocGlIfActive(d, "تحويل ضريبي داخلي — إحلال فواتير ضريبية");
          } else {
            skippedCount += 1;
          }
          if (!d.glSuppressedByTransformation) {
            tx.update(d.ref, { glSuppressedByTransformation: true });
          }
          continue;
        }

        const docScale =
          d.docType === "DeliveryNote" && dnTransformInfo.isPartial
            ? dnTransformInfo.residualScale
            : 1;
        const prevPartialScale = Number(d.partialResidualScale ?? 1);
        const partialScaleChanged =
          d.docType === "DeliveryNote" &&
          Math.abs(docScale - prevPartialScale) >= 0.002 &&
          (d.glPosted || d.cogsPosted);

        let didReverseForPartialRescale = false;
        if (partialScaleChanged) {
          didReverseForPartialRescale = reverseDocGlIfActive(
            d,
            "تحويل ضريبي جزئي — إعادة احتساب المتبقي غير الضريبي لإذن التسليم"
          );
        }

        const jeEntryInfo = jeCheckMap.get(d.id);
        const sinvAlreadyPosted =
          !partialScaleChanged &&
          d.glPosted &&
          jeEntryInfo?.jeSnap?.exists &&
          !jeEntryInfo?.revSnap?.exists;

        const baseCogsCalc = computeInvoiceCogsFromTrip(d, {
          tripSkuCostsByCol,
          fallbackOpeningCostsByCode,
        });
        const scaledTotalCogs = r2(baseCogsCalc.totalCogs * docScale);
        const cogsCalc = {
          totalCogs: scaledTotalCogs,
          lineBreakdown: baseCogsCalc.lineBreakdown,
        };
        const hasInitialCogsToPost =
          cogsCalc.totalCogs > 0 &&
          (partialScaleChanged ||
            !d.cogsPosted ||
            !jeEntryInfo?.cogsSnap?.exists ||
            jeEntryInfo?.cogsRevSnap?.exists);

        const existingPostedCogs =
          !partialScaleChanged &&
          d.cogsPosted &&
          jeEntryInfo?.cogsSnap?.exists &&
          !jeEntryInfo?.cogsRevSnap?.exists
            ? r2(
                Number(
                  d.cogsAmount ??
                    jeEntryInfo.cogsSnap.data()?.financials?.totalCogs ??
                    jeEntryInfo.cogsSnap.data()?.totalDebit ??
                    0
                )
              )
            : 0;
        const cogsDelta =
          !partialScaleChanged &&
          d.cogsPosted &&
          jeEntryInfo?.cogsSnap?.exists &&
          !jeEntryInfo?.cogsRevSnap?.exists
            ? r2(cogsCalc.totalCogs - existingPostedCogs)
            : 0;
        const hasCogsAdjustmentToPost = Math.abs(cogsDelta) >= 0.01;

        if (sinvAlreadyPosted && !hasInitialCogsToPost && !hasCogsAdjustmentToPost) {
          skippedCount += 1;
          continue;
        }

        const docUpdatePatch = {};

        if (!sinvAlreadyPosted) {
          if (isReturnDeduct && !salesRetCoaSnap.exists) {
            tx.set(
              salesRetCoaRef,
              {
                id: salesReturnsCode,
                code: salesReturnsCode,
                nameAr: "مرتجعات ومسموحات المبيعات",
                nameEn: "Sales Returns & Allowances",
                level: 4,
                accountType: "sub",
                parentCode: "40101",
                parentAccountId: "40101",
                statement: "income_statement",
                reportCategory: "revenue",
                statementImpact: "subtract",
                nature: "debit",
                cashFlowCategory: "operating",
                allowPosting: true,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
          const canReuseCanonicalId =
            !didReverseForPartialRescale &&
            !jeEntryInfo?.jeSnap?.exists &&
            !jeEntryInfo?.revSnap?.exists;
          const jePayload = buildSalesInvoiceJournalEntry(d, {
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
            isReturnOrder: isReturnDeduct,
            residualScale: docScale,
          });
          if (!canReuseCanonicalId) {
            const repostId = `JE-SINV-${d.id}-R${Date.now()}`;
            jePayload.id = repostId;
            jePayload.entryNumber = repostId;
          }
          assertBalancedJournalEntryServer(jePayload);
          const targetJeRef = db.collection("journal_entries").doc(jePayload.id);
          tx.set(targetJeRef, jePayload);
          Object.assign(docUpdatePatch, {
            glPosted: true,
            glReversed: false,
            glSuppressedByTransformation: false,
            partialResidualScale: docScale,
            glEntryId: jePayload.id,
            glJournalEntryId: jePayload.id,
            glPostedAt: nowIso,
            glPostedBy: actor.effectiveUserId,
            glPostedByName: actor.effectiveUserName,
          });
          writeAuditLogInTx(tx, db, {
            action: isReturnDeduct ? "SALES_RETURN_GL_POSTED" : "SALES_INVOICE_GL_POSTED",
            module: "sales",
            collectionName: "journal_entries",
            docId: jePayload.id,
            actor,
            summary: `Posted GL ${jePayload.id} on delivery for ${d.docType} #${d.serialNo} (Order #${orderData.orderNo || cleanOrderId}, Total: ${jePayload.totalDebit} EGP)`,
          });
          postedCount += 1;
        }

        if (hasInitialCogsToPost) {
          const canReuseCogsId =
            !didReverseForPartialRescale &&
            !jeEntryInfo?.cogsSnap?.exists &&
            !jeEntryInfo?.cogsRevSnap?.exists;
          const cogsJePayload = isReturnOrder
            ? buildSalesReturnCogsJournalEntry(d, {
                jeId: canReuseCogsId ? `JE-RET-COGS-${d.id}` : `JE-RET-COGS-${d.id}-R${Date.now()}`,
                totalCogs: cogsCalc.totalCogs,
                lineBreakdown: cogsCalc.lineBreakdown,
                accountingLinks,
                actorName: actor.effectiveUserName,
                nowIso,
              })
            : buildSalesCogsJournalEntry(d, {
                totalCogs: baseCogsCalc.totalCogs,
                lineBreakdown: cogsCalc.lineBreakdown,
                accountingLinks,
                actorName: actor.effectiveUserName,
                nowIso,
                residualScale: docScale,
              });
          if (cogsJePayload) {
            if (!isReturnOrder && !canReuseCogsId) {
              const repostCogsId = `JE-COGS-${d.id}-R${Date.now()}`;
              cogsJePayload.id = repostCogsId;
              cogsJePayload.entryNumber = repostCogsId;
            }
            assertBalancedJournalEntryServer(cogsJePayload);
            tx.set(db.collection("journal_entries").doc(cogsJePayload.id), cogsJePayload);
            Object.assign(docUpdatePatch, {
              cogsPosted: true,
              cogsReversed: false,
              cogsEntryId: cogsJePayload.id,
              cogsAmount: cogsCalc.totalCogs,
              cogsPostedAt: nowIso,
            });
          }
        } else if (hasCogsAdjustmentToPost) {
          const effectiveAdjDelta = isReturnOrder ? -cogsDelta : cogsDelta;
          const cogsAdjJe = buildSalesCogsAdjustmentJournalEntry(d, {
            deltaCogs: effectiveAdjDelta,
            prevCogs: existingPostedCogs,
            nextCogs: cogsCalc.totalCogs,
            lineBreakdown: cogsCalc.lineBreakdown,
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
          });
          if (cogsAdjJe) {
            assertBalancedJournalEntryServer(cogsAdjJe);
            tx.set(db.collection("journal_entries").doc(cogsAdjJe.id), cogsAdjJe);
            Object.assign(docUpdatePatch, {
              cogsAmount: cogsCalc.totalCogs,
              cogsLastDelta: cogsDelta,
              cogsAdjustedAt: nowIso,
              cogsLastAdjustmentEntryId: cogsAdjJe.id,
            });
            postedCount += 1;
          }
        }

        if (Object.keys(docUpdatePatch).length > 0) {
          tx.update(d.ref, docUpdatePatch);
        }
      }

      // 3. Direct Return Order GL (return_deduct / return_no_deduct bypasses sales_invoices gate)
      if (isReturnOrder && activeDocs.length === 0) {
        if (isReturnDeduct) {
          const retOrdAlreadyPosted =
            orderData.glReturnOrderPosted && retOrdJeSnap.exists && !retOrdRevSnap.exists;
          if (!retOrdAlreadyPosted) {
            const retOrdJe = buildSalesReturnOrderCreditNoteJournalEntry(orderData, {
              accountingLinks,
              actorName: actor.effectiveUserName,
              nowIso,
            });
            if (retOrdJe) {
              if (!salesRetCoaSnap.exists) {
                tx.set(
                  salesRetCoaRef,
                  {
                    id: salesReturnsCode,
                    code: salesReturnsCode,
                    nameAr: "مرتجعات ومسموحات المبيعات",
                    nameEn: "Sales Returns & Allowances",
                    level: 4,
                    accountType: "sub",
                    parentCode: "40101",
                    parentAccountId: "40101",
                    statement: "income_statement",
                    reportCategory: "revenue",
                    statementImpact: "subtract",
                    nature: "debit",
                    cashFlowCategory: "operating",
                    allowPosting: true,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  },
                  { merge: true }
                );
              }
              if (retOrdJeSnap.exists || retOrdRevSnap.exists) {
                const repostRetId = `JE-SRET-ORD-${cleanOrderId}-R${Date.now()}`;
                retOrdJe.id = repostRetId;
                retOrdJe.entryNumber = repostRetId;
              }
              assertBalancedJournalEntryServer(retOrdJe);
              tx.set(db.collection("journal_entries").doc(retOrdJe.id), retOrdJe);
              Object.assign(orderGlUpdatePatch, {
                glReturnOrderPosted: true,
                glReturnOrderReversed: false,
                glReturnOrderEntryId: retOrdJe.id,
                glReturnOrderPostedAt: nowIso,
              });
              postedCount += 1;
            }
          }
        }

        const orderCogsCalc = computeInvoiceCogsFromTrip(orderData, {
          tripSkuCostsByCol,
          fallbackOpeningCostsByCode,
        });
        const retCogsOrdPosted =
          orderData.cogsReturnOrderPosted && retCogsOrdSnap.exists && !retCogsOrdRevSnap.exists;
        if (!retCogsOrdPosted && orderCogsCalc.totalCogs > 0) {
          const jeId =
            retCogsOrdSnap.exists || retCogsOrdRevSnap.exists
              ? `JE-RET-COGS-ORD-${cleanOrderId}-R${Date.now()}`
              : `JE-RET-COGS-ORD-${cleanOrderId}`;
          const retCogsOrdJe = buildSalesReturnCogsJournalEntry(orderData, {
            jeId,
            totalCogs: orderCogsCalc.totalCogs,
            lineBreakdown: orderCogsCalc.lineBreakdown,
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
          });
          if (retCogsOrdJe) {
            assertBalancedJournalEntryServer(retCogsOrdJe);
            tx.set(db.collection("journal_entries").doc(retCogsOrdJe.id), retCogsOrdJe);
            Object.assign(orderGlUpdatePatch, {
              cogsReturnOrderPosted: true,
              cogsReturnOrderReversed: false,
              cogsReturnOrderEntryId: retCogsOrdJe.id,
              cogsReturnOrderAmount: orderCogsCalc.totalCogs,
              cogsReturnOrderPostedAt: nowIso,
            });
            postedCount += 1;
          }
        }
      }
    } else {
      // Order is NOT delivered (or reverted/canceled) -> reverse any posted active/inactive GL entries
      for (const d of allDocs) {
        if (d.glPosted || d.cogsPosted) {
          reverseDocGlIfActive(
            d,
            isCanceled ? "إلغاء أمر البيع" : "إرجاع حالة التسليم قبل التسليم النهائي"
          );
        }
      }
      if ((orderData.glReturnOrderPosted || retOrdJeSnap.exists) && !retOrdRevSnap.exists) {
        if (retOrdJeSnap.exists) {
          const revRetOrd = buildServerReversalJournalEntry(
            { id: retOrdJeSnap.id, ...retOrdJeSnap.data() },
            isCanceled ? "إلغاء أمر المرتجع" : "إرجاع حالة أمر المرتجع قبل التسليم",
            actor.effectiveUserName
          );
          if (revRetOrd) {
            revRetOrd.id = `JE-REV-SRET-ORD-${cleanOrderId}`;
            revRetOrd.entryNumber = revRetOrd.id;
            revRetOrd.sourceDocType = "sales_return_credit_note_reversal";
            assertBalancedJournalEntryServer(revRetOrd);
            tx.set(retOrdRevRef, revRetOrd);
            Object.assign(orderGlUpdatePatch, {
              glReturnOrderPosted: false,
              glReturnOrderReversed: true,
            });
            reversedCount += 1;
          }
        }
      }
      if ((orderData.cogsReturnOrderPosted || retCogsOrdSnap.exists) && !retCogsOrdRevSnap.exists) {
        if (retCogsOrdSnap.exists) {
          const revRetCogs = buildServerReversalJournalEntry(
            { id: retCogsOrdSnap.id, ...retCogsOrdSnap.data() },
            isCanceled ? "إلغاء رد تكلفة المرتجع" : "إرجاع حالة أمر المرتجع",
            actor.effectiveUserName
          );
          if (revRetCogs) {
            revRetCogs.id = `JE-REV-RET-COGS-ORD-${cleanOrderId}`;
            revRetCogs.entryNumber = revRetCogs.id;
            revRetCogs.sourceDocType = "sales_return_cogs_reversal";
            assertBalancedJournalEntryServer(revRetCogs);
            tx.set(retCogsOrdRevRef, revRetCogs);
            Object.assign(orderGlUpdatePatch, {
              cogsReturnOrderPosted: false,
              cogsReturnOrderReversed: true,
            });
            reversedCount += 1;
          }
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
      ...orderGlUpdatePatch,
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

export const financeSyncOpeningFgInventoryGl = onCall(
  { region: "me-central1", cors: true, timeoutSeconds: 120, maxInstances: 5 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can sync opening Finished Goods inventory GL."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const [prodsSnap, palletsSnap, linksSnap, fgiEntriesSnap] = await Promise.all([
      db.collection("finished_products").get(),
      db.collection("staged_floor_pallets").get(),
      db.collection("system_config").doc("accounting_links").get(),
      db.collection("journal_entries").where("sourceDocType", "==", "fg_inward_pallet").get(),
    ]);

    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
    const existingFgiPalletIds = new Set(
      fgiEntriesSnap.docs
        .map((d) => String(d.data()?.sourceDocId || "").trim())
        .filter(Boolean)
    );

    let openingStockVal = 0;
    prodsSnap.docs.forEach((docSnap) => {
      const p = docSnap.data() || {};
      const opts = Array.isArray(p.packagingOptions) ? p.packagingOptions : [];
      opts.forEach((opt) => {
        const ratio = Math.max(1, Number(opt?.packagingRatio || p.packagingRatio || 1));
        const qtyLarge =
          Math.max(0, Number(opt?.openingQtyLarge || 0)) ||
          (Number(opt?.openingQtySmall || 0) > 0
            ? Math.round((Number(opt.openingQtySmall) / ratio) * 1000) / 1000
            : 0);
        const costPerLarge = Math.max(0, Number(opt?.openingCostPerLarge || 0));
        if (qtyLarge > 0 && costPerLarge > 0) {
          openingStockVal += qtyLarge * costPerLarge;
        }
      });
    });

    let historicalPalletVal = 0;
    let historicalPalletCount = 0;
    const acceptedStatuses = new Set(["transferred_to_fg", "accepted_in_fg"]);
    palletsSnap.docs.forEach((pSnap) => {
      const pal = pSnap.data() || {};
      if (pal.isReturnPallet) return;
      const st = String(pal.status || "").toLowerCase();
      const stg = String(pal.stagingStatus || "").toLowerCase();
      if (!acceptedStatuses.has(st) && stg !== "transferred_to_fg") return;
      const pid = String(pal.palletId || pSnap.id).trim();
      if (existingFgiPalletIds.has(pid)) return;

      const qtyLarge = Math.max(0, Number(pal.qtyLarge || 0));
      const explicitTotal = Math.max(0, Number(pal.palletTotalCost || 0));
      const costPerLarge = Math.max(0, Number(pal.costPerLarge || 0));
      const val = explicitTotal > 0 ? explicitTotal : qtyLarge * costPerLarge;
      if (val > 0) {
        historicalPalletVal += val;
        historicalPalletCount += 1;
      }
    });

    const totalAmount = r2(openingStockVal + historicalPalletVal);
    if (totalAmount <= 0) {
      return {
        success: true,
        openingStockVal: 0,
        historicalPalletVal: 0,
        historicalPalletCount: 0,
        totalAmount: 0,
        jeId: null,
        message: "No priced opening FG inventory or unposted historical FG pallets found.",
      };
    }

    const fgInvCode =
      accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
      accountingLinks?.finishedGoodsInventoryAccount?.code ||
      "1020203";
    const fgInvNameAr =
      accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";
    const equityCode =
      accountingLinks?.retainedEarningsAccount?.primaryCode ||
      accountingLinks?.retainedEarningsAccount?.code ||
      "20102";
    const equityNameAr =
      accountingLinks?.retainedEarningsAccount?.nameAr ||
      "الأرباح المحتجزة / الأرصدة الافتتاحية";

    const jeId = "JE-OB-FG-INIT";
    const jeDoc = {
      id: jeId,
      entryNumber: jeId,
      sourceDocType: "fg_opening_inventory_sync",
      sourceDocId: "OB-FG-INIT",
      docLabelAr: "قيد إثبات مخزون الإنتاج التام الافتتاحي",
      docLabelEn: "Opening & Pre-Cutoff FG Inventory GL Sync",
      entryDate: nowIso.slice(0, 10),
      descriptionAr: `قيد مزامنة الأرصدة الافتتاحية والباليتات التاريخية بمخزون الإنتاج التام (أرصدة افتتاحية: ${r2(openingStockVal)} + باليتات سابقة: ${r2(historicalPalletVal)})`,
      descriptionEn: `Opening & Historical Accepted FG Inventory GL Sync (OB: ${r2(openingStockVal)} + Pallets: ${r2(historicalPalletVal)})`,
      referenceNumber: "OB-FG-INIT",
      status: "posted",
      isTaxOfficial: true,
      financials: {
        openingStockVal: r2(openingStockVal),
        historicalPalletVal: r2(historicalPalletVal),
        historicalPalletCount,
        totalAmount,
      },
      lines: [
        {
          accountCode: fgInvCode,
          accountNameAr: fgInvNameAr,
          nature: "debit",
          debit: totalAmount,
          credit: 0,
          subledgerId: null,
          subledgerName: null,
          subledgerType: null,
          notes: "إثبات الرصيد الافتتاحي والباليتات التاريخية لمخزون الإنتاج التام",
        },
        {
          accountCode: equityCode,
          accountNameAr: equityNameAr,
          nature: "credit",
          debit: 0,
          credit: totalAmount,
          subledgerId: null,
          subledgerName: null,
          subledgerType: null,
          notes: "مقابل الأرصدة الافتتاحية للمخزون قبل بدء التشغيل",
        },
      ],
      totalDebit: totalAmount,
      totalCredit: totalAmount,
      isBalanced: true,
      updatedAt: nowIso,
      createdBy: actor.effectiveUserName,
    };
    assertBalancedJournalEntryServer(jeDoc);

    await db.runTransaction(async (tx) => {
      const jeRef = db.collection("journal_entries").doc(jeId);
      const jeSnap = await tx.get(jeRef);
      const prevCreatedAt = jeSnap.exists ? jeSnap.data()?.createdAt || nowIso : nowIso;
      tx.set(jeRef, { ...jeDoc, createdAt: prevCreatedAt });
      writeAuditLogInTx(tx, db, {
        action: "FINANCE_SYNC_OPENING_FG_GL",
        module: "finance",
        collectionName: "journal_entries",
        docId: jeId,
        actor,
        summary: `Synced Opening FG Inventory GL ${jeId} = ${totalAmount} EGP (OB ${r2(openingStockVal)}, Hist ${r2(historicalPalletVal)})`,
      });
    });

    return {
      success: true,
      openingStockVal: r2(openingStockVal),
      historicalPalletVal: r2(historicalPalletVal),
      historicalPalletCount,
      totalAmount,
      jeId,
    };
  }
);

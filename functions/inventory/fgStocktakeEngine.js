/**
 * Server-Side Daily Finished Goods Stocktake & Variance Approval Engine (`me-central1`)
 * - Saves / adjusts daily working-day stocktakes (`fg_daily_stocktakes/FG-ST-YYYYMMDD`)
 * - Flags inconsistencies against Expected Closure and creates `user_actions_queue` tasks
 * - Allows General Admin / authorized approver to adjust counts and approve inconsistencies:
 *   activates `STOCKTAKE_ADJUST` in `fgStockEngine.js` and posts balanced GL variance JE (`1020203`).
 * - Supports General Admin reopening (`inventoryReopenFgDailyStocktake`) with GL reversal.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { round2, assertBalancedJournalEntryServer } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";
import { reconcilePendingStockDispatchesCore } from "../sales/truckDispatchEngine.js";
import { sendFcmPushToUsers, resolveSsotEventAudience } from "../system/pushNotificationEngine.js";
import {
  buildBomCostLookupIndexes,
  resolveBestSameSkuCostPerLarge,
} from "../sales/palletCogsHelpers.js";

function roundQty(val) {
  return Math.round((Number(val) || 0) * 1000) / 1000;
}

function isBlankCountVal(v) {
  return v === null || v === undefined || String(v).trim() === "";
}

function normalizeLine(raw = {}) {
  const ratio = Math.max(1, Number(raw.packagingRatio) || 1);
  const expectedSmall = roundQty(Number(raw.expectedSmallQty) || 0);
  const expectedLarge = roundQty(
    raw.expectedLargeQty !== undefined ? Number(raw.expectedLargeQty) : expectedSmall / ratio
  );

  const hasCartonsInput = !isBlankCountVal(raw.actualCartons);
  const hasLooseInput = !isBlankCountVal(raw.actualLooseUnits);
  const hasSmallInput = !isBlankCountVal(raw.actualSmallQty);
  const isCounted =
    raw.isCounted === false
      ? false
      : hasCartonsInput || hasLooseInput || hasSmallInput;

  const actualCartons = hasCartonsInput ? roundQty(Number(raw.actualCartons) || 0) : null;
  const actualLooseUnits = hasLooseInput ? roundQty(Number(raw.actualLooseUnits) || 0) : isCounted ? 0 : null;
  const actualSmall = isCounted
    ? hasSmallInput
      ? roundQty(Number(raw.actualSmallQty) || 0)
      : roundQty((actualCartons || 0) * ratio + (actualLooseUnits || 0))
    : null;
  const actualLarge = isCounted ? roundQty((actualSmall || 0) / ratio) : null;

  const varianceSmall = isCounted ? roundQty((actualSmall || 0) - expectedSmall) : null;
  const varianceLarge = isCounted ? roundQty((varianceSmall || 0) / ratio) : null;
  const isDiscrepant = isCounted && Math.abs(varianceSmall || 0) > 0.001;
  const avgCostPerSmall = Math.max(0, Number(raw.avgCostPerSmall) || 0);
  const varianceValue = isCounted ? round2((varianceSmall || 0) * avgCostPerSmall) : 0;

  const skuCode = String(raw.skuCode || "").trim();
  const optionSuffix = String(raw.optionSuffix || "A").trim().toUpperCase();

  const rawBreakdown =
    raw.countBreakdown && typeof raw.countBreakdown === "object" ? raw.countBreakdown : null;
  const countBreakdown = rawBreakdown
    ? {
        pairs: Array.isArray(rawBreakdown.pairs)
          ? rawBreakdown.pairs
              .slice(0, 50)
              .map((p) => ({
                count: Math.max(0, Number(p?.count || 0)),
                unitsPerGroup: Math.max(0, Number(p?.unitsPerGroup || 0)),
                note: String(p?.note || "").trim().slice(0, 120),
              }))
              .filter((p) => p.count > 0 || p.unitsPerGroup > 0 || p.note)
          : [],
        looseQty: Math.max(0, Number(rawBreakdown.looseQty || 0)),
        total: Math.max(0, Number(rawBreakdown.total || 0)),
      }
    : null;

  return {
    lineKey: String(raw.lineKey || `${skuCode}::${optionSuffix}`),
    skuCode,
    skuNameAr: String(raw.skuNameAr || skuCode).trim(),
    skuNameEn: String(raw.skuNameEn || raw.skuNameAr || skuCode).trim(),
    shortName: String(raw.shortName || "").trim(),
    productionLine: String(raw.productionLine || "").trim(),
    brandOwnership: String(raw.brandOwnership || "own_brand").trim(),
    hasMultiOptions: Boolean(raw.hasMultiOptions),
    optionSuffix,
    optionCode: String(raw.optionCode || `${skuCode}-${optionSuffix}`).trim(),
    optionNameAr: String(raw.optionNameAr || "").trim(),
    optionNameEn: String(raw.optionNameEn || "").trim(),
    largeUnitName: String(raw.largeUnitName || "كرتونة").trim(),
    smallUnit: String(raw.smallUnit || "عبوة").trim(),
    packagingRatio: ratio,
    expectedSmallQty: expectedSmall,
    expectedLargeQty: expectedLarge,
    isCounted,
    actualCartons,
    actualLooseUnits,
    actualSmallQty: actualSmall,
    actualLargeQty: actualLarge,
    varianceSmall,
    varianceLarge,
    isDiscrepant,
    avgCostPerSmall,
    varianceValue,
    notes: String(raw.notes || "").trim(),
    ...(countBreakdown && (countBreakdown.pairs.length > 0 || countBreakdown.looseQty > 0)
      ? { countBreakdown }
      : {}),
  };
}

function summarizeLines(lines = []) {
  let countedCount = 0;
  let uncountedCount = 0;
  let discrepancyCount = 0;
  let surplusLinesCount = 0;
  let shortageLinesCount = 0;
  let totalExpectedSmall = 0;
  let totalActualSmall = 0;
  let totalVarianceSmall = 0;
  let totalVarianceLarge = 0;
  let surplusValue = 0;
  let shortageValue = 0;

  lines.forEach((l) => {
    totalExpectedSmall = roundQty(totalExpectedSmall + l.expectedSmallQty);
    if (l.isCounted) {
      countedCount += 1;
      totalActualSmall = roundQty(totalActualSmall + (l.actualSmallQty || 0));
      totalVarianceSmall = roundQty(totalVarianceSmall + (l.varianceSmall || 0));
      totalVarianceLarge = roundQty(totalVarianceLarge + (l.varianceLarge || 0));
      if (l.isDiscrepant) {
        discrepancyCount += 1;
        if ((l.varianceSmall || 0) > 0) {
          surplusLinesCount += 1;
          surplusValue = round2(surplusValue + Math.max(0, l.varianceValue));
        } else {
          shortageLinesCount += 1;
          shortageValue = round2(shortageValue + Math.abs(Math.min(0, l.varianceValue)));
        }
      }
    } else {
      uncountedCount += 1;
    }
  });

  return {
    totalLines: lines.length,
    countedCount,
    uncountedCount,
    discrepancyCount,
    surplusLinesCount,
    shortageLinesCount,
    totalExpectedSmall,
    totalActualSmall,
    totalVarianceSmall,
    totalVarianceLarge,
    surplusValue,
    shortageValue,
    netVarianceValue: round2(surplusValue - shortageValue),
  };
}

function checkIsWorkingDay(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return true;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  // Egypt working week: Sunday (0) .. Thursday (4)
  return dow !== 5 && dow !== 6;
}

export const inventorySaveFgDailyStocktake = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const stocktakeDate = String(data.stocktakeDate || "").trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(stocktakeDate)) {
      throw new HttpsError("invalid-argument", "Valid stocktakeDate (YYYY-MM-DD) is required.");
    }
    const rawLines = Array.isArray(data.lines) ? data.lines : [];
    if (rawLines.length === 0) {
      throw new HttpsError("invalid-argument", "At least one product / packaging option line is required.");
    }

    const lines = rawLines.map(normalizeLine);
    const summary = summarizeLines(lines);
    const notes = String(data.notes || "").trim();
    const dateCompact = stocktakeDate.replace(/-/g, "");
    const stocktakeId = `FG-ST-${dateCompact}`;
    const queueId = `fg_stocktake_variance_${stocktakeId}`;
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const ssotStocktakeAudience = summary.discrepancyCount > 0
      ? await resolveSsotEventAudience(db, "fg_stocktake_variance", {
          fallbackRoles: ["general_admin"],
          fallbackIncludeGeneralAdmins: true,
          excludeUserId: actor.effectiveUserId,
        })
      : { enabled: true, targetUserIds: [], targetDepartmentIds: [], targetRoles: ["general_admin"], includeGeneralAdmins: true };

    const saved = await db.runTransaction(async (tx) => {
      // ─── READ PHASE ───
      const docRef = db.collection("fg_daily_stocktakes").doc(stocktakeId);
      const queueRef = db.collection("user_actions_queue").doc(queueId);
      const newerQuery = db
        .collection("fg_daily_stocktakes")
        .where("stocktakeDate", ">", stocktakeDate)
        .limit(1);
      const [docSnap, queueSnap, newerSnap] = await Promise.all([
        tx.get(docRef),
        tx.get(queueRef),
        tx.get(newerQuery),
      ]);

      const existing = docSnap.exists ? docSnap.data() : null;
      if (existing?.status === "approved") {
        throw new HttpsError(
          "failed-precondition",
          `Stocktake ${stocktakeId} is already approved by General Admin. Reopen it before editing.`
        );
      }
      if (!newerSnap.empty && !existing?.adminUnlockedForEdit && !caller.isGeneralAdmin) {
        const newerDate = newerSnap.docs[0]?.data()?.stocktakeDate || "later date";
        throw new HttpsError(
          "failed-precondition",
          `Previous date ${stocktakeDate} is locked because a stocktake for ${newerDate} is already saved. General Admin approval/unlock is required.`
        );
      }

      // Discrepancies or incomplete counts ALWAYS save as 'draft' until a General Admin approves them
      const hasDiscrepancy = summary.discrepancyCount > 0;
      const nextStatus =
        hasDiscrepancy || summary.uncountedCount > 0 ? "draft" : "matched";
      const prevTrail = Array.isArray(existing?.auditTrail) ? existing.auditTrail : [];
      const auditEntry = {
        id: `AUD-${Date.now()}`,
        action: existing ? "adjusted" : "created",
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        timestamp: nowIso,
        discrepancyCount: summary.discrepancyCount,
        note:
          notes ||
          (summary.discrepancyCount > 0
            ? `Saved as draft with ${summary.discrepancyCount} discrepant item(s)`
            : summary.uncountedCount > 0
              ? `Saved partial draft (${summary.uncountedCount} pending)`
              : "All items matched expected closure"),
      };

      const docPayload = {
        id: stocktakeId,
        stocktakeDate,
        isWorkingDay: checkIsWorkingDay(stocktakeDate),
        status: nextStatus,
        hasDiscrepancy,
        notes,
        lines,
        ...summary,
        savedAt: nowIso,
        createdBy: existing?.createdBy || actor.effectiveUserName,
        createdById: existing?.createdById || actor.effectiveUserId,
        createdAt: existing?.createdAt || nowIso,
        updatedBy: actor.effectiveUserName,
        updatedById: actor.effectiveUserId,
        updatedAt: nowIso,
        auditTrail: [...prevTrail, auditEntry],
      };

      // ─── WRITE PHASE ───
      tx.set(docRef, docPayload, { merge: true });

      if (summary.discrepancyCount > 0 && ssotStocktakeAudience.enabled) {
        const isNotifOnly = ssotStocktakeAudience.kindOverride === "notification";
        const targetRef = isNotifOnly
          ? db.collection("system_notifications").doc(`notif_fg_st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`)
          : queueRef;
        tx.set(
          targetRef,
          {
            id: targetRef.id,
            ...(isNotifOnly
              ? { type: "fg_stocktake_variance", readBy: [] }
              : { actionType: "fg_stocktake_variance", docId: stocktakeId, status: "pending" }),
            docNumber: stocktakeId,
            title: `مراجعة واعتماد فروقات جرد المنتج التام ليوم ${stocktakeDate} (${summary.discrepancyCount} بند)`,
            titleEn: `Review & Approve FG Daily Stocktake Variances for ${stocktakeDate} (${summary.discrepancyCount} items)`,
            message: `تم حفظ مسودة جرد ${stocktakeId} بواسطة ${actor.effectiveUserName} مع وجود ${summary.discrepancyCount} بند بفروقات بانتظار اعتماد المسؤول العام.`,
            messageEn: `${actor.effectiveUserName} saved stocktake draft ${stocktakeId} with ${summary.discrepancyCount} discrepant item(s) awaiting General Admin approval.`,
            targetModule: "production",
            targetTab: "fg_balances",
            highlightId: stocktakeId,
            targetUserId: ssotStocktakeAudience.targetUserIds[0] || "",
            targetUserIds: ssotStocktakeAudience.targetUserIds,
            targetDepartmentIds: ssotStocktakeAudience.targetDepartmentIds,
            targetRoles: ssotStocktakeAudience.targetRoles,
            includeGeneralAdmins: ssotStocktakeAudience.includeGeneralAdmins,
            createdAt: !isNotifOnly && queueSnap.exists ? queueSnap.data()?.createdAt || nowIso : nowIso,
            createdBy: actor.effectiveUserId,
            createdByName: actor.effectiveUserName,
            updatedAt: nowIso,
            metadata: {
              stocktakeId,
              stocktakeDate,
              discrepancyCount: summary.discrepancyCount,
              surplusLinesCount: summary.surplusLinesCount,
              shortageLinesCount: summary.shortageLinesCount,
              netVarianceValue: summary.netVarianceValue,
            },
          },
          { merge: true }
        );
      } else if (queueSnap.exists) {
        tx.set(
          queueRef,
          {
            status: "resolved",
            resolutionOutcome: "matched_on_recount",
            resolvedAt: nowIso,
            resolvedBy: actor.effectiveUserName,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: existing ? "fg_daily_stocktake_adjusted" : "fg_daily_stocktake_saved",
        module: "production",
        collectionName: "fg_daily_stocktakes",
        docId: stocktakeId,
        actor,
        summary: `Saved FG daily stocktake ${stocktakeId}: ${summary.discrepancyCount} discrepancies across ${summary.totalLines} lines`,
        before: existing ? { status: existing.status, discrepancyCount: existing.discrepancyCount } : null,
        after: { status: nextStatus, discrepancyCount: summary.discrepancyCount, totalVarianceLarge: summary.totalVarianceLarge },
      });

      return docPayload;
    });

    if (summary.discrepancyCount > 0 && ssotStocktakeAudience.enabled && ssotStocktakeAudience.targetUserIds.length > 0) {
      try {
        await sendFcmPushToUsers(db, {
          targetUserIds: ssotStocktakeAudience.targetUserIds,
          includeGeneralAdmins: false,
          excludeUserId: actor.effectiveUserId,
          title: `مراجعة واعتماد فروقات جرد المنتج التام ليوم ${stocktakeDate} (${summary.discrepancyCount} بند)`,
          body: `تم حفظ مسودة جرد ${stocktakeId} بواسطة ${actor.effectiveUserName} مع وجود ${summary.discrepancyCount} بند بفروقات بانتظار اعتماد المسؤول العام.`,
          targetModule: "production",
          targetTab: "fg_balances",
          highlightId: stocktakeId,
          actionType: "fg_stocktake_variance",
          priority: ssotStocktakeAudience.kindOverride === "notification" ? "normal" : "high",
          tag: queueId,
        });
      } catch (pushErr) {
        console.warn("FCM push failed for fg_stocktake_variance:", pushErr?.message || pushErr);
      }
    }

    return { success: true, stocktake: saved };
  }
);

export const inventoryApproveFgDailyStocktake = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const stocktakeId = String(data.stocktakeId || "").trim();
    const approvalNotes = String(data.approvalNotes || "").trim();
    const adjustedLinesRaw = Array.isArray(data.lines) ? data.lines : null;

    if (!stocktakeId) {
      throw new HttpsError("invalid-argument", "stocktakeId is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const queueId = `fg_stocktake_variance_${stocktakeId}`;

    // Pre-fetch SKU/pallet/BOM cost context only if any discrepant line lacks avgCostPerSmall (I10 fallback)
    const preSnap = await db.collection("fg_daily_stocktakes").doc(stocktakeId).get();
    const candidateLines = adjustedLinesRaw || (preSnap.exists ? preSnap.data()?.lines : []) || [];
    const needsFallbackCost = candidateLines.some((raw) => {
      const n = normalizeLine(raw);
      return n.isDiscrepant && n.avgCostPerSmall <= 0;
    });

    let costCtx = null;
    if (needsFallbackCost) {
      const [prodsSnap, palletsSnap, bomsSnap, irsSnap, itemsSnap, grnsSnap] = await Promise.all([
        db.collection("finished_products").get(),
        db.collection("staged_floor_pallets").get(),
        db.collection("bom_recipes").get(),
        db.collection("intermediate_recipes").get(),
        db.collection("items").get(),
        db.collection("goods_receipts").get(),
      ]);
      const finishedProducts = prodsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const stagedPallets = palletsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const bomRecipes = bomsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const intermediateRecipes = irsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const itemsMaster = itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const goodsReceipts = grnsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const prodsByCode = {};
      finishedProducts.forEach((p) => {
        if (p.code) prodsByCode[String(p.code).trim()] = p;
        if (p.id) prodsByCode[String(p.id).trim()] = p;
      });
      costCtx = {
        prodsByCode,
        stagedPallets,
        bomRecipes,
        intermediateRecipes,
        itemsMaster,
        goodsReceipts,
        bomIndexes: buildBomCostLookupIndexes({ itemsMaster, goodsReceipts, intermediateRecipes }),
      };
    }

    const approvedDoc = await db.runTransaction(async (tx) => {
      // ─── READ PHASE (ALL tx.get BEFORE WRITES) ───
      const docRef = db.collection("fg_daily_stocktakes").doc(stocktakeId);
      const queueRef = db.collection("user_actions_queue").doc(queueId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const overrideRef = db.collection("user_overrides").doc(caller.erpUserId);

      const [docSnap, queueSnap, linksSnap, overrideSnap] = await Promise.all([
        tx.get(docRef),
        tx.get(queueRef),
        tx.get(linksRef),
        tx.get(overrideRef),
      ]);

      if (!caller.isGeneralAdmin) {
        throw new HttpsError(
          "permission-denied",
          "Approving FG daily stocktake inconsistencies requires General Admin privileges."
        );
      }

      if (!docSnap.exists) {
        throw new HttpsError("not-found", `FG stocktake ${stocktakeId} not found.`);
      }
      const existing = docSnap.data() || {};
      if (existing.status === "approved") {
        throw new HttpsError("failed-precondition", `Stocktake ${stocktakeId} is already approved.`);
      }

      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const fgInvCode =
        accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
        accountingLinks?.finishedGoodsInventoryAccount?.code ||
        "1020203";
      const shortageCode =
        accountingLinks?.fgStocktakeShortageAccount?.primaryCode ||
        accountingLinks?.fgStocktakeShortageAccount?.code ||
        "3020210";
      const surplusCode =
        accountingLinks?.fgStocktakeSurplusAccount?.primaryCode ||
        accountingLinks?.fgStocktakeSurplusAccount?.code ||
        "4010205";

      const coaFgRef = db.collection("chart_of_accounts").doc(fgInvCode);
      const coaShortRef = db.collection("chart_of_accounts").doc(shortageCode);
      const coaSurpRef = db.collection("chart_of_accounts").doc(surplusCode);
      const dateCompact = String(existing.stocktakeDate || stocktakeId.replace("FG-ST-", "")).replace(/-/g, "");
      const jeId = `JE-FGST-${dateCompact}`;
      const jeRef = db.collection("journal_entries").doc(jeId);

      const [coaFgSnap, coaShortSnap, coaSurpSnap, jeSnap] = await Promise.all([
        tx.get(coaFgRef),
        tx.get(coaShortRef),
        tx.get(coaSurpRef),
        tx.get(jeRef),
      ]);

      const lines = (adjustedLinesRaw || existing.lines || []).map((raw) => {
        const base = normalizeLine(raw);
        if (base.isDiscrepant && base.avgCostPerSmall <= 0 && costCtx) {
          const prod = costCtx.prodsByCode[base.skuCode] || null;
          const costPerLarge = resolveBestSameSkuCostPerLarge({
            ratio: base.packagingRatio,
            prod,
            productIds: [base.skuCode, prod?.id, prod?.code].filter(Boolean),
            optSuffix: base.optionSuffix || "A",
            stagedPallets: costCtx.stagedPallets,
            bomRecipes: costCtx.bomRecipes,
            intermediateRecipes: costCtx.intermediateRecipes,
            itemsMaster: costCtx.itemsMaster,
            goodsReceipts: costCtx.goodsReceipts,
            bomIndexes: costCtx.bomIndexes,
          });
          if (costPerLarge > 0) {
            return normalizeLine({
              ...raw,
              avgCostPerSmall: Math.round((costPerLarge / Math.max(1, base.packagingRatio)) * 10000) / 10000,
            });
          }
        }
        return base;
      });
      const summary = summarizeLines(lines);
      if (summary.uncountedCount > 0) {
        throw new HttpsError(
          "failed-precondition",
          `Cannot approve stocktake ${stocktakeId}: ${summary.uncountedCount} item(s) still have pending counts. Complete or autofill all rows first.`
        );
      }

      const postJe = summary.surplusValue >= 0.01 || summary.shortageValue >= 0.01;
      const fgInvNameAr = coaFgSnap.exists
        ? coaFgSnap.data()?.nameAr || "مخزون الإنتاج التام"
        : "مخزون الإنتاج التام";
      const shortageNameAr = coaShortSnap.exists
        ? coaShortSnap.data()?.nameAr || "عجز وفروق تسوية جرد المنتج التام"
        : "عجز وفروق تسوية جرد المنتج التام";
      const surplusNameAr = coaSurpSnap.exists
        ? coaSurpSnap.data()?.nameAr || "أرباح وفروق تسوية جرد المنتج التام"
        : "أرباح وفروق تسوية جرد المنتج التام";

      const auditEntry = {
        id: `AUD-${Date.now()}`,
        action: "approved",
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        timestamp: nowIso,
        discrepancyCount: summary.discrepancyCount,
        note: approvalNotes || `Approved by Admin (${summary.discrepancyCount} discrepancies)`,
      };

      const nextDoc = {
        ...existing,
        status: "approved",
        hasDiscrepancy: summary.discrepancyCount > 0,
        adminUnlockedForEdit: false,
        lines,
        ...summary,
        savedAt: existing.savedAt || existing.updatedAt || nowIso,
        approvalNotes,
        approvedBy: actor.effectiveUserName,
        approvedById: actor.effectiveUserId,
        approvedAt: nowIso,
        jeId: postJe ? jeId : "",
        updatedBy: actor.effectiveUserName,
        updatedById: actor.effectiveUserId,
        updatedAt: nowIso,
        auditTrail: [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry],
      };

      // ─── WRITE PHASE ───
      if (postJe) {
        if (summary.shortageValue >= 0.01 && !coaShortSnap.exists) {
          tx.set(
            coaShortRef,
            {
              code: shortageCode,
              nameAr: shortageNameAr,
              nameEn: "FG Stocktake Shortage Expense",
              level: 4,
              type: "sub",
              parentCode: "30202",
              parentAccountId: "30202",
              statement: "income_statement",
              reportCategory: "admin_expense",
              nature: "debit",
              isActive: true,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        if (summary.surplusValue >= 0.01 && !coaSurpSnap.exists) {
          tx.set(
            coaSurpRef,
            {
              code: surplusCode,
              nameAr: surplusNameAr,
              nameEn: "FG Stocktake Surplus Revenue",
              level: 4,
              type: "sub",
              parentCode: "40102",
              parentAccountId: "40102",
              statement: "income_statement",
              reportCategory: "other_revenue_expense",
              nature: "credit",
              isActive: true,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }

        const jeLines = [];
        if (summary.surplusValue >= 0.01) {
          jeLines.push({
            accountCode: fgInvCode,
            accountNameAr: fgInvNameAr,
            nature: "debit",
            debit: summary.surplusValue,
            credit: 0,
            notes: `فائض جرد يومي للمنتج التام (${stocktakeId})`,
          });
          jeLines.push({
            accountCode: surplusCode,
            accountNameAr: surplusNameAr,
            nature: "credit",
            debit: 0,
            credit: summary.surplusValue,
            notes: `إيراد تسوية فائض جرد المنتج التام (${stocktakeId})`,
          });
        }
        if (summary.shortageValue >= 0.01) {
          jeLines.push({
            accountCode: shortageCode,
            accountNameAr: shortageNameAr,
            nature: "debit",
            debit: summary.shortageValue,
            credit: 0,
            notes: `مصروف تسوية عجز جرد المنتج التام (${stocktakeId})`,
          });
          jeLines.push({
            accountCode: fgInvCode,
            accountNameAr: fgInvNameAr,
            nature: "credit",
            debit: 0,
            credit: summary.shortageValue,
            notes: `تخفيض مخزون المنتج التام بعجز الجرد (${stocktakeId})`,
          });
        }

        const totalDebit = round2(summary.surplusValue + summary.shortageValue);
        const jePayload = {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "fg_daily_stocktake",
          sourceDocId: stocktakeId,
          docLabelAr: "قيد تسوية فروقات جرد المنتج التام اليومي",
          docLabelEn: "FG Daily Stocktake Variance Journal Entry",
          entryDate: existing.stocktakeDate || nowIso.slice(0, 10),
          descriptionAr: `تسوية فروقات جرد المنتج التام (${stocktakeId}) — فائض: ${summary.surplusValue} ج.م | عجز: ${summary.shortageValue} ج.م`,
          descriptionEn: `FG daily stocktake adjustment (${stocktakeId})`,
          referenceNumber: stocktakeId,
          status: "posted",
          isReversed: false,
          isTaxOfficial: false,
          lines: jeLines,
          totalDebit,
          totalCredit: totalDebit,
          isBalanced: true,
          createdAt: jeSnap.exists ? jeSnap.data()?.createdAt || nowIso : nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserName,
        };
        assertBalancedJournalEntryServer(jePayload);
        tx.set(jeRef, jePayload);
      }

      tx.set(docRef, nextDoc);

      if (queueSnap.exists) {
        tx.set(
          queueRef,
          {
            status: "resolved",
            resolutionOutcome: "approved_by_admin",
            resolvedAt: nowIso,
            resolvedBy: actor.effectiveUserName,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: "fg_daily_stocktake_approved",
        module: "production",
        collectionName: "fg_daily_stocktakes",
        docId: stocktakeId,
        actor,
        summary: `Approved FG stocktake ${stocktakeId} (${summary.discrepancyCount} variances, Surplus=${summary.surplusValue}, Shortage=${summary.shortageValue})`,
        before: { status: existing.status },
        after: { status: "approved", jeId: postJe ? jeId : "" },
      });

      return nextDoc;
    });

    await reconcilePendingStockDispatchesCore(db, actor).catch((e) =>
      console.error("Post-stocktake-approve stock reconcile warn:", e)
    );

    return { success: true, stocktake: approvedDoc };
  }
);

export const inventoryReopenFgDailyStocktake = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can reopen an approved FG stocktake.");
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const stocktakeId = String(data.stocktakeId || "").trim();
    const reason = String(data.reason || "").trim();
    if (!stocktakeId || !reason) {
      throw new HttpsError("invalid-argument", "stocktakeId and written reason are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const docRef = db.collection("fg_daily_stocktakes").doc(stocktakeId);
      const queueRef = db.collection("user_actions_queue").doc(`fg_stocktake_variance_${stocktakeId}`);
      const docSnap = await tx.get(docRef);
      if (!docSnap.exists) {
        throw new HttpsError("not-found", `FG stocktake ${stocktakeId} not found.`);
      }
      const existing = docSnap.data() || {};
      if (existing.status !== "approved") {
        throw new HttpsError("failed-precondition", `Stocktake ${stocktakeId} is not approved.`);
      }
      const hasDispatchedFromStLots = Object.values(existing.stocktakeLotTracking || {}).some(
        (tr) => Number(tr?.dispatchedQtyLarge || 0) > 0.001
      );
      if (hasDispatchedFromStLots) {
        throw new HttpsError(
          "failed-precondition",
          `Cannot reopen ${stocktakeId} because dispatches have already deducted stocktake lots from it.`
        );
      }
      const jeRef = existing.jeId ? db.collection("journal_entries").doc(existing.jeId) : null;
      const [queueSnap, jeSnap] = await Promise.all([
        tx.get(queueRef),
        jeRef ? tx.get(jeRef) : Promise.resolve(null),
      ]);

      if (jeSnap?.exists) {
        const jeData = { id: jeSnap.id, ...jeSnap.data() };
        if (jeData.status !== "reversed" && !jeData.isReversed) {
          const revJe = buildServerReversalJournalEntry(jeData, reason, actor.effectiveUserName);
          tx.update(jeRef, {
            status: "reversed",
            isReversed: true,
            reversalReason: reason,
            reversedBy: actor.effectiveUserName,
            reversedAt: nowIso,
            updatedAt: nowIso,
          });
          if (revJe) {
            tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
          }
        }
      }

      const hasDiscrepancy = (existing.discrepancyCount || 0) > 0;
      const nextStatus =
        hasDiscrepancy || (existing.uncountedCount || 0) > 0 ? "draft" : "matched";
      const auditEntry = {
        id: `AUD-${Date.now()}`,
        action: "reopened",
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        timestamp: nowIso,
        note: reason,
      };

      tx.update(docRef, {
        status: nextStatus,
        hasDiscrepancy,
        adminUnlockedForEdit: true,
        reopenedBy: actor.effectiveUserName,
        reopenedAt: nowIso,
        reopenReason: reason,
        jeId: "",
        updatedAt: nowIso,
        auditTrail: [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry],
      });

      if ((existing.discrepancyCount || 0) > 0) {
        tx.set(
          queueRef,
          {
            status: "pending",
            updatedAt: nowIso,
          },
          { merge: true }
        );
      } else if (queueSnap.exists) {
        tx.set(queueRef, { status: "completed", completedAt: nowIso, updatedAt: nowIso }, { merge: true });
      }

      writeAuditLogInTx(tx, db, {
        action: "fg_daily_stocktake_reopened",
        module: "production",
        collectionName: "fg_daily_stocktakes",
        docId: stocktakeId,
        actor,
        summary: `Reopened approved FG stocktake ${stocktakeId}: ${reason}`,
        before: { status: "approved", jeId: existing.jeId || "" },
        after: { status: nextStatus },
      });
    });

    return { success: true, stocktakeId };
  }
);

export const inventoryToggleFgStocktakeUnlock = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can unlock/lock previous stocktake dates.");
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const stocktakeDate = String(data.stocktakeDate || "").trim().slice(0, 10);
    const unlock = data.unlock !== false;
    const reason = String(data.reason || "").trim() || (unlock ? "General Admin unlocked prior date for edit" : "General Admin re-locked prior date");

    if (!/^\d{4}-\d{2}-\d{2}$/.test(stocktakeDate)) {
      throw new HttpsError("invalid-argument", "Valid stocktakeDate (YYYY-MM-DD) is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const dateCompact = stocktakeDate.replace(/-/g, "");
    const stocktakeId = `FG-ST-${dateCompact}`;

    await db.runTransaction(async (tx) => {
      const docRef = db.collection("fg_daily_stocktakes").doc(stocktakeId);
      const docSnap = await tx.get(docRef);
      const existing = docSnap.exists ? docSnap.data() : null;
      if (existing?.status === "approved") {
        throw new HttpsError("failed-precondition", `Stocktake ${stocktakeId} is approved. Reopen it first.`);
      }

      const prevTrail = Array.isArray(existing?.auditTrail) ? existing.auditTrail : [];
      const auditEntry = {
        id: `AUD-${Date.now()}`,
        action: unlock ? "admin_unlocked" : "admin_relocked",
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        timestamp: nowIso,
        note: reason,
      };

      if (existing) {
        tx.update(docRef, {
          adminUnlockedForEdit: unlock,
          unlockedBy: unlock ? actor.effectiveUserName : "",
          unlockedAt: unlock ? nowIso : "",
          unlockReason: reason,
          updatedAt: nowIso,
          auditTrail: [...prevTrail, auditEntry],
        });
      } else {
        tx.set(docRef, {
          id: stocktakeId,
          stocktakeDate,
          isWorkingDay: checkIsWorkingDay(stocktakeDate),
          status: "draft",
          hasDiscrepancy: false,
          adminUnlockedForEdit: unlock,
          unlockedBy: unlock ? actor.effectiveUserName : "",
          unlockedAt: unlock ? nowIso : "",
          unlockReason: reason,
          lines: [],
          totalLines: 0,
          countedCount: 0,
          uncountedCount: 0,
          discrepancyCount: 0,
          createdBy: actor.effectiveUserName,
          createdById: actor.effectiveUserId,
          createdAt: nowIso,
          updatedBy: actor.effectiveUserName,
          updatedById: actor.effectiveUserId,
          updatedAt: nowIso,
          auditTrail: [auditEntry],
        });
      }

      writeAuditLogInTx(tx, db, {
        action: unlock ? "fg_daily_stocktake_unlocked" : "fg_daily_stocktake_relocked",
        module: "production",
        collectionName: "fg_daily_stocktakes",
        docId: stocktakeId,
        actor,
        summary: `${unlock ? "Unlocked" : "Re-locked"} FG stocktake date ${stocktakeDate}: ${reason}`,
        before: { adminUnlockedForEdit: Boolean(existing?.adminUnlockedForEdit) },
        after: { adminUnlockedForEdit: unlock },
      });
    });

    return { success: true, stocktakeId, adminUnlockedForEdit: unlock };
  }
);

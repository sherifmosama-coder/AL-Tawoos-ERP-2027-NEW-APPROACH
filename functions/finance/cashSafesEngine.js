/**
 * Server-Side Atomic Treasury & Cash Safes Transactional Engine
 * - Runs all Cash Voucher, Approval/Rejection, Inter-Safe Transfer, Banknote Exchange,
 *   Physical Safe Count Audit, Voucher Reversal & Metadata Edit flows inside Firestore `runTransaction`.
 * - Reads live safe wallets & custody ledgers atomically before mutating balances.
 * - Appends immutable `audit_logs` inside the exact same transaction.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import {
  SUSPENSE_GL_CODE,
  ensureSuspenseGlExists,
  resolveEffectiveAccountingDateServer,
  isEligibleCustodyBankAccountServer,
} from "./glRoutingEngine.js";
import { buildBankJournalEntryPayload } from "./bankTransactionHelpers.js";
import {
  EGP_DENOMINATIONS,
  CASH_TRANSACTION_TYPES,
  CORPORATE_BANK_ACCOUNTS,
  round2,
  calculateBanknoteTotal,
  validateBanknoteMatch,
  checkSufficientBanknotes,
  normalizeAccountAttributesServer,
  applyCustodyLedgerUpdateInTx,
} from "./financeValidators.js";
import {
  prefetchClientAllocationContext,
  readClientAllocationSnapsInTx,
  applyClientAllocationWritesInTx,
  prefetchClientReversalContext,
  readClientReversalSnapsInTx,
  applyClientReversalWritesInTx,
} from "./clientReceivablesEngine.js";
import { ensureCustomerAdvancesCoaExists } from "../sales/salesAccountingEngine.js";
import { restoreDuesBatchTranchesInTx, ensureSupplierAdvancesCoaExists } from "./duesSettlementEngine.js";

const CUSTODY_VOUCHER_TYPES = new Set([
  "custody_issue",
  "custody_settle",
  "salary_advance",
  "advance_settle",
]);

/**
 * Determines whether a cash_safes document represents a virtual safe
 * (E-Wallet or InstaPay account) that does not track physical banknotes.
 */
export function isVirtualSafeDoc(safeData) {
  if (!safeData) return false;
  return (
    safeData.safeType === "e_wallet" ||
    safeData.safeType === "instapay" ||
    safeData.isVirtual === true
  );
}

/**
 * Resolves the GL account code & Arabic name for electronic wallet / InstaPay transfer fees.
 */
export function resolveVirtualSafeFeeGl(accountingLinks = null) {
  const code =
    String(
      accountingLinks?.bankFeesAccount?.primaryCode ||
        accountingLinks?.bankFeesAccount?.code ||
        accountingLinks?.bankChargesAccount?.primaryCode ||
        accountingLinks?.bankChargesAccount?.code ||
        "3020301"
    ).trim() || "3020301";
  const nameAr =
    accountingLinks?.bankFeesAccount?.nameAr ||
    accountingLinks?.bankChargesAccount?.nameAr ||
    "عمولات ومصاريف بنكية وتحويلات إلكترونية";
  return { code, nameAr };
}

/**
 * Builds the `.2` child fee voucher document for a virtual safe transaction.
 */
function buildFeeChildVoucherDoc({
  parentVoucherId,
  safeId,
  feeAmount,
  currency = "EGP",
  exchangeRate = 1,
  feeGl,
  transferRef = "",
  counterpartyHandle = "",
  date,
  accountingMonth,
  effectiveAccountingDate,
  actor,
  balanceAfter,
  nowIso,
}) {
  const childId = `${parentVoucherId}.2`;
  const roundedFee = round2(Math.max(0, Number(feeAmount) || 0));
  const roundedFeeEgp = round2(currency === "EGP" ? roundedFee : roundedFee * (Number(exchangeRate) || 1));
  return {
    id: childId,
    safeId,
    type: "disbursement",
    typeAr: "عمولة تحويل / محفظة إلكترونية",
    typeEn: "Wallet / Transfer Fee",
    direction: "out",
    status: "posted",
    isFeeChild: true,
    parentVoucherId,
    amount: roundedFee,
    currency,
    exchangeRate: Number(exchangeRate) || 1,
    amountInEGP: roundedFeeEgp,
    denominations: {},
    mainAccount: feeGl.code,
    mainAccountAr: feeGl.nameAr,
    description: `عمولة عملية (${parentVoucherId})${transferRef ? ` - مرجع ${transferRef}` : ""}`,
    transferRef: transferRef || "",
    counterpartyHandle: counterpartyHandle || "",
    date,
    accountingMonth,
    effectiveAccountingDate,
    fiscalYear: Number(String(date || nowIso).slice(0, 4)) || new Date().getFullYear(),
    fiscalPeriod: String(date || nowIso).slice(0, 7),
    isTaxOfficial: false,
    taxDocumentType: "no_document",
    allocatedAmount: 0,
    unallocatedAmount: 0,
    issuedByUserId: actor.effectiveUserId,
    issuedByName: actor.effectiveUserName,
    approvedByUserId: actor.effectiveUserId,
    approvedByName: actor.effectiveUserName,
    approvedAt: nowIso,
    balanceAfter: round2(balanceAfter),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Pure guard: prevents generic cash disbursements/receipts from bypassing
 * the Custodies & Advances SSOT workflow by targeting GL 1020401 (or configured
 * custody/advance control GL codes).
 */
export function assertNotGenericCustodyGl(
  type,
  mainCode = "",
  parentCode = "",
  accountingLinks = null
) {
  if (CUSTODY_VOUCHER_TYPES.has(String(type || "").trim())) return;
  const blockedCodes = new Set(["1020401"]);
  const custCode = String(
    accountingLinks?.custodiesAccount?.primaryCode ||
      accountingLinks?.custodiesAccount?.code ||
      ""
  ).trim();
  const advCode = String(
    accountingLinks?.advancesAccount?.primaryCode ||
      accountingLinks?.advancesAccount?.code ||
      ""
  ).trim();
  if (custCode) blockedCodes.add(custCode);
  if (advCode) blockedCodes.add(advCode);

  const m = String(mainCode || "").trim();
  const p = String(parentCode || "").trim();
  if (blockedCodes.has(m) || blockedCodes.has(p)) {
    throw new HttpsError(
      "failed-precondition",
      "Employee Custodies & Advances (1020401) must be issued through Custodies & Advances (+ Issue Custody), not generic disbursement."
    );
  }
}

function buildSafeUpdatePayload(currency, balanceVal, denominationsMap, nowIso) {
  const payload = {
    [`balances.${currency}.currentBalance`]: balanceVal,
    [`balances.${currency}.denominations`]: denominationsMap,
    updatedAt: nowIso,
  };
  if (currency === "EGP") {
    payload.currentBalance = balanceVal;
    payload.balance = balanceVal;
    payload.denominations = denominationsMap;
  }
  return payload;
}

function validateAndComputeSafeMutation({
  safeData,
  safeId,
  currency,
  numAmount,
  denominations = {},
  isOutflow,
  isInflow,
  allowOverdraft = false,
  skipBanknotes = false,
}) {
  const currWallet = safeData.balances?.[currency] || {
    currentBalance: 0,
    denominations: {},
  };
  const currentBal = Number(currWallet.currentBalance) || 0;
  const currentDenoms = { ...(currWallet.denominations || {}) };

  if (isOutflow) {
    if (currentBal < numAmount && !allowOverdraft) {
      throw new HttpsError(
        "failed-precondition",
        `رصيد الخزينة الحالي (${currentBal.toLocaleString()} ${currency}) لا يكفي لصرف مبلغ (${numAmount.toLocaleString()} ${currency})`
      );
    }
    if (currency === "EGP" && !skipBanknotes) {
      const denomSum = calculateBanknoteTotal(denominations);
      if (denomSum > 0) {
        const sufficiency = checkSufficientBanknotes(currentDenoms, denominations, true);
        if (!sufficiency.isSufficient && !allowOverdraft) {
          const detailStr = sufficiency.shortages
            .map((s) => `فئة ${s.denom} ج (المطلوب: ${s.requested}، المتوفر: ${s.available})`)
            .join("، ");
          throw new HttpsError(
            "failed-precondition",
            `الفئات الورقية المتوفرة بالخزينة لا تكفي لإتمام الصرف: ${detailStr}`
          );
        }
      }
    }
  } else if (isInflow && currency === "EGP" && !skipBanknotes) {
    const sufficiency = checkSufficientBanknotes(currentDenoms, denominations, false);
    if (!sufficiency.isSufficient) {
      const detailStr = sufficiency.shortages
        .map((s) => `فئة ${s.denom} ج (المطلوب ردها كفكة: ${s.requested}، المتوفر بالخزينة: ${s.available})`)
        .join("، ");
      throw new HttpsError(
        "failed-precondition",
        `الفئات الورقية المتوفرة بالخزينة لا تكفي لرد الفكة المطلوبة: ${detailStr}`
      );
    }
  }

    const newBal = isOutflow
    ? round2(currentBal - numAmount)
    : isInflow
      ? round2(currentBal + numAmount)
      : round2(currentBal);

  const newDenoms = { ...currentDenoms };
  if (currency === "EGP" && !skipBanknotes) {
    for (const denom of EGP_DENOMINATIONS) {
      const count = Number(denominations?.[denom]) || 0;
      const existing = Number(newDenoms[denom]) || 0;
      if (isOutflow) {
        newDenoms[denom] = Math.max(0, existing - count);
      } else if (isInflow) {
        newDenoms[denom] = Math.max(0, existing + count);
      }
    }
  }

  return { newBal, newDenoms, safeId };
}

function normalizeServerVoucherId({ customVoucherId, type, safeId, now }) {
  if (customVoucherId) return String(customVoucherId).trim();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  if (type === "custody_issue" || type === "salary_advance") {
    const prefix = type === "custody_issue" ? "CUS" : "ADV";
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return `${prefix}-${safeId}-${yy}${mm}${dd}-${randSuffix}`;
  }
  return `VCH-${safeId}-${dateStr}-${randSuffix}`;
}

export const financePostCashVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const safeId = String(data.safeId || "").trim();
    const type = String(data.type || "disbursement").trim();
    const numAmount = Number(data.amount);
    const currency = String(data.currency || "EGP").trim() || "EGP";
    const exchangeRate = Number(data.exchangeRate) || 1;
    const denominations = data.denominations || {};
    const mainAccount = String(data.mainAccount || "").trim();
    const subAccountId = data.subAccountId || null;
    const subAccountName = String(data.subAccountName || "");
    const targetSafeId = data.targetSafeId || null;
    const requiresApproval = Boolean(data.requiresApproval);
    const description = String(data.description || "").trim();
    const attachments = Array.isArray(data.attachments) ? data.attachments : [];
    const targetCustodyId = data.targetCustodyId || null;
    const targetAdvanceId = data.targetAdvanceId || null;
    const bankReleaseMethod = String(data.bankReleaseMethod || "cash_withdrawal").trim();
    const chequeNumber = String(data.chequeNumber || "").trim();
    const chequeDueDate = String(data.chequeDueDate || "").trim();
    const bankRefNumber = String(data.bankRefNumber || "").trim();
    const requestedAccountingMonth = String(data.accountingMonth || "").trim().slice(0, 7);
    const feeAmount = round2(Math.max(0, Number(data.feeAmount) || 0));
    const transferRef = String(data.transferRef || "").trim();
    const counterpartyHandle = String(data.counterpartyHandle || "").trim();

    if (!safeId) {
      throw new HttpsError("invalid-argument", "Safe or bank identifier is required.");
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      throw new HttpsError("invalid-argument", "يرجى إدخال مبلغ صحيح أكبر من الصفر");
    }
    const typesRequiringDescription = new Set([
      "disbursement",
      "supplier_payment",
      "collection",
      "custody_issue",
      "salary_advance",
    ]);
    if (typesRequiringDescription.has(type) && description.length < 3) {
      throw new HttpsError(
        "invalid-argument",
        "يرجى إدخال بيان ووصف واضح للمعاملة (3 أحرف على الأقل)."
      );
    }

    const isBank = safeId.startsWith("BANK-") || Boolean(data.isBankAccount);
    const typeConfig =
      CASH_TRANSACTION_TYPES.find((t) => t.id === type) || CASH_TRANSACTION_TYPES[0];
    const isOutflow = typeConfig.direction === "out";
    const isInflow = typeConfig.direction === "in";

    const rawDraftMode = String(data.draftMode || "").trim();
    const draftMode =
      isOutflow &&
      !isBank &&
      (rawDraftMode === "final_je_posted" || rawDraftMode === "future_unposted")
        ? rawDraftMode
        : "";

    // Note: Banknote match validation is performed inside the transaction after loading
    // the safe document so virtual safes (e_wallet / instapay) can skip banknotes cleanly.

    const now = new Date();
    const nowIso = now.toISOString();
    const voucherId = normalizeServerVoucherId({
      customVoucherId: data.customVoucherId,
      type,
      safeId,
      now,
    });
    const finalSsotId = data.ssotId || voucherId;

    const fiscalYear = now.getFullYear();
    const fiscalPeriod = nowIso.slice(0, 7);

    const db = getFirestore();

    const preparedDuesBatchId = String(data.preparedDuesBatchId || "").trim();
    const preBatchSnap = preparedDuesBatchId
      ? await db.collection("dues_batches").doc(preparedDuesBatchId).get()
      : null;
    const preBatchData = preBatchSnap?.exists ? preBatchSnap.data() || null : null;

    let effectiveClientAllocInput = data.clientAllocation || null;
    if (
      !effectiveClientAllocInput &&
      preBatchData?.voucherKind === "client_collection" &&
      Array.isArray(preBatchData.allocations) &&
      preBatchData.allocations.length > 0
    ) {
      effectiveClientAllocInput = {
        mode: "invoices",
        clientId: preBatchData.clientId || subAccountId,
        allocations: preBatchData.allocations.map((a) => ({
          docId: a.docId,
          amount: Number(a.amount) || 0,
        })),
      };
    }

    const hasCustodySideEffect = Boolean(subAccountId && CUSTODY_VOUCHER_TYPES.has(type));
    const clientPrefetch =
      type === "collection" && effectiveClientAllocInput
        ? await prefetchClientAllocationContext(db, {
            ...effectiveClientAllocInput,
            clientId: effectiveClientAllocInput.clientId || subAccountId,
          })
        : null;
    if (clientPrefetch) {
      await ensureCustomerAdvancesCoaExists(db);
    }
    if (mainAccount === "1020407") {
      await ensureSupplierAdvancesCoaExists(db);
    }
    const autoRoutedTypes = new Set([
      "supplier_payment",
      "collection",
      "client_collection",
      "custody_issue",
      "custody_settle",
      "salary_advance",
      "advance_settle",
      "safe_transfer",
      "change_exchange",
      "balance_adjustment",
    ]);
    const normalizedInputMainAccount =
      mainAccount || (!autoRoutedTypes.has(type) ? SUSPENSE_GL_CODE : "");
    if (normalizedInputMainAccount === SUSPENSE_GL_CODE) {
      await ensureSuspenseGlExists(db);
    }

    // Resolve COA hierarchy attributes server-side
    const accountsMaster = Array.isArray(data.accountsMaster) ? data.accountsMaster : [];
    const subCodeCandidate = String(subAccountId || "").trim();
    const isSubRegisteredInCoa = Boolean(
      subCodeCandidate &&
        accountsMaster.some((a) => String(a.code || a.id).trim() === subCodeCandidate)
    );
    const advCode =
      clientPrefetch?.accountingLinks?.customerAdvancesAccount?.primaryCode ||
      clientPrefetch?.accountingLinks?.customerAdvancesAccount?.code ||
      "2020205";
    const advNameAr =
      clientPrefetch?.accountingLinks?.customerAdvancesAccount?.nameAr ||
      "دفعات مقدمة من العملاء";
    const isDirectClientAdvance = clientPrefetch?.mode === "advance";
    const effectiveMainAccount = isDirectClientAdvance
      ? advCode
      : isSubRegisteredInCoa
        ? subCodeCandidate
        : normalizedInputMainAccount;
    const effectiveParentAccountCode = isDirectClientAdvance
      ? "20202"
      : isSubRegisteredInCoa
        ? normalizedInputMainAccount
        : null;
    const glRoutingStatus =
      effectiveMainAccount === SUSPENSE_GL_CODE ? "unclassified" : "routed";

    const accLinksSnap = await db.collection("system_config").doc("accounting_links").get();
    const serverAccLinks = accLinksSnap.exists ? accLinksSnap.data() || {} : null;
    assertNotGenericCustodyGl(
      type,
      effectiveMainAccount,
      effectiveParentAccountCode,
      serverAccLinks
    );

    const coaMeta = normalizeAccountAttributesServer({
      code: effectiveMainAccount,
      statement: isDirectClientAdvance ? "balance_sheet" : data.statement,
      reportCategory: isDirectClientAdvance ? "current_liability" : data.reportCategory,
      cashFlowCategory: isDirectClientAdvance ? "operating" : data.cashFlowCategory,
      nature: isDirectClientAdvance ? "credit" : data.nature,
    });

    const baseVoucherFields = {
      id: voucherId,
      ssotId: finalSsotId,
      targetCustodyId,
      targetAdvanceId,
      safeId,
      type,
      typeAr: typeConfig.labelAr,
      direction: typeConfig.direction,
      amount: numAmount,
      currency,
      exchangeRate,
      amountInEGP: currency === "EGP" ? numAmount : numAmount * exchangeRate,
      denominations: isBank || draftMode ? {} : denominations,
      banknotesPending: Boolean(draftMode),
      draftKind: draftMode || null,
      jePosted: draftMode === "future_unposted" ? false : !requiresApproval,
      mainAccount: effectiveMainAccount,
      parentAccountCode: effectiveParentAccountCode,
      mainAccountAr: isDirectClientAdvance
        ? advNameAr
        : (isSubRegisteredInCoa ? subAccountName : null) ||
          data.mainAccountNameAr ||
          data.mainAccountName ||
          effectiveMainAccount,
      statement: coaMeta.statement,
      reportCategory: coaMeta.reportCategory,
      cashFlowCategory: coaMeta.cashFlowCategory,
      nature: coaMeta.nature,
      fiscalYear,
      fiscalPeriod,
      costCenterId: data.costCenterId || null,
      costCenterName: data.costCenterName || "",
      subAccountId,
      subAccountName,
      supplierAllocation: data.supplierAllocation || null,
      clientAllocation: effectiveClientAllocInput || null,
      duesBatchId: preparedDuesBatchId || null,
      allocatedAmount: 0,
      unallocatedAmount: round2(currency === "EGP" ? numAmount : numAmount * exchangeRate),
      settlementRefs: [],
      taxDocumentType: data.taxDocumentType || "no_document",
      taxDetails: data.taxDetails || {},
      isTaxOfficial:
        data.isTaxOfficial !== undefined
          ? Boolean(data.isTaxOfficial)
          : data.taxDocumentType === "taxable" ||
            Boolean(data.taxDetails?.invoiceNumber) ||
            Boolean(data.supplierAllocation?.isTaxOfficial),
      description,
      attachments,
      targetSafeId,
      transferRef,
      counterpartyHandle,
      feeAmount,
      hasFeeChild: feeAmount > 0,
      feeChildId: feeAmount > 0 ? `${voucherId}.2` : "",
      issuedByUserId: actor.effectiveUserId,
      issuedByName: actor.effectiveUserName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const voucherDate = String(data.date || nowIso.slice(0, 10)).slice(0, 10);
    const accountingMonth = /^\d{4}-\d{2}$/.test(requestedAccountingMonth)
      ? requestedAccountingMonth
      : voucherDate.slice(0, 7);
    const effectiveAccountingDate = resolveEffectiveAccountingDateServer(
      voucherDate,
      accountingMonth
    );
    baseVoucherFields.date = voucherDate;
    baseVoucherFields.accountingMonth = accountingMonth;
    baseVoucherFields.effectiveAccountingDate = effectiveAccountingDate;
    baseVoucherFields.glRoutingStatus = glRoutingStatus;
    if (effectiveMainAccount === SUSPENSE_GL_CODE && !data.mainAccountNameAr) {
      baseVoucherFields.mainAccountAr = "حساب معلق — بانتظار التوجيه المحاسبي";
    }
    const isCustodyIssueBank = type === "custody_issue" || type === "salary_advance";
    const isCustodySettleBank = type === "custody_settle" || type === "advance_settle";
    const shouldWriteBankTxForCustody = isBank && hasCustodySideEffect && (isCustodyIssueBank || isCustodySettleBank);
    const bankDateCompact = voucherDate.replace(/-/g, "") || nowIso.slice(0, 10).replace(/-/g, "");
    const bankCounterId = `bank_tx_${bankDateCompact}`;

    const resultStatus = await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const safeRef = isBank
        ? db.collection("corporate_banks").doc(safeId)
        : db.collection("cash_safes").doc(safeId);
      const targetSafeRef =
        !isBank && type === "safe_transfer" && targetSafeId
          ? db.collection("cash_safes").doc(targetSafeId)
          : null;
      const custodyRef = hasCustodySideEffect
        ? db.collection("custody_ledger").doc(`CUST-${subAccountId}`)
        : null;
      const ssotRefId =
        type === "custody_settle"
          ? targetCustodyId || finalSsotId
          : type === "advance_settle"
            ? targetAdvanceId || finalSsotId
            : finalSsotId;
      const ssotRef = hasCustodySideEffect
        ? db.collection("custodies_and_advances").doc(ssotRefId)
        : null;

      // Read phase first
      const existingVoucherSnap = await tx.get(voucherRef);
      if (existingVoucherSnap.exists) {
        throw new HttpsError("already-exists", `Voucher ${voucherId} already exists.`);
      }
      const safeSnap = safeRef ? await tx.get(safeRef) : null;
      const targetSafeSnap = targetSafeRef ? await tx.get(targetSafeRef) : null;
      const custodySnap = custodyRef ? await tx.get(custodyRef) : null;
      const bankCounterRef = shouldWriteBankTxForCustody
        ? db.collection("system_counters").doc(bankCounterId)
        : null;
      const bankCounterSnap = bankCounterRef ? await tx.get(bankCounterRef) : null;
      const preparedBatchRef = preparedDuesBatchId
        ? db.collection("dues_batches").doc(preparedDuesBatchId)
        : null;
      const preparedBatchSnap = preparedBatchRef ? await tx.get(preparedBatchRef) : null;
      const clientPreRead =
        clientPrefetch && (isBank || !requiresApproval)
          ? await readClientAllocationSnapsInTx(tx, db, {
              voucherId,
              prefetch: clientPrefetch,
            })
          : null;

      let preparedBatchData = null;
      if (preparedBatchRef) {
        if (!preparedBatchSnap?.exists) {
          throw new HttpsError("not-found", `Prepared voucher ${preparedDuesBatchId} not found.`);
        }
        preparedBatchData = preparedBatchSnap.data() || {};
        if (preparedBatchData.executionStatus !== "prepared_for_treasury") {
          throw new HttpsError(
            "failed-precondition",
            `Prepared voucher ${preparedDuesBatchId} is already ${preparedBatchData.executionStatus}.`
          );
        }
        const expectedPartner =
          preparedBatchData.voucherKind === "client_collection"
            ? preparedBatchData.clientId
            : preparedBatchData.supplierId;
        if (expectedPartner && subAccountId && String(expectedPartner) !== String(subAccountId)) {
          throw new HttpsError(
            "failed-precondition",
            `Prepared voucher ${preparedDuesBatchId} belongs to another partner (${expectedPartner}).`
          );
        }
        if (Math.abs(round2(baseVoucherFields.amountInEGP) - round2(Number(preparedBatchData.netReleaseAmount) || 0)) > 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Voucher amount (${baseVoucherFields.amountInEGP}) must match Prepared Voucher net amount (${preparedBatchData.netReleaseAmount}).`
          );
        }
      }

      if (isBank) {
        const liveBankDoc = safeSnap?.exists ? safeSnap.data() : null;
        if (shouldWriteBankTxForCustody) {
          if (!liveBankDoc || !isEligibleCustodyBankAccountServer(liveBankDoc)) {
            throw new HttpsError(
              "failed-precondition",
              "Only active Current bank accounts can be used to release custodies or advances."
            );
          }
          if (bankReleaseMethod === "cheque" && !chequeNumber) {
            throw new HttpsError("invalid-argument", "Cheque number is required for cheque-based custody releases.");
          }
        }
        const bankAccount =
          liveBankDoc || CORPORATE_BANK_ACCOUNTS.find((b) => b.id === safeId);
        const bankDisplayAr = bankAccount?.bankNameAr || bankAccount?.accountLabel || bankAccount?.bankNameEn || safeId;
        const bankDisplayEn = bankAccount?.bankNameEn || bankAccount?.accountLabel || bankAccount?.bankNameAr || safeId;
        const appliedClientAlloc =
          clientPrefetch && clientPreRead
            ? applyClientAllocationWritesInTx(tx, db, {
                voucherId,
                voucherDate,
                safeId,
                safeName: bankDisplayAr,
                amountInEGP: baseVoucherFields.amountInEGP,
                clientId: subAccountId,
                clientName: subAccountName,
                prefetch: clientPrefetch,
                preRead: clientPreRead,
                actor,
                nowIso,
              })
            : null;
        const clientAllocHasTax = Array.isArray(appliedClientAlloc?.allocations)
          ? appliedClientAlloc.allocations.some((a) => a.docType !== "DeliveryNote")
          : false;
        const effectiveIsTax =
          clientAllocHasTax ||
          (appliedClientAlloc?.mode === "invoices" && appliedClientAlloc.allocations?.length > 0
            ? false
            : baseVoucherFields.isTaxOfficial);

        let linkedBankTxId = null;
        if (shouldWriteBankTxForCustody && bankCounterRef) {
          const seqPlan = prepareSequentialCounterFromSnap(
            bankCounterSnap,
            bankCounterRef,
            `BNK-${bankDateCompact}-`,
            3
          );
          seqPlan.commitCounter(tx);
          linkedBankTxId = seqPlan.formattedId;

          const isCheque = !isCustodySettleBank && bankReleaseMethod === "cheque";
          const isTransfer = !isCustodySettleBank && bankReleaseMethod === "transfer_out";
          const bankTxStatus = isCheque ? "not_yet" : "done";
          const bankTranxType = isCustodySettleBank
            ? "deposit"
            : isCheque
            ? "cheque_out"
            : isTransfer
            ? "transfer_out"
            : "cash_withdrawal";
          const bankTxDoc = {
            id: linkedBankTxId,
            bankAccountId: safeId,
            bankGroup: liveBankDoc?.bankGroup || "",
            bankAccountNameAr: bankDisplayAr,
            bankAccountNameEn: bankDisplayEn,
            currency: liveBankDoc?.currency || currency || "EGP",
            tranxType: bankTranxType,
            tranxTypeLabelAr: isCustodySettleBank
              ? (type === "custody_settle" ? "توريد / رد عهدة نقدية (بنك)" : "سداد سلفة عاملين (بنك)")
              : isCheque
              ? "شيك صادر (عهدة/سلفة)"
              : isTransfer
              ? "تحويل بنكي صادر (عهدة/سلفة)"
              : "سحب نقدي مباشر (عهدة/سلفة)",
            tranxTypeLabelEn: isCustodySettleBank
              ? (type === "custody_settle" ? "Custody Return Deposit (Bank)" : "Salary Advance Repayment (Bank)")
              : isCheque
              ? "Outgoing Cheque (Custody/Advance)"
              : isTransfer
              ? "Outgoing Bank Transfer (Custody/Advance)"
              : "Direct Cash Withdrawal (Custody/Advance)",
            postingDate: voucherDate,
            documentDate: voucherDate,
            chequeDueDate: isCheque ? (chequeDueDate || voucherDate) : "",
            expectedValueDate: isCheque ? (chequeDueDate || voucherDate) : voucherDate,
            valueDate: isCheque ? "" : voucherDate,
            accountingMonth,
            effectiveAccountingDate,
            status: bankTxStatus,
            debit: isCustodySettleBank ? round2(numAmount) : 0,
            credit: isCustodySettleBank ? 0 : round2(numAmount),
            feeAmount: 0,
            chequeSerial: isCheque ? chequeNumber : "",
            payeeDisplayName: subAccountName || subAccountId || "",
            refNumber: isCheque ? chequeNumber : (bankRefNumber || voucherId),
            description: `${description} (${voucherId})`,
            counterAccountCode: "1020401",
            counterAccountNameAr:
              type === "custody_issue" || type === "custody_settle" ? "العهد" : "السلف",
            partnerType: "worker",
            partnerId: subAccountId || "",
            partnerName: subAccountName || "",
            useNotesTransit: isCheque,
            isTaxOfficial: false,
            isRevised: false,
            isDeleted: false,
            linkedCustodyVoucherId: voucherId,
            linkedCustodySsotId: finalSsotId,
            glRoutingStatus: "routed",
            attachments,
            createdBy: actor.effectiveUserName,
            createdByUserId: actor.effectiveUserId,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          tx.set(db.collection("bank_transactions").doc(linkedBankTxId), bankTxDoc);

          if (!isCheque) {
            const bCurr = liveBankDoc?.currency || "EGP";
            const prevBal = Number(liveBankDoc?.currentBalance ?? liveBankDoc?.openingBalance ?? liveBankDoc?.balance ?? 0) || 0;
            const delta = isCustodySettleBank ? numAmount : -numAmount;
            const nextBal = round2(prevBal + delta);
            const bPatch = { currentBalance: nextBal, balance: nextBal, updatedAt: nowIso };
            if (liveBankDoc?.balances && typeof liveBankDoc.balances === "object") {
              const prevCurr = Number(liveBankDoc.balances?.[bCurr]?.currentBalance ?? prevBal) || 0;
              bPatch[`balances.${bCurr}.currentBalance`] = round2(prevCurr + delta);
            }
            tx.set(safeRef, bPatch, { merge: true });
          }

          const custodyJe = buildBankJournalEntryPayload({
            txDoc: bankTxDoc,
            accountDoc: liveBankDoc || { id: safeId, ...bankAccount },
            accountingLinks: serverAccLinks || {},
            actorName: actor.effectiveUserName,
            nowIso,
            mode: isCheque ? "notes_transit" : "cleared",
          });
          if (custodyJe) {
            custodyJe.entryDate = effectiveAccountingDate;
            custodyJe.physicalDate = voucherDate;
            custodyJe.accountingMonth = accountingMonth;
            tx.set(db.collection("journal_entries").doc(custodyJe.id), custodyJe);
          }
        }

        const voucherDoc = {
          ...baseVoucherFields,
          isTaxOfficial: effectiveIsTax,
          taxDocumentType: effectiveIsTax
            ? "taxable"
            : baseVoucherFields.taxDocumentType === "taxable" && appliedClientAlloc?.mode === "invoices"
            ? "non_taxable"
            : baseVoucherFields.taxDocumentType,
          clientAllocation: appliedClientAlloc || baseVoucherFields.clientAllocation || null,
          bankAccountId: safeId,
          bankAccountNameAr: bankDisplayAr,
          bankAccountNameEn: bankDisplayEn,
          bankReleaseMethod: shouldWriteBankTxForCustody ? bankReleaseMethod : null,
          chequeNumber: shouldWriteBankTxForCustody && bankReleaseMethod === "cheque" ? chequeNumber : "",
          linkedBankTxId,
          glHandledByBankTx: Boolean(linkedBankTxId),
          isBank: true,
          status: "posted",
        };
        tx.set(voucherRef, voucherDoc);
        if (hasCustodySideEffect) {
          applyCustodyLedgerUpdateInTx(tx, db, {
            custodySnap,
            custodyRef,
            ssotRef,
            workerId: subAccountId,
            workerName: subAccountName,
            voucherId,
            ssotId: finalSsotId,
            targetCustodyId,
            targetAdvanceId,
            type,
            amount: numAmount,
            description: `${description} (${bankAccount?.bankNameAr || safeId})`,
            safeId,
            attachments,
            nowIso,
          });
        }
        writeAuditLogInTx(tx, db, {
          action: "cash_voucher_posted_bank",
          module: "finance",
          collectionName: "cash_transactions",
          docId: voucherId,
          actor,
          summary: `Bank voucher ${voucherId}: ${numAmount} ${currency}`,
          after: voucherDoc,
        });
        return "posted";
      }

      const isPreparedSupplierVoucher = Boolean(
        preparedBatchData && preparedBatchData.voucherKind !== "client_collection"
      );

      if (draftMode === "future_unposted") {
        const safeCurr = safeSnap?.exists
          ? Number(safeSnap.data()?.balances?.[currency]?.currentBalance) || 0
          : 0;
        const futureDoc = {
          ...baseVoucherFields,
          allocatedAmount: 0,
          unallocatedAmount: round2(baseVoucherFields.amountInEGP),
          status: "draft",
          draftKind: "future_unposted",
          banknotesPending: true,
          jePosted: false,
          balanceAfter: safeCurr,
        };
        tx.set(voucherRef, futureDoc);
        writeAuditLogInTx(tx, db, {
          action: "cash_voucher_saved_draft_future",
          module: "finance",
          collectionName: "cash_transactions",
          docId: voucherId,
          actor,
          summary: `Saved future cash draft ${voucherId} (0 GL / 0 Safe impact): ${numAmount} ${currency}`,
          after: futureDoc,
        });
        return "draft";
      }

      if (requiresApproval) {
        const pendingDoc = {
          ...baseVoucherFields,
          allocatedAmount: isPreparedSupplierVoucher ? round2(baseVoucherFields.amountInEGP) : 0,
          unallocatedAmount: isPreparedSupplierVoucher ? 0 : round2(baseVoucherFields.amountInEGP),
          status: "pending_approval",
        };
        tx.set(voucherRef, pendingDoc);
        if (preparedBatchRef && preparedBatchData) {
          tx.set(
            preparedBatchRef,
            {
              executionStatus: "pending_execution",
              linkedCashTxId: voucherId,
              sourceSafeId: safeId,
              paymentMethod: "cash",
              sourceLabel: safeSnap?.data()?.nameAr || safeId,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        writeAuditLogInTx(tx, db, {
          action: "cash_voucher_staged_approval",
          module: "finance",
          collectionName: "cash_transactions",
          docId: voucherId,
          actor,
          summary: `Staged voucher ${voucherId} for approval: ${numAmount} ${currency}`,
          after: pendingDoc,
        });
        return "pending_approval";
      }

      if (!safeSnap || !safeSnap.exists) {
        throw new HttpsError("not-found", `الخزينة (${safeId}) غير موجودة في قاعدة البيانات`);
      }

      const safeDataObj = safeSnap.data() || {};
      const safeIsVirtual = isVirtualSafeDoc(safeDataObj);
      const effectiveFee = safeIsVirtual && !draftMode ? feeAmount : 0;

      if (currency === "EGP" && !safeIsVirtual && !draftMode && !validateBanknoteMatch(numAmount, denominations)) {
        const actualCounted = calculateBanknoteTotal(denominations);
        throw new HttpsError(
          "invalid-argument",
          `إجمالي تفقيط الفئات الورقية (${actualCounted.toLocaleString()} ج.م) لا يتطابق مع إجمالي السند (${numAmount.toLocaleString()} ج.م)`
        );
      }

      const principalBalMutation = validateAndComputeSafeMutation({
        safeData: safeDataObj,
        safeId,
        currency,
        numAmount,
        denominations: safeIsVirtual ? {} : denominations,
        isOutflow,
        isInflow,
        skipBanknotes: safeIsVirtual || draftMode === "final_je_posted",
      });

      const currBalBefore = Number(safeDataObj.balances?.[currency]?.currentBalance) || 0;
      const finalSafeBal =
        effectiveFee > 0
          ? round2(principalBalMutation.newBal - effectiveFee)
          : round2(principalBalMutation.newBal);

      if (effectiveFee > 0 && finalSafeBal < -0.001) {
        throw new HttpsError(
          "failed-precondition",
          `رصيد الخزينة (${currBalBefore.toLocaleString()} ${currency}) لا يكفي للمبلغ (${numAmount.toLocaleString()}) مضافاً إليه العمولة (${effectiveFee.toLocaleString()})`
        );
      }

      const newBal = Math.max(0, finalSafeBal);
      const newDenoms = principalBalMutation.newDenoms;

      tx.update(safeRef, buildSafeUpdatePayload(currency, newBal, newDenoms, nowIso));

      const finalStatus = draftMode === "final_je_posted" ? "draft_pending_banknotes" : "posted";

      const appliedClientAlloc =
        clientPrefetch && clientPreRead
          ? applyClientAllocationWritesInTx(tx, db, {
              voucherId,
              voucherDate,
              safeId,
              safeName: safeDataObj.nameAr || safeDataObj.name || safeId,
              amountInEGP: baseVoucherFields.amountInEGP,
              clientId: subAccountId,
              clientName: subAccountName,
              prefetch: clientPrefetch,
              preRead: clientPreRead,
              actor,
              nowIso,
            })
          : null;

      const clientAllocHasTax = Array.isArray(appliedClientAlloc?.allocations)
        ? appliedClientAlloc.allocations.some((a) => a.docType !== "DeliveryNote")
        : false;
      const effectiveIsTax =
        clientAllocHasTax ||
        (appliedClientAlloc?.mode === "invoices" && appliedClientAlloc.allocations?.length > 0
          ? false
          : baseVoucherFields.isTaxOfficial);
      const clientAllocatedEgp = appliedClientAlloc
        ? round2(
            Math.min(
              baseVoucherFields.amountInEGP,
              (Number(appliedClientAlloc.totalAllocated) || 0) +
                (Number(appliedClientAlloc.advanceAmount) || 0)
            )
          )
        : 0;
      const totalVoucherAllocatedEgp = isPreparedSupplierVoucher
        ? round2(baseVoucherFields.amountInEGP)
        : clientAllocatedEgp;
      const postedDoc = {
        ...baseVoucherFields,
        denominations: safeIsVirtual || draftMode ? {} : denominations,
        feeAmount: effectiveFee,
        hasFeeChild: effectiveFee > 0,
        feeChildId: effectiveFee > 0 ? `${voucherId}.2` : "",
        isTaxOfficial: effectiveIsTax,
        taxDocumentType: effectiveIsTax
          ? "taxable"
          : baseVoucherFields.taxDocumentType === "taxable" && appliedClientAlloc?.mode === "invoices"
          ? "non_taxable"
          : baseVoucherFields.taxDocumentType,
        clientAllocation: appliedClientAlloc || baseVoucherFields.clientAllocation || null,
        allocatedAmount: totalVoucherAllocatedEgp,
        unallocatedAmount: round2(Math.max(0, baseVoucherFields.amountInEGP - totalVoucherAllocatedEgp)),
        status: finalStatus,
        approvedByUserId: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        balanceAfter: principalBalMutation.newBal,
      };
      tx.set(voucherRef, postedDoc);

      if (effectiveFee > 0) {
        const feeGl = resolveVirtualSafeFeeGl(serverAccLinks);
        const feeChildDoc = buildFeeChildVoucherDoc({
          parentVoucherId: voucherId,
          safeId,
          feeAmount: effectiveFee,
          currency,
          exchangeRate,
          feeGl,
          transferRef,
          counterpartyHandle,
          date: voucherDate,
          accountingMonth,
          effectiveAccountingDate,
          actor,
          balanceAfter: newBal,
          nowIso,
        });
        tx.set(db.collection("cash_transactions").doc(feeChildDoc.id), feeChildDoc);
      }

      if (preparedBatchRef && preparedBatchData) {
        tx.set(
          preparedBatchRef,
          {
            executionStatus: "completed",
            linkedCashTxId: voucherId,
            executedCashVoucherId: voucherId,
            sourceSafeId: safeId,
            paymentMethod: "cash",
            sourceLabel: safeDataObj.nameAr || safeId,
            executedAt: nowIso,
            executedBy: actor.effectiveUserName,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      if (targetSafeRef && targetSafeSnap?.exists) {
        const targetData = targetSafeSnap.data();
        const targetCurr = targetData.balances?.[currency] || {
          currentBalance: 0,
          denominations: {},
        };
        const targetDenoms = { ...(targetCurr.denominations || {}) };
        if (currency === "EGP") {
          for (const denom of EGP_DENOMINATIONS) {
            targetDenoms[denom] =
              (Number(targetDenoms[denom]) || 0) + (Number(denominations?.[denom]) || 0);
          }
        }
        const nextTargetBal = (Number(targetCurr.currentBalance) || 0) + numAmount;
        tx.update(
          targetSafeRef,
          buildSafeUpdatePayload(currency, nextTargetBal, targetDenoms, nowIso)
        );
      }

      if (hasCustodySideEffect) {
        applyCustodyLedgerUpdateInTx(tx, db, {
          custodySnap,
          custodyRef,
          ssotRef,
          workerId: subAccountId,
          workerName: subAccountName,
          voucherId,
          ssotId: finalSsotId,
          targetCustodyId,
          targetAdvanceId,
          type,
          amount: numAmount,
          description,
          safeId,
          attachments,
          nowIso,
        });
      }

      writeAuditLogInTx(tx, db, {
        action:
          finalStatus === "draft_pending_banknotes"
            ? "cash_voucher_saved_draft_final"
            : "cash_voucher_posted",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary:
          finalStatus === "draft_pending_banknotes"
            ? `Posted cash voucher ${voucherId} on ${safeId} pending banknote alignment: ${numAmount} ${currency}`
            : `Posted voucher ${voucherId} on ${safeId}: ${numAmount} ${currency}`,
        after: postedDoc,
      });

      return finalStatus;
    });

    return { success: true, voucherId, status: resultStatus, draftKind: draftMode || null };
  }
);

export const financeFinalizeCashDraft = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const denominations = data.denominations || {};

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "رقم المسودة مطلوب");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preSnap = await db.collection("cash_transactions").doc(voucherId).get();
    if (!preSnap.exists) {
      throw new HttpsError("not-found", "السند غير موجود");
    }
    const preData = preSnap.data() || {};
    const currency = String(preData.currency || "EGP").trim() || "EGP";
    const numAmount = Number(preData.amount) || 0;
    const isFutureDraft = preData.status === "draft";
    const isFinalPendingNotes = preData.status === "draft_pending_banknotes";
    if (!isFutureDraft && !isFinalPendingNotes) {
      throw new HttpsError(
        "failed-precondition",
        `لا يمكن اعتماد مطابقة الفئات لسند بحالة (${preData.status})`
      );
    }

    if (currency === "EGP" && !validateBanknoteMatch(numAmount, denominations)) {
      const actualCounted = calculateBanknoteTotal(denominations);
      throw new HttpsError(
        "invalid-argument",
        `إجمالي تفقيط الفئات الورقية (${actualCounted.toLocaleString()} ج.م) لا يتطابق مع قيمة السند (${numAmount.toLocaleString()} ج.م)`
      );
    }

    const res = await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const voucherSnap = await tx.get(voucherRef);
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", "السند غير موجود");
      }
      const v = voucherSnap.data() || {};
      const liveIsFuture = v.status === "draft";
      const liveIsFinalPending = v.status === "draft_pending_banknotes";
      if (!liveIsFuture && !liveIsFinalPending) {
        throw new HttpsError("failed-precondition", `السند تم تحديث حالته مسبقاً (${v.status})`);
      }

      const safeRef = db.collection("cash_safes").doc(v.safeId);
      const safeSnap = await tx.get(safeRef);
      if (!safeSnap.exists) {
        throw new HttpsError("not-found", `الخزينة (${v.safeId}) غير موجودة`);
      }
      const safeData = safeSnap.data() || {};
      const currWallet = safeData.balances?.[currency] || { currentBalance: 0, denominations: {} };
      const currentBal = Number(currWallet.currentBalance) || 0;
      const currentDenoms = { ...(currWallet.denominations || {}) };

      if (currency === "EGP") {
        const sufficiency = checkSufficientBanknotes(currentDenoms, denominations, true);
        if (!sufficiency.isSufficient) {
          const detailStr = sufficiency.shortages
            .map((s) => `فئة ${s.denom} ج (المطلوب: ${s.requested}، المتوفر: ${s.available})`)
            .join("، ");
          throw new HttpsError(
            "failed-precondition",
            `الفئات الورقية المتوفرة بالخزينة لا تكفي لإتمام الصرف: ${detailStr}`
          );
        }
      }

      const nextDenoms = { ...currentDenoms };
      if (currency === "EGP") {
        for (const denom of EGP_DENOMINATIONS) {
          const count = Number(denominations?.[denom]) || 0;
          const existing = Number(nextDenoms[denom]) || 0;
          nextDenoms[denom] = Math.max(0, existing - count);
        }
      }

      let finalBal = currentBal;
      if (liveIsFuture) {
        if (currentBal < numAmount) {
          throw new HttpsError(
            "failed-precondition",
            `رصيد الخزينة الحالي (${currentBal.toLocaleString()} ${currency}) لا يكفي لصرف مبلغ (${numAmount.toLocaleString()} ${currency})`
          );
        }
        finalBal = currentBal - numAmount;
      }

      tx.update(safeRef, buildSafeUpdatePayload(currency, finalBal, nextDenoms, nowIso));

      const finalizePatch = {
        status: "posted",
        banknotesPending: false,
        denominations: currency === "EGP" ? denominations : v.denominations || {},
        jePosted: true,
        banknotesAlignedAt: nowIso,
        banknotesAlignedBy: actor.effectiveUserName,
        updatedAt: nowIso,
        ...(liveIsFuture
          ? {
              balanceAfter: finalBal,
              approvedByUserId: actor.effectiveUserId,
              approvedByName: actor.effectiveUserName,
              approvedAt: nowIso,
            }
          : {}),
      };
      tx.set(voucherRef, finalizePatch, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "cash_draft_finalized",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Finalized cash draft ${voucherId} (${v.status} -> posted) with aligned banknotes`,
        before: { status: v.status, denominations: v.denominations || {} },
        after: finalizePatch,
      });

      return { previousStatus: v.status, balanceAfter: finalBal };
    });

    return { success: true, voucherId, status: "posted", ...res };
  }
);

export const financeApproveCashVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const approvalNotes = String(data.approvalNotes || "");
    const allowOverdraft = Boolean(data.allowOverdraft && caller.isGeneralAdmin);

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "رقم السند مطلوب");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preVoucherSnap = await db.collection("cash_transactions").doc(voucherId).get();
    const preVoucherData = preVoucherSnap.exists ? preVoucherSnap.data() : null;
    const clientPrefetch =
      preVoucherData?.type === "collection" && preVoucherData?.clientAllocation
        ? await prefetchClientAllocationContext(db, {
            ...preVoucherData.clientAllocation,
            clientId: preVoucherData.clientAllocation.clientId || preVoucherData.subAccountId,
          })
        : null;

    const finalNewBal = await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const voucherSnap = await tx.get(voucherRef);
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", `السند (${voucherId}) غير موجود في قاعدة البيانات`);
      }
      const voucherData = voucherSnap.data();
      if (voucherData.status !== "pending_approval") {
        throw new HttpsError(
          "failed-precondition",
          `حالة السند الحالية (${voucherData.status}) لا تسمح بالاعتماد، قد تم اعتماده أو تعديله مسبقاً`
        );
      }

      const safeRef = db.collection("cash_safes").doc(voucherData.safeId);
      const safeSnap = await tx.get(safeRef);
      if (!safeSnap.exists) {
        throw new HttpsError("not-found", `الخزينة (${voucherData.safeId}) غير موجودة في قاعدة البيانات`);
      }

      const hasCustodySideEffect = Boolean(
        voucherData.subAccountId && CUSTODY_VOUCHER_TYPES.has(voucherData.type)
      );
      const custodyRef = hasCustodySideEffect
        ? db.collection("custody_ledger").doc(`CUST-${voucherData.subAccountId}`)
        : null;
      const finalSsotId = voucherData.ssotId || voucherId;
      const ssotRefId =
        voucherData.type === "custody_settle"
          ? voucherData.targetCustodyId || finalSsotId
          : voucherData.type === "advance_settle"
            ? voucherData.targetAdvanceId || finalSsotId
            : finalSsotId;
      const ssotRef = hasCustodySideEffect
        ? db.collection("custodies_and_advances").doc(ssotRefId)
        : null;
      const custodySnap = custodyRef ? await tx.get(custodyRef) : null;
      const duesBatchRef = voucherData.duesBatchId
        ? db.collection("dues_batches").doc(voucherData.duesBatchId)
        : null;
      const duesQueueRef = voucherData.duesBatchId
        ? db.collection("user_actions_queue").doc(`dues_cash_payment_finalize_${voucherId}`)
        : null;
      const accLinksRef = db.collection("system_config").doc("accounting_links");
      const [clientPreRead, duesBatchSnap, duesQueueSnap, accLinksSnap] = await Promise.all([
        clientPrefetch
          ? readClientAllocationSnapsInTx(tx, db, {
              voucherId,
              prefetch: clientPrefetch,
            })
          : Promise.resolve(null),
        duesBatchRef ? tx.get(duesBatchRef) : Promise.resolve(null),
        duesQueueRef ? tx.get(duesQueueRef) : Promise.resolve(null),
        tx.get(accLinksRef),
      ]);

      const currency = voucherData.currency || "EGP";
      const numAmount = Number(voucherData.amount) || 0;
      const safeDataObj = safeSnap.data() || {};
      const safeIsVirtual = isVirtualSafeDoc(safeDataObj);
      const effectiveFee = safeIsVirtual ? round2(Math.max(0, Number(voucherData.feeAmount) || 0)) : 0;
      const storedDenomTotal = calculateBanknoteTotal(voucherData.denominations || {});
      const incomingDenomTotal = calculateBanknoteTotal(data.denominations || {});
      let effectiveDenominations = safeIsVirtual ? {} : (voucherData.denominations || {});
      if (!safeIsVirtual && storedDenomTotal <= 0 && incomingDenomTotal > 0) {
        if (currency === "EGP" && Math.abs(incomingDenomTotal - numAmount) > 0.01) {
          throw new HttpsError(
            "invalid-argument",
            `إجمالي الفئات الورقية المدخلة (${incomingDenomTotal}) لا يطابق مبلغ السند (${numAmount})`
          );
        }
        effectiveDenominations = data.denominations;
      }

      const principalMutation = validateAndComputeSafeMutation({
        safeData: safeDataObj,
        safeId: voucherData.safeId,
        currency,
        numAmount,
        denominations: effectiveDenominations,
        isOutflow: voucherData.direction === "out",
        isInflow: voucherData.direction === "in",
        allowOverdraft,
        skipBanknotes: safeIsVirtual,
      });

      const finalSafeBalRaw =
        effectiveFee > 0 ? round2(principalMutation.newBal - effectiveFee) : round2(principalMutation.newBal);
      if (effectiveFee > 0 && finalSafeBalRaw < -0.001 && !allowOverdraft) {
        throw new HttpsError(
          "failed-precondition",
          `رصيد الخزينة لا يكفي للمبلغ (${numAmount.toLocaleString()}) مضافاً إليه العمولة (${effectiveFee.toLocaleString()})`
        );
      }
      const newBal = allowOverdraft ? finalSafeBalRaw : Math.max(0, finalSafeBalRaw);
      const newDenoms = principalMutation.newDenoms;

      tx.update(safeRef, buildSafeUpdatePayload(currency, newBal, newDenoms, nowIso));

      if (effectiveFee > 0) {
        const feeGl = resolveVirtualSafeFeeGl(accLinksSnap?.exists ? accLinksSnap.data() : null);
        const vDate = String(voucherData.date || voucherData.createdAt || nowIso).slice(0, 10);
        const feeChildDoc = buildFeeChildVoucherDoc({
          parentVoucherId: voucherId,
          safeId: voucherData.safeId,
          feeAmount: effectiveFee,
          currency,
          exchangeRate: voucherData.exchangeRate || 1,
          feeGl,
          transferRef: voucherData.transferRef || "",
          counterpartyHandle: voucherData.counterpartyHandle || "",
          date: vDate,
          accountingMonth: voucherData.accountingMonth || vDate.slice(0, 7),
          effectiveAccountingDate: voucherData.effectiveAccountingDate || vDate,
          actor,
          balanceAfter: newBal,
          nowIso,
        });
        tx.set(db.collection("cash_transactions").doc(feeChildDoc.id), feeChildDoc);
      }

      const appliedClientAlloc =
        clientPrefetch && clientPreRead
          ? applyClientAllocationWritesInTx(tx, db, {
              voucherId,
              voucherDate: String(voucherData.date || voucherData.createdAt || nowIso).slice(0, 10),
              safeId: voucherData.safeId,
              safeName: safeDataObj.nameAr || safeDataObj.name || voucherData.safeId,
              amountInEGP:
                Number(voucherData.amountInEGP) ||
                numAmount * (Number(voucherData.exchangeRate) || 1),
              clientId: voucherData.subAccountId,
              clientName: voucherData.subAccountName,
              prefetch: clientPrefetch,
              preRead: clientPreRead,
              actor,
              nowIso,
            })
          : null;

      const grossAmtEgp = round2(
        Number(voucherData.amountInEGP) ||
          numAmount * (Number(voucherData.exchangeRate) || 1)
      );
      const clientAllocatedEgp = appliedClientAlloc
        ? round2(
            (Number(appliedClientAlloc.totalAllocated) || 0) +
              (Number(appliedClientAlloc.advanceAmount) || 0)
          )
        : 0;
      const nextAllocatedEgp = round2(
        Math.min(grossAmtEgp, (Number(voucherData.allocatedAmount) || 0) + clientAllocatedEgp)
      );
      const updatePayload = {
        status: "posted",
        approvedByUserId: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        balanceAfter: newBal,
        approvalNotes,
        denominations: effectiveDenominations,
        allocatedAmount: nextAllocatedEgp,
        unallocatedAmount: round2(Math.max(0, grossAmtEgp - nextAllocatedEgp)),
        updatedAt: nowIso,
        ...(appliedClientAlloc ? { clientAllocation: appliedClientAlloc } : {}),
      };
      tx.update(voucherRef, updatePayload);

      if (voucherData.duesBatchId && duesBatchSnap?.exists) {
        tx.set(
          duesBatchRef,
          {
            executionStatus: "completed",
            executedCashVoucherId: voucherId,
            executedAt: nowIso,
            executedBy: actor.effectiveUserName,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        if (duesQueueSnap?.exists) {
          tx.set(
            duesQueueRef,
            {
              status: "resolved",
              resolutionOutcome: "approved",
              resolvedAt: nowIso,
              resolvedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      if (hasCustodySideEffect) {
        applyCustodyLedgerUpdateInTx(tx, db, {
          custodySnap,
          custodyRef,
          ssotRef,
          workerId: voucherData.subAccountId,
          workerName: voucherData.subAccountName,
          voucherId,
          ssotId: finalSsotId,
          targetCustodyId: voucherData.targetCustodyId || null,
          targetAdvanceId: voucherData.targetAdvanceId || null,
          type: voucherData.type,
          amount: numAmount,
          description: voucherData.description || "",
          safeId: voucherData.safeId,
          attachments: voucherData.attachments || [],
          nowIso,
        });
      }

      writeAuditLogInTx(tx, db, {
        action: "cash_voucher_approved",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Approved voucher ${voucherId}: ${numAmount} ${currency}`,
        before: { status: voucherData.status },
        after: updatePayload,
      });

      return newBal;
    });

    return { success: true, voucherId, status: "posted", balanceAfter: finalNewBal };
  }
);

export const financeRejectCashVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const cleanReason =
      String(data.rejectionReason || "").trim() || "تم الرفض بواسطة المعتمد المالي";

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "رقم السند مطلوب");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const voucherSnap = await tx.get(voucherRef);
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", `السند (${voucherId}) غير موجود في قاعدة البيانات`);
      }
      const voucherData = voucherSnap.data();
      if (voucherData.status !== "pending_approval") {
        throw new HttpsError(
          "failed-precondition",
          `حالة السند الحالية (${voucherData.status}) لا تسمح بالرفض`
        );
      }

      const duesBatchRef = voucherData.duesBatchId
        ? db.collection("dues_batches").doc(voucherData.duesBatchId)
        : null;
      const duesQueueRef = voucherData.duesBatchId
        ? db.collection("user_actions_queue").doc(`dues_cash_payment_finalize_${voucherId}`)
        : null;
      const [duesBatchSnap, duesQueueSnap] = await Promise.all([
        duesBatchRef ? tx.get(duesBatchRef) : Promise.resolve(null),
        duesQueueRef ? tx.get(duesQueueRef) : Promise.resolve(null),
      ]);
      const duesTrancheIds = duesBatchSnap?.exists
        ? Array.from(
            new Set(
              (duesBatchSnap.data()?.allocatedItems || [])
                .map((it) => it?.trancheId)
                .filter(Boolean)
            )
          )
        : [];
      const duesSnaps = duesTrancheIds.length
        ? await Promise.all(duesTrancheIds.map((id) => tx.get(db.collection("dues_settlements").doc(id))))
        : [];

      const updateFields = {
        status: "rejected",
        rejectedByUserId: actor.effectiveUserId,
        rejectedByName: actor.effectiveUserName,
        rejectedAt: nowIso,
        rejectionReason: cleanReason,
        updatedAt: nowIso,
      };
      tx.update(voucherRef, updateFields);
      if (voucherData.duesBatchId && duesBatchSnap?.exists) {
        restoreDuesBatchTranchesInTx(tx, db, {
          batchSnap: duesBatchSnap,
          duesSnaps,
          targetStatus: "rejected",
          reason: cleanReason,
          actor,
          nowIso,
        });
        if (duesQueueSnap?.exists) {
          tx.set(
            duesQueueRef,
            {
              status: "resolved",
              resolutionOutcome: "rejected",
              resolvedAt: nowIso,
              resolvedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }
      writeAuditLogInTx(tx, db, {
        action: "cash_voucher_rejected",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Rejected voucher ${voucherId}: ${cleanReason}`,
        before: { status: voucherData.status },
        after: updateFields,
      });
    });

    return { success: true, voucherId, status: "rejected" };
  }
);

export const financeReverseCashVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const reason = String(data.reason || "").trim();

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "رقم السند مطلوب");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preVoucherSnap = await db.collection("cash_transactions").doc(voucherId).get();
    const preVoucherData = preVoucherSnap.exists ? preVoucherSnap.data() : null;
    const hasExternalM2mRefs =
      Array.isArray(preVoucherData?.settlementRefs) &&
      preVoucherData.settlementRefs.some((r) => r && typeof r === "object" && (r.settlementId || r.supplierAllocId));
    if (hasExternalM2mRefs && (Number(preVoucherData?.allocatedAmount) || 0) > 0.01) {
      throw new HttpsError(
        "failed-precondition",
        `هذا السند مخصص منه مبلغ (${Number(preVoucherData.allocatedAmount).toFixed(2)} ج.م) في متابعة المستحقات. يجب عكس التسوية في متابعة المستحقات أولاً.`
      );
    }
    const clientRevPrefetch = preVoucherData
      ? await prefetchClientReversalContext(db, voucherId, preVoucherData)
      : null;

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const voucherSnap = await tx.get(voucherRef);
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", "السند غير موجود");
      }
      const v = voucherSnap.data();
      if (!["posted", "draft_pending_banknotes", "draft"].includes(v.status)) {
        throw new HttpsError("failed-precondition", `لا يمكن إلغاء سند بحالة (${v.status})`);
      }

      if (v.status === "draft") {
        const cancelFields = {
          status: "cancelled",
          isReversed: true,
          reversalReason: reason || "إلغاء مسودة مستقبلية",
          reversedByUserId: actor.effectiveUserId,
          reversedByName: actor.effectiveUserName,
          reversedAt: nowIso,
          updatedAt: nowIso,
        };
        tx.update(voucherRef, cancelFields);
        writeAuditLogInTx(tx, db, {
          action: "cash_draft_cancelled",
          module: "finance",
          collectionName: "cash_transactions",
          docId: voucherId,
          actor,
          summary: `Cancelled future cash draft ${voucherId}: ${reason || "Cancelled"}`,
          before: { status: v.status, amount: v.amount },
          after: cancelFields,
        });
        return;
      }

      const isBank = Boolean(v.isBank || String(v.safeId || "").startsWith("BANK-"));
      let safeSnap = null;
      const safeRef = !isBank ? db.collection("cash_safes").doc(v.safeId) : null;
      if (safeRef) {
        safeSnap = await tx.get(safeRef);
        if (!safeSnap.exists) {
          throw new HttpsError("not-found", "الخزينة غير موجودة");
        }
      }
      const duesBatchRef = v.duesBatchId ? db.collection("dues_batches").doc(v.duesBatchId) : null;
      const duesQueueRef = v.duesBatchId
        ? db.collection("user_actions_queue").doc(`dues_cash_payment_finalize_${voucherId}`)
        : null;
      const feeChildRef =
        v.hasFeeChild && v.feeChildId
          ? db.collection("cash_transactions").doc(v.feeChildId)
          : null;
      const isBankTransfer = v.type === "bank_transfer" && v.linkedBankTxId && v.targetBankAccountId;
      const linkedBankTxRef = isBankTransfer
        ? db.collection("bank_transactions").doc(v.linkedBankTxId)
        : null;
      const linkedBankRef = isBankTransfer
        ? db.collection("corporate_banks").doc(v.targetBankAccountId)
        : null;
      const linkedBankJeRef =
        isBankTransfer && v.linkedBankJeId
          ? db.collection("journal_entries").doc(v.linkedBankJeId)
          : null;
      const [
        clientRevPreRead,
        duesBatchSnap,
        duesQueueSnap,
        feeChildSnap,
        linkedBankTxSnap,
        linkedBankSnap,
        linkedBankJeSnap,
      ] = await Promise.all([
        clientRevPrefetch ? readClientReversalSnapsInTx(tx, db, clientRevPrefetch) : Promise.resolve(null),
        duesBatchRef ? tx.get(duesBatchRef) : Promise.resolve(null),
        duesQueueRef ? tx.get(duesQueueRef) : Promise.resolve(null),
        feeChildRef ? tx.get(feeChildRef) : Promise.resolve(null),
        linkedBankTxRef ? tx.get(linkedBankTxRef) : Promise.resolve(null),
        linkedBankRef ? tx.get(linkedBankRef) : Promise.resolve(null),
        linkedBankJeRef ? tx.get(linkedBankJeRef) : Promise.resolve(null),
      ]);
      const duesTrancheIds = duesBatchSnap?.exists
        ? Array.from(
            new Set(
              (duesBatchSnap.data()?.allocatedItems || [])
                .map((it) => it?.trancheId)
                .filter(Boolean)
            )
          )
        : [];
      const duesSnaps = duesTrancheIds.length
        ? await Promise.all(duesTrancheIds.map((id) => tx.get(db.collection("dues_settlements").doc(id))))
        : [];

      const activeFeeChildData =
        feeChildSnap?.exists && feeChildSnap.data()?.status === "posted"
          ? feeChildSnap.data()
          : null;
      const feeToRestore = activeFeeChildData ? round2(Number(activeFeeChildData.amount) || 0) : 0;

      if (safeRef && safeSnap) {
        const safeData = safeSnap.data();
        const safeIsVirtual = isVirtualSafeDoc(safeData);
        const currency = v.currency || "EGP";
        const currWallet = safeData.balances?.[currency] || {
          currentBalance: 0,
          denominations: {},
        };
        const currentBal = Number(currWallet.currentBalance) || 0;
        const currentDenoms = { ...(currWallet.denominations || {}) };

        const isOriginalOutflow = v.direction === "out";
        const isOriginalInflow = v.direction === "in";
        const principalRestored = isOriginalOutflow
          ? currentBal + Number(v.amount)
          : isOriginalInflow
            ? currentBal - Number(v.amount)
            : currentBal;
        const restoredBal = round2(principalRestored + feeToRestore);

        if (
          currency === "EGP" &&
          !safeIsVirtual &&
          v.denominations &&
          v.status !== "draft_pending_banknotes" &&
          !v.banknotesPending
        ) {
          for (const denom of EGP_DENOMINATIONS) {
            const count = Number(v.denominations[denom]) || 0;
            const currentCount = Number(currentDenoms[denom]) || 0;
            if (isOriginalOutflow) {
              currentDenoms[denom] = Math.max(0, currentCount + count);
            } else if (isOriginalInflow) {
              currentDenoms[denom] = Math.max(0, currentCount - count);
            }
          }
        }
        tx.update(safeRef, buildSafeUpdatePayload(currency, restoredBal, currentDenoms, nowIso));
      }

      if (feeChildRef && activeFeeChildData) {
        tx.update(feeChildRef, {
          status: "reversed",
          isReversed: true,
          reversalReason: reason || `عكس تلقائي مع السند الأب (${voucherId})`,
          reversedByUserId: actor.effectiveUserId,
          reversedByName: actor.effectiveUserName,
          reversedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      if (clientRevPrefetch && clientRevPreRead) {
        applyClientReversalWritesInTx(tx, db, {
          voucherId,
          preRead: clientRevPreRead,
          prefetch: clientRevPrefetch,
          actor,
          reason,
          nowIso,
        });
      }

      const revFields = {
        status: "reversed",
        isReversed: true,
        reversalReason: reason,
        reversedByUserId: actor.effectiveUserId,
        reversedByName: actor.effectiveUserName,
        reversedAt: nowIso,
        updatedAt: nowIso,
      };
      tx.update(voucherRef, revFields);

      if (linkedBankTxRef && linkedBankTxSnap?.exists) {
        const btx = linkedBankTxSnap.data() || {};
        if (!btx.isDeleted && !btx.isReversed && btx.status !== "cancelled" && btx.status !== "reversed") {
          tx.update(linkedBankTxRef, {
            status: "cancelled",
            isReversed: true,
            isDeleted: true,
            reversalReason: reason || `عكس تلقائي مع سند التحويل من الخزينة (${voucherId})`,
            reversedByUserId: actor.effectiveUserId,
            reversedByName: actor.effectiveUserName,
            reversedAt: nowIso,
            updatedAt: nowIso,
          });
          if (btx.status === "done" && linkedBankRef && linkedBankSnap?.exists) {
            const bData = linkedBankSnap.data() || {};
            const bCurr = btx.currency || bData.currency || "EGP";
            const depAmt = round2(Number(btx.debit) || 0);
            const prevBankBal =
              Number(bData.currentBalance ?? bData.balance ?? 0) || 0;
            const nextBankBal = round2(prevBankBal - depAmt);
            const bankPatch = {
              currentBalance: nextBankBal,
              balance: nextBankBal,
              updatedAt: nowIso,
            };
            if (bData.balances && typeof bData.balances === "object") {
              const prevCurr =
                Number(bData.balances?.[bCurr]?.currentBalance ?? prevBankBal) || 0;
              bankPatch[`balances.${bCurr}.currentBalance`] = round2(prevCurr - depAmt);
            }
            tx.set(linkedBankRef, bankPatch, { merge: true });
          }
        }
      }
      if (linkedBankJeRef && linkedBankJeSnap?.exists) {
        const jeData = linkedBankJeSnap.data() || {};
        if (!jeData.isReversed && jeData.status !== "reversed") {
          tx.update(linkedBankJeRef, {
            status: "reversed",
            isReversed: true,
            reversalReason: reason || `عكس تلقائي مع سند التحويل (${voucherId})`,
            reversedAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }
      if (v.duesBatchId && duesBatchSnap?.exists) {
        restoreDuesBatchTranchesInTx(tx, db, {
          batchSnap: duesBatchSnap,
          duesSnaps,
          targetStatus: "reversed",
          reason: reason || "عكس سند الصرف النقدي",
          actor,
          nowIso,
        });
        if (duesQueueSnap?.exists) {
          tx.set(
            duesQueueRef,
            {
              status: "resolved",
              resolutionOutcome: "reversed",
              resolvedAt: nowIso,
              resolvedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }
      writeAuditLogInTx(tx, db, {
        action: "cash_voucher_reversed",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Reversed voucher ${voucherId}: ${reason || "Admin reversal"}`,
        before: { status: v.status, amount: v.amount },
        after: revFields,
      });
    });

    return { success: true };
  }
);

export const financeUpdateCashVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const updates = data.updates || {};
    const reason = String(data.reason || "تعديل بيانات السند المالي");

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "رقم السند غير محدد");
    }

    const isFinanceRole =
      caller.isGeneralAdmin ||
      data.currentUser?.role === "financial_manager" ||
      data.currentUser?.role === "treasury_manager" ||
      (Array.isArray(data.currentUser?.permissions) &&
        data.currentUser.permissions.includes("edit_cash_voucher"));

    if (!isFinanceRole) {
      throw new HttpsError(
        "permission-denied",
        "غير مصرح لك بتعديل بيانات السندات المالية. يلزم صلاحية مدير عام أو مدير خزانة."
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const allowedFields = [
      "description",
      "mainAccount",
      "mainAccountAr",
      "statement",
      "reportCategory",
      "cashFlowCategory",
      "nature",
      "subAccountId",
      "subAccountName",
      "costCenterId",
      "costCenterName",
      "taxDocumentType",
      "taxDetails",
      "attachments",
    ];

    const auditEntry = await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const snap = await tx.get(voucherRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", "السند المالي غير موجود في قاعدة البيانات");
      }
      const existing = snap.data();

      const diff = {};
      const sanitizedUpdates = {};
      for (const field of allowedFields) {
        if (updates[field] !== undefined) {
          sanitizedUpdates[field] = updates[field];
          const oldVal = existing[field] !== undefined ? existing[field] : null;
          const newVal = updates[field] !== undefined ? updates[field] : null;
          if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
            diff[field] = { before: oldVal, after: newVal };
          }
        }
      }
      if (sanitizedUpdates.taxDocumentType !== undefined) {
        sanitizedUpdates.isTaxOfficial = sanitizedUpdates.taxDocumentType === "taxable";
      }

      const entry = {
        action: "voucher_edited",
        timestamp: nowIso,
        userId: actor.effectiveUserId,
        userName: actor.effectiveUserName,
        userRole: caller.role,
        reason,
        diff,
      };
      const currentAuditLog = Array.isArray(existing.auditLog) ? existing.auditLog : [];

      tx.update(voucherRef, {
        ...sanitizedUpdates,
        auditLog: [...currentAuditLog, entry],
        updatedAt: nowIso,
        lastEditedByUserId: actor.effectiveUserId,
        lastEditedByName: actor.effectiveUserName,
        lastEditedAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "cash_voucher_edited",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Updated metadata on voucher ${voucherId}`,
        before: diff,
        after: sanitizedUpdates,
      });

      return entry;
    });

    return { success: true, voucherId, auditEntry };
  }
);

export const financeInitiateInterSafeTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const sourceSafeId = String(data.sourceSafeId || "").trim();
    const targetSafeId = String(data.targetSafeId || "").trim();
    const numAmount = round2(Number(data.amount) || 0);
    const feeAmount = round2(Math.max(0, Number(data.feeAmount) || 0));
    const transferRef = String(data.transferRef || "").trim();
    const counterpartyHandle = String(data.counterpartyHandle || "").trim();
    const currency = String(data.currency || "EGP").trim() || "EGP";
    const denominations = data.denominations || {};
    const description = String(data.description || "").trim();
    const attachments = Array.isArray(data.attachments) ? data.attachments : [];

    if (!sourceSafeId || !targetSafeId) {
      throw new HttpsError("invalid-argument", "يرجى تحديد الخزينة المصدر والخزينة المستلمة");
    }
    if (sourceSafeId === targetSafeId) {
      throw new HttpsError("invalid-argument", "لا يمكن التحويل لنفس الخزينة");
    }
    if (numAmount <= 0) {
      throw new HttpsError("invalid-argument", "مبلغ التحويل يجب أن يكون أكبر من الصفر");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const dateStr = nowIso.slice(0, 10).replace(/-/g, "");
    const voucherDate = String(data.date || nowIso.slice(0, 10)).slice(0, 10);
    const voucherId = `TRF-${sourceSafeId.toUpperCase()}-${dateStr}-${Date.now().toString().slice(-4)}`;

    const db = getFirestore();
    const resultMeta = await db.runTransaction(async (tx) => {
      const sourceSafeRef = db.collection("cash_safes").doc(sourceSafeId);
      const targetSafeRef = db.collection("cash_safes").doc(targetSafeId);
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const accLinksRef = db.collection("system_config").doc("accounting_links");

      const [sourceSnap, targetSnap, accLinksSnap] = await Promise.all([
        tx.get(sourceSafeRef),
        tx.get(targetSafeRef),
        tx.get(accLinksRef),
      ]);

      if (!sourceSnap.exists) {
        throw new HttpsError("not-found", `الخزينة المصدر (${sourceSafeId}) غير موجودة`);
      }
      if (!targetSnap.exists) {
        throw new HttpsError("not-found", `الخزينة المستلمة (${targetSafeId}) غير موجودة`);
      }

      const sourceSafeData = sourceSnap.data();
      const targetSafeData = targetSnap.data();
      const sourceIsVirtual = isVirtualSafeDoc(sourceSafeData);
      const targetIsVirtual = isVirtualSafeDoc(targetSafeData);
      const effectiveFee = sourceIsVirtual ? feeAmount : 0;
      const totalDeduction = round2(numAmount + effectiveFee);

      const sourceWallet = sourceSafeData.balances?.[currency] || {
        currentBalance: 0,
        denominations: {},
      };
      const currentBal = Number(sourceWallet.currentBalance) || 0;
      const currentDenoms = { ...(sourceWallet.denominations || {}) };

      if (currentBal < totalDeduction) {
        throw new HttpsError(
          "failed-precondition",
          effectiveFee > 0
            ? `رصيد الخزينة المصدر (${currentBal.toLocaleString()} ${currency}) لا يكفي لتحويل (${numAmount.toLocaleString()}) مضافاً إليه العمولة (${effectiveFee.toLocaleString()})`
            : `رصيد الخزينة المصدر (${currentBal.toLocaleString()} ${currency}) لا يكفي لتحويل (${numAmount.toLocaleString()} ${currency})`
        );
      }

      if (currency === "EGP" && !sourceIsVirtual) {
        if (!validateBanknoteMatch(numAmount, denominations)) {
          throw new HttpsError("invalid-argument", "إجمالي الفئات الورقية لا يتطابق مع مبلغ التحويل");
        }
        const sufficiency = checkSufficientBanknotes(currentDenoms, denominations, true);
        if (!sufficiency.isSufficient) {
          const detailStr = sufficiency.shortages
            .map((s) => `فئة ${s.denom} ج (المطلوب: ${s.requested}، المتوفر: ${s.available})`)
            .join("، ");
          throw new HttpsError("failed-precondition", `الفئات الورقية المتوفرة بالخزينة المصدر لا تكفي: ${detailStr}`);
        }

        if (!targetIsVirtual) {
          const targetWallet = targetSafeData.balances?.[currency] || {
            currentBalance: 0,
            denominations: {},
          };
          const targetDenoms = targetWallet.denominations || {};
          const targetShortages = [];
          for (const denom of EGP_DENOMINATIONS) {
            const count = Number(denominations?.[denom]) || 0;
            if (count < 0) {
              const needed = -count;
              const avail = Number(targetDenoms[denom]) || 0;
              if (needed > avail) {
                targetShortages.push(
                  `فئة ${denom} ج (المطلوب كفكة من الخزينة المستلمة: ${needed}، المتوفر: ${avail})`
                );
              }
            }
          }
          if (targetShortages.length > 0) {
            throw new HttpsError(
              "failed-precondition",
              `الفئات الورقية المطلوب استردادها كفكة غير متوفرة بالخزينة المستلمة: ${targetShortages.join("، ")}`
            );
          }
        }

        for (const denom of EGP_DENOMINATIONS) {
          const count = Number(denominations?.[denom]) || 0;
          currentDenoms[denom] = Math.max(0, (Number(currentDenoms[denom]) || 0) - count);
        }
      }

      const balAfterPrincipal = Math.max(0, round2(currentBal - numAmount));
      const newSourceBal = Math.max(0, round2(currentBal - totalDeduction));
      tx.update(sourceSafeRef, buildSafeUpdatePayload(currency, newSourceBal, currentDenoms, nowIso));

      const sourceNameAr = sourceSafeData.nameAr || sourceSafeId;
      const sourceNameEn = sourceSafeData.nameEn || sourceSafeData.nameAr || sourceSafeId;
      const targetNameAr = targetSafeData.nameAr || targetSafeId;
      const targetNameEn = targetSafeData.nameEn || targetSafeData.nameAr || targetSafeId;
      const needsReceiverBanknotes = sourceIsVirtual && !targetIsVirtual;

      const transferDoc = {
        id: voucherId,
        voucherNumber: voucherId,
        type: "safe_transfer",
        typeAr: "تحويل بين الخزائن",
        typeEn: "Inter-Safe Transfer",
        status: "pending_receiver_approval",
        direction: "out",
        safeId: sourceSafeId,
        sourceSafeId,
        sourceSafeNameAr: sourceNameAr,
        sourceSafeNameEn: sourceNameEn,
        targetSafeId,
        targetSafeNameAr: targetNameAr,
        targetSafeNameEn: targetNameEn,
        amount: numAmount,
        amountInEGP: numAmount,
        currency,
        exchangeRate: 1,
        denominations: sourceIsVirtual ? {} : denominations,
        needsReceiverBanknotes,
        transferRef,
        counterpartyHandle,
        feeAmount: effectiveFee,
        hasFeeChild: effectiveFee > 0,
        feeChildId: effectiveFee > 0 ? `${voucherId}.2` : "",
        mainAccount: "1020101",
        mainAccountAr: "تحويلات داخلية بين الخزائن",
        mainAccountEn: "Internal Safe Transfers",
        description: description || `تحويل سيولة نقدية من ${sourceNameAr} إلى ${targetNameAr}`,
        attachments,
        date: voucherDate,
        accountingMonth: voucherDate.slice(0, 7),
        effectiveAccountingDate: voucherDate,
        sourceCustodianId: sourceSafeData.responsibleUserId || actor.effectiveUserId,
        targetCustodianId: targetSafeData.responsibleUserId || "",
        targetAuthorizerId: targetSafeData.authorizerUserId || "",
        issuedByUserId: actor.effectiveUserId,
        issuedByName: actor.effectiveUserName,
        initiatedByUserId: actor.effectiveUserId,
        initiatedByName: actor.effectiveUserName,
        initiatedAt: nowIso,
        balanceAfter: balAfterPrincipal,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(voucherRef, transferDoc);

      if (effectiveFee > 0) {
        const feeGl = resolveVirtualSafeFeeGl(accLinksSnap?.exists ? accLinksSnap.data() : null);
        const feeChildDoc = buildFeeChildVoucherDoc({
          parentVoucherId: voucherId,
          safeId: sourceSafeId,
          feeAmount: effectiveFee,
          currency,
          exchangeRate: 1,
          feeGl,
          transferRef,
          counterpartyHandle,
          date: voucherDate,
          accountingMonth: voucherDate.slice(0, 7),
          effectiveAccountingDate: voucherDate,
          actor,
          balanceAfter: newSourceBal,
          nowIso,
        });
        tx.set(db.collection("cash_transactions").doc(feeChildDoc.id), feeChildDoc);
      }

      writeAuditLogInTx(tx, db, {
        action: "inter_safe_transfer_initiated",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Initiated transfer ${voucherId}: ${numAmount} ${currency} from ${sourceSafeId} -> ${targetSafeId}`,
        after: transferDoc,
      });

      return {
        sourceName: sourceNameAr,
        targetName: targetNameAr,
        targetCustodianId: targetSafeData.responsibleUserId || null,
      };
    });

    return {
      success: true,
      voucherId,
      status: "pending_receiver_approval",
      ...resultMeta,
      message: `تم خصم المبلغ من ${resultMeta.sourceName} وإرسال إشعار استلام لمسؤول ${resultMeta.targetName}`,
    };
  }
);

export const financeConfirmInterSafeTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "معرف السند غير صالح");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const vSnap = await tx.get(voucherRef);
      if (!vSnap.exists) {
        throw new HttpsError("not-found", `سند التحويل (${voucherId}) غير موجود`);
      }
      const voucher = vSnap.data();
      if (voucher.status !== "pending_receiver_approval") {
        throw new HttpsError(
          "failed-precondition",
          `حالة التحويل الحالية (${voucher.status}) لا تسمح بالتأكيد`
        );
      }

      const targetSafeId = voucher.targetSafeId;
      const targetSafeRef = db.collection("cash_safes").doc(targetSafeId);
      const targetSnap = await tx.get(targetSafeRef);
      if (!targetSnap.exists) {
        throw new HttpsError("not-found", `الخزينة المستلمة (${targetSafeId}) غير موجودة`);
      }

      const targetSafeData = targetSnap.data();
      const targetIsVirtual = isVirtualSafeDoc(targetSafeData);
      const currency = voucher.currency || "EGP";
      const numAmount = round2(Number(voucher.amount) || 0);
      const targetWallet = targetSafeData.balances?.[currency] || {
        currentBalance: 0,
        denominations: {},
      };
      const currentTargetBal = Number(targetWallet.currentBalance) || 0;
      const targetDenoms = { ...(targetWallet.denominations || {}) };

      let confirmedDenoms = voucher.denominations || {};
      if (currency === "EGP" && !targetIsVirtual) {
        if (voucher.needsReceiverBanknotes) {
          const receiverDenoms = data.denominations || {};
          if (!validateBanknoteMatch(numAmount, receiverDenoms)) {
            throw new HttpsError(
              "invalid-argument",
              "يرجى إدخال تفقيط الفئات الورقية المستلمة بحيث يطابق مبلغ التحويل"
            );
          }
          confirmedDenoms = receiverDenoms;
        }
        for (const denom of EGP_DENOMINATIONS) {
          const count = Number(confirmedDenoms?.[denom]) || 0;
          targetDenoms[denom] = Math.max(0, (Number(targetDenoms[denom]) || 0) + count);
        }
      }

      const newTargetBal = round2(currentTargetBal + numAmount);
      tx.update(targetSafeRef, buildSafeUpdatePayload(currency, newTargetBal, targetDenoms, nowIso));

      const updateFields = {
        status: "posted",
        ...(voucher.needsReceiverBanknotes && !targetIsVirtual
          ? { denominations: confirmedDenoms, receiverBanknotesCaptured: true }
          : {}),
        receivedByUserId: actor.effectiveUserId,
        receivedByName: actor.effectiveUserName,
        receivedAt: nowIso,
        approvedByUserId: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        targetBalanceAfter: newTargetBal,
        updatedAt: nowIso,
      };
      tx.update(voucherRef, updateFields);

      writeAuditLogInTx(tx, db, {
        action: "inter_safe_transfer_confirmed",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Confirmed transfer ${voucherId} on ${targetSafeId}: ${numAmount} ${currency}`,
        before: { status: voucher.status },
        after: updateFields,
      });
    });

    return { success: true, voucherId, status: "posted" };
  }
);

export const financeRejectInterSafeTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const reason =
      String(data.reason || "").trim() || "تم رفض استلام التحويل من قبل مسؤول الخزينة المستلمة";

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "معرف السند غير صالح");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("cash_transactions").doc(voucherId);
      const vSnap = await tx.get(voucherRef);
      if (!vSnap.exists) {
        throw new HttpsError("not-found", `سند التحويل (${voucherId}) غير موجود`);
      }
      const voucher = vSnap.data();
      if (voucher.status !== "pending_receiver_approval") {
        throw new HttpsError(
          "failed-precondition",
          `حالة التحويل الحالية (${voucher.status}) لا تسمح بالرفض`
        );
      }

      const sourceSafeId = voucher.sourceSafeId || voucher.safeId;
      const sourceSafeRef = db.collection("cash_safes").doc(sourceSafeId);
      const feeChildRef =
        voucher.hasFeeChild && voucher.feeChildId
          ? db.collection("cash_transactions").doc(voucher.feeChildId)
          : null;
      const [sourceSnap, feeChildSnap] = await Promise.all([
        tx.get(sourceSafeRef),
        feeChildRef ? tx.get(feeChildRef) : Promise.resolve(null),
      ]);
      if (!sourceSnap.exists) {
        throw new HttpsError(
          "not-found",
          `الخزينة المصدر (${sourceSafeId}) غير موجودة لإعادة الأموال`
        );
      }

      const sourceSafeData = sourceSnap.data();
      const sourceIsVirtual = isVirtualSafeDoc(sourceSafeData);
      const activeFeeData =
        feeChildSnap?.exists && feeChildSnap.data()?.status === "posted"
          ? feeChildSnap.data()
          : null;
      const feeToRestore = activeFeeData ? round2(Number(activeFeeData.amount) || 0) : 0;
      const currency = voucher.currency || "EGP";
      const numAmount = round2(Number(voucher.amount) || 0);
      const sourceWallet = sourceSafeData.balances?.[currency] || {
        currentBalance: 0,
        denominations: {},
      };
      const sourceDenoms = { ...(sourceWallet.denominations || {}) };

      if (currency === "EGP" && !sourceIsVirtual) {
        for (const denom of EGP_DENOMINATIONS) {
          const count = Number(voucher.denominations?.[denom]) || 0;
          sourceDenoms[denom] = Math.max(0, (Number(sourceDenoms[denom]) || 0) + count);
        }
      }

      const refundedBal = round2((Number(sourceWallet.currentBalance) || 0) + numAmount + feeToRestore);
      tx.update(sourceSafeRef, buildSafeUpdatePayload(currency, refundedBal, sourceDenoms, nowIso));

      if (feeChildRef && activeFeeData) {
        tx.update(feeChildRef, {
          status: "reversed",
          isReversed: true,
          reversalReason: `عكس تلقائي بسبب رفض التحويل (${voucherId}): ${reason}`,
          reversedByUserId: actor.effectiveUserId,
          reversedByName: actor.effectiveUserName,
          reversedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const rejectFields = {
        status: "rejected",
        rejectedByUserId: actor.effectiveUserId,
        rejectedByName: actor.effectiveUserName,
        rejectedReason: reason,
        rejectedAt: nowIso,
        refundedBalanceAfter: refundedBal,
        updatedAt: nowIso,
      };
      tx.update(voucherRef, rejectFields);

      writeAuditLogInTx(tx, db, {
        action: "inter_safe_transfer_rejected",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Rejected transfer ${voucherId}, refunded ${numAmount} ${currency} to ${sourceSafeId}`,
        before: { status: voucher.status },
        after: rejectFields,
      });
    });

    return { success: true, voucherId, status: "rejected" };
  }
);

export const financeExecuteChangeExchange = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const safeId = String(data.safeId || "").trim();
    const notesGivenOut = data.notesGivenOut || {};
    const notesTakenIn = data.notesTakenIn || {};
    const notes = String(data.notes || "");

    const outTotal = calculateBanknoteTotal(notesGivenOut);
    const inTotal = calculateBanknoteTotal(notesTakenIn);

    if (Math.abs(outTotal - inTotal) > 0.005) {
      throw new HttpsError(
        "invalid-argument",
        `عملية الفكة يجب أن تكون متوازنة القيمة تماماً: الخارج (${outTotal} ج.م) لا يساوي الداخل (${inTotal} ج.م)`
      );
    }
    if (outTotal <= 0) {
      throw new HttpsError("invalid-argument", "يرجى تحديد الفئات المراد فكها واستبدالها");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const dateStr = nowIso.slice(0, 10).replace(/-/g, "");
    const voucherId = `VCH-${safeId}-${dateStr}-EXCH-${Math.floor(1000 + Math.random() * 9000)}`;

    const db = getFirestore();
    await db.runTransaction(async (tx) => {
      const safeRef = db.collection("cash_safes").doc(safeId);
      const safeSnap = await tx.get(safeRef);
      if (!safeSnap.exists) {
        throw new HttpsError("not-found", "الخزينة غير موجودة");
      }

      const safeData = safeSnap.data();
      const currWallet = safeData.balances?.EGP || {
        currentBalance: 0,
        denominations: {},
      };
      const currentDenoms = currWallet.denominations || {};

      const sufficiency = checkSufficientBanknotes(currentDenoms, notesGivenOut, true);
      if (!sufficiency.isSufficient) {
        const detailStr = sufficiency.shortages
          .map((s) => `فئة ${s.denom} ج (المطلوب: ${s.requested}، المتوفر: ${s.available})`)
          .join("، ");
        throw new HttpsError(
          "failed-precondition",
          `الفئات المراد فكها غير متوفرة بالكامل في الخزينة: ${detailStr}`
        );
      }

      const updatedDenoms = { ...currentDenoms };
      for (const denom of EGP_DENOMINATIONS) {
        const outC = Number(notesGivenOut[denom]) || 0;
        const inC = Number(notesTakenIn[denom]) || 0;
        updatedDenoms[denom] = Math.max(0, (Number(updatedDenoms[denom]) || 0) - outC + inC);
      }

      tx.update(safeRef, {
        "balances.EGP.denominations": updatedDenoms,
        denominations: updatedDenoms,
        updatedAt: nowIso,
      });

      const voucherDoc = {
        id: voucherId,
        safeId,
        type: "change_exchange",
        typeAr: "فكة وتظبيط فئات",
        direction: "zero_sum",
        status: "posted",
        amount: outTotal,
        currency: "EGP",
        exchangeRate: 1,
        amountInEGP: outTotal,
        denominations: notesTakenIn,
        changeExchangeDetails: { notesGivenOut, notesTakenIn },
        mainAccount: "1020101",
        mainAccountAr: "فكة وتظبيط فئات نقدية",
        description: notes || "عملية فكة وتبديل فئات ورقية داخل الخزينة",
        issuedByUserId: actor.effectiveUserId,
        issuedByName: actor.effectiveUserName,
        approvedByUserId: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        balanceAfter: currWallet.currentBalance,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("cash_transactions").doc(voucherId), voucherDoc);

      writeAuditLogInTx(tx, db, {
        action: "safe_change_exchange",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Zero-sum change exchange ${voucherId} (${outTotal} EGP) on ${safeId}`,
        after: voucherDoc,
      });
    });

    return { success: true, voucherId };
  }
);

export const financeTransferSafeToBank = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const sourceSafeId = String(data.sourceSafeId || "").trim();
    const targetBankAccountId = String(data.targetBankAccountId || "").trim();
    const numAmount = round2(Number(data.amount) || 0);
    const feeAmount = round2(Math.max(0, Number(data.feeAmount) || 0));
    const transferRef = String(data.transferRef || "").trim();
    const counterpartyHandle = String(data.counterpartyHandle || "").trim();
    const bankTxStatus = data.bankTxStatus === "not_yet" ? "not_yet" : "done";
    const description = String(data.description || "").trim();
    const attachments = Array.isArray(data.attachments) ? data.attachments : [];
    const denominations = data.denominations || {};
    const currency = String(data.currency || "EGP").trim() || "EGP";

    if (!sourceSafeId || !targetBankAccountId) {
      throw new HttpsError("invalid-argument", "يرجى تحديد الخزينة المصدر والحساب البنكي المستلم");
    }
    if (numAmount <= 0) {
      throw new HttpsError("invalid-argument", "مبلغ التحويل يجب أن يكون أكبر من الصفر");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const voucherDate = String(data.date || nowIso.slice(0, 10)).slice(0, 10);
    const dateCompact = voucherDate.replace(/-/g, "") || nowIso.slice(0, 10).replace(/-/g, "");
    const voucherId = `BTF-${sourceSafeId.toUpperCase()}-${dateCompact}-${Date.now().toString().slice(-4)}`;
    const bankCounterId = `bank_tx_${dateCompact}`;
    const accountingMonth = voucherDate.slice(0, 7);

    const db = getFirestore();
    const result = await db.runTransaction(async (tx) => {
      const sourceSafeRef = db.collection("cash_safes").doc(sourceSafeId);
      const bankRef = db.collection("corporate_banks").doc(targetBankAccountId);
      const bankCounterRef = db.collection("system_counters").doc(bankCounterId);
      const accLinksRef = db.collection("system_config").doc("accounting_links");

      const [sourceSnap, bankSnap, bankCounterSnap, accLinksSnap] = await Promise.all([
        tx.get(sourceSafeRef),
        tx.get(bankRef),
        tx.get(bankCounterRef),
        tx.get(accLinksRef),
      ]);

      if (!sourceSnap.exists) {
        throw new HttpsError("not-found", `الخزينة المصدر (${sourceSafeId}) غير موجودة`);
      }
      if (!bankSnap.exists) {
        throw new HttpsError("not-found", `الحساب البنكي (${targetBankAccountId}) غير موجود`);
      }

      const sourceSafeData = sourceSnap.data() || {};
      const bankData = bankSnap.data() || {};
      const accLinks = accLinksSnap?.exists ? accLinksSnap.data() : {};
      const sourceIsVirtual = isVirtualSafeDoc(sourceSafeData);
      const effectiveFee = sourceIsVirtual ? feeAmount : 0;
      const totalDeduction = round2(numAmount + effectiveFee);

      const sourceWallet = sourceSafeData.balances?.[currency] || {
        currentBalance: 0,
        denominations: {},
      };
      const currentBal = Number(sourceWallet.currentBalance) || 0;
      const currentDenoms = { ...(sourceWallet.denominations || {}) };

      if (currentBal < totalDeduction) {
        throw new HttpsError(
          "failed-precondition",
          effectiveFee > 0
            ? `رصيد الخزينة (${currentBal.toLocaleString()} ${currency}) لا يكفي للمبلغ (${numAmount.toLocaleString()}) مضافاً إليه العمولة (${effectiveFee.toLocaleString()})`
            : `رصيد الخزينة (${currentBal.toLocaleString()} ${currency}) لا يكفي لتحويل (${numAmount.toLocaleString()} ${currency})`
        );
      }

      if (currency === "EGP" && !sourceIsVirtual) {
        if (!validateBanknoteMatch(numAmount, denominations)) {
          throw new HttpsError("invalid-argument", "إجمالي الفئات الورقية لا يتطابق مع مبلغ الإيداع البنكي");
        }
        const suf = checkSufficientBanknotes(currentDenoms, denominations, true);
        if (!suf.isSufficient) {
          throw new HttpsError("failed-precondition", "الفئات الورقية المتوفرة بالخزينة لا تكفي");
        }
        for (const denom of EGP_DENOMINATIONS) {
          const count = Number(denominations?.[denom]) || 0;
          currentDenoms[denom] = Math.max(0, (Number(currentDenoms[denom]) || 0) - count);
        }
      }

      const seqPlan = prepareSequentialCounterFromSnap(
        bankCounterSnap,
        bankCounterRef,
        `BNK-${dateCompact}-`,
        3
      );
      seqPlan.commitCounter(tx);
      const linkedBankTxId = seqPlan.formattedId;

      const balAfterPrincipal = Math.max(0, round2(currentBal - numAmount));
      const newSourceBal = Math.max(0, round2(currentBal - totalDeduction));
      tx.update(sourceSafeRef, buildSafeUpdatePayload(currency, newSourceBal, currentDenoms, nowIso));

      const sourceNameAr = sourceSafeData.nameAr || sourceSafeId;
      const bankDisplayAr = bankData.bankNameAr || bankData.accountLabel || targetBankAccountId;
      const bankDisplayEn = bankData.bankNameEn || bankData.accountLabel || targetBankAccountId;
      const finalDesc =
        description || `تحويل من ${sourceNameAr} إلى ${bankDisplayAr}${transferRef ? ` (مرجع ${transferRef})` : ""}`;

      const bankCurrency = bankData.currency || currency || "EGP";
      const bankTxDoc = {
        id: linkedBankTxId,
        bankAccountId: targetBankAccountId,
        bankGroup: bankData.bankGroup || "",
        bankAccountNameAr: bankDisplayAr,
        bankAccountNameEn: bankDisplayEn,
        currency: bankCurrency,
        tranxType: sourceIsVirtual ? "transfer_in" : "cash_deposit",
        tranxTypeLabelAr: sourceIsVirtual ? "تحويل وارد من محفظة أو إنستاباي" : "إيداع نقدي من خزينة",
        tranxTypeLabelEn: sourceIsVirtual ? "Transfer from Virtual Safe / Wallet" : "Cash Deposit from Vault",
        postingDate: voucherDate,
        documentDate: voucherDate,
        expectedValueDate: voucherDate,
        valueDate: bankTxStatus === "done" ? voucherDate : "",
        accountingMonth,
        effectiveAccountingDate: voucherDate,
        status: bankTxStatus,
        debit: numAmount,
        credit: 0,
        feeAmount: 0,
        refNumber: transferRef || voucherId,
        description: finalDesc,
        counterAccountCode: sourceSafeData.glAccountCode || "1020101",
        counterAccountNameAr: sourceNameAr,
        linkedSafeTransferId: voucherId,
        isTaxOfficial: false,
        isRevised: false,
        isDeleted: false,
        glRoutingStatus: "routed",
        attachments,
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const bankJe = buildBankJournalEntryPayload({
        txDoc: bankTxDoc,
        accountDoc: { id: targetBankAccountId, ...bankData },
        accountingLinks: accLinks || {},
        actorName: actor.effectiveUserName,
        nowIso,
        mode: bankTxStatus === "done" ? "cleared" : "notes_transit",
      });
      const safeVoucherDoc = {
        id: voucherId,
        voucherNumber: voucherId,
        safeId: sourceSafeId,
        sourceSafeId,
        sourceSafeNameAr: sourceNameAr,
        sourceSafeNameEn: sourceSafeData.nameEn || sourceNameAr,
        type: "bank_transfer",
        typeAr: "تحويل إلى حساب بنكي",
        typeEn: "Transfer to Bank",
        direction: "out",
        status: "posted",
        amount: numAmount,
        amountInEGP: numAmount,
        currency,
        exchangeRate: 1,
        denominations: sourceIsVirtual ? {} : denominations,
        targetBankAccountId,
        targetBankNameAr: bankDisplayAr,
        targetBankNameEn: bankDisplayEn,
        linkedBankTxId,
        linkedBankJeId: bankJe?.id || "",
        glHandledByBankTx: true,
        bankTxStatus,
        transferRef,
        counterpartyHandle,
        feeAmount: effectiveFee,
        hasFeeChild: effectiveFee > 0,
        feeChildId: effectiveFee > 0 ? `${voucherId}.2` : "",
        mainAccount: "1020101",
        mainAccountAr: "تحويلات إلى حسابات بنكية",
        description: finalDesc,
        attachments,
        date: voucherDate,
        accountingMonth,
        effectiveAccountingDate: voucherDate,
        isTaxOfficial: false,
        taxDocumentType: "no_document",
        issuedByUserId: actor.effectiveUserId,
        issuedByName: actor.effectiveUserName,
        approvedByUserId: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        balanceAfter: balAfterPrincipal,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("cash_transactions").doc(voucherId), safeVoucherDoc);

      if (effectiveFee > 0) {
        const feeGl = resolveVirtualSafeFeeGl(accLinks);
        const feeChildDoc = buildFeeChildVoucherDoc({
          parentVoucherId: voucherId,
          safeId: sourceSafeId,
          feeAmount: effectiveFee,
          currency,
          exchangeRate: 1,
          feeGl,
          transferRef,
          counterpartyHandle,
          date: voucherDate,
          accountingMonth,
          effectiveAccountingDate: voucherDate,
          actor,
          balanceAfter: newSourceBal,
          nowIso,
        });
        tx.set(db.collection("cash_transactions").doc(feeChildDoc.id), feeChildDoc);
      }

      tx.set(db.collection("bank_transactions").doc(linkedBankTxId), bankTxDoc);

      if (bankTxStatus === "done") {
        const prevBankBal =
          Number(bankData.currentBalance ?? bankData.openingBalance ?? bankData.balance ?? 0) || 0;
        const nextBankBal = round2(prevBankBal + numAmount);
        const bankPatch = { currentBalance: nextBankBal, balance: nextBankBal, updatedAt: nowIso };
        if (bankData.balances && typeof bankData.balances === "object") {
          const prevCurr = Number(bankData.balances?.[bankCurrency]?.currentBalance ?? prevBankBal) || 0;
          bankPatch[`balances.${bankCurrency}.currentBalance`] = round2(prevCurr + numAmount);
        }
        tx.set(bankRef, bankPatch, { merge: true });
      }

      if (bankJe) {
        bankJe.entryDate = voucherDate;
        bankJe.physicalDate = voucherDate;
        bankJe.accountingMonth = accountingMonth;
        tx.set(db.collection("journal_entries").doc(bankJe.id), bankJe);
      }

      writeAuditLogInTx(tx, db, {
        action: "safe_to_bank_transfer",
        module: "finance",
        collectionName: "cash_transactions",
        docId: voucherId,
        actor,
        summary: `Transferred ${numAmount} ${currency} (fee ${effectiveFee}) from safe ${sourceSafeId} to bank ${targetBankAccountId} (${linkedBankTxId}, ${bankTxStatus})`,
        after: { voucherId, linkedBankTxId, bankTxStatus, feeAmount: effectiveFee },
      });

      return { voucherId, linkedBankTxId, newSourceBal, bankTxStatus };
    });

    return { success: true, ...result };
  }
);

export const financeExecuteSafeCountAudit = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const safeId = String(data.safeId || "").trim();
    const countedDenominations = data.countedDenominations || {};
    const rawActualBalance = data.actualBalance;
    const notes = String(data.notes || "");
    const accountingLinks = data.accountingLinks || null;

    if (!safeId) {
      throw new HttpsError("invalid-argument", "Safe ID is required.");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const dateStr = nowIso.slice(0, 10).replace(/-/g, "");
    const countSessionId = `COUNT-${safeId}-${dateStr}-${Math.floor(1000 + Math.random() * 9000)}`;

    const db = getFirestore();
    const auditResult = await db.runTransaction(async (tx) => {
      const safeRef = db.collection("cash_safes").doc(safeId);
      const safeSnap = await tx.get(safeRef);
      if (!safeSnap.exists) {
        throw new HttpsError("not-found", "الخزينة غير موجودة");
      }

      const safeData = safeSnap.data();
      const safeIsVirtual = isVirtualSafeDoc(safeData);
      const countedTotal = safeIsVirtual
        ? round2(Math.max(0, Number(rawActualBalance) || 0))
        : calculateBanknoteTotal(countedDenominations);
      const savedDenoms = safeIsVirtual ? {} : countedDenominations;

      const currWallet = safeData.balances?.EGP || {
        currentBalance: 0,
        denominations: {},
      };
      const bookTotal = Number(currWallet.currentBalance) || 0;
      const variance = round2(countedTotal - bookTotal);
      let adjId = null;

      if (Math.abs(variance) >= 0.01) {
        const isSurplus = variance > 0;
        const absVariance = Math.abs(variance);
        const discrepancyCode =
          accountingLinks?.cashDiscrepancyAccount?.primaryCode ||
          (isSurplus ? "4010204" : "3020209");
        const discrepancyName = isSurplus
          ? accountingLinks?.cashDiscrepancyAccount?.nameAr ||
            "أرباح وفروق تسوية جرد الخزينة (زيادة نقدية)"
          : accountingLinks?.cashDiscrepancyAccount?.nameAr ||
            "عجز وفروق تسوية جرد الخزينة (عجز نقدي)";

        adjId = `VCH-${safeId}-${dateStr}-ADJ-${Math.floor(1000 + Math.random() * 9000)}`;
        tx.set(db.collection("cash_transactions").doc(adjId), {
          id: adjId,
          safeId,
          type: "balance_adjustment",
          typeAr: isSurplus ? "تظبيط رصيد (زيادة خزينة)" : "تظبيط رصيد (عجز خزينة)",
          direction: isSurplus ? "in" : "out",
          status: "posted",
          isTaxOfficial: false,
          taxDocumentType: "no_document",
          amount: absVariance,
          currency: "EGP",
          exchangeRate: 1,
          amountInEGP: absVariance,
          denominations: savedDenoms,
          mainAccount: discrepancyCode,
          mainAccountAr: discrepancyName,
          description: safeIsVirtual
            ? `مطابقة رصيد حساب افتراضي (${isSurplus ? "زيادة" : "عجز"} بقيمة ${absVariance.toLocaleString()} ج.م): ${notes}`
            : `تسوية جرد فعلي (${isSurplus ? "زيادة" : "عجز"} بقيمة ${absVariance.toLocaleString()} ج.م): ${notes}`,
          issuedByUserId: actor.effectiveUserId,
          issuedByName: actor.effectiveUserName,
          approvedByUserId: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          balanceAfter: countedTotal,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      tx.update(
        safeRef,
        buildSafeUpdatePayload("EGP", countedTotal, savedDenoms, nowIso)
      );

      const sessionDoc = {
        id: countSessionId,
        safeId,
        auditDate: nowIso,
        auditorUserId: actor.effectiveUserId,
        auditorName: actor.effectiveUserName,
        countedAmount: countedTotal,
        bookAmount: bookTotal,
        variance,
        denominationsCount: savedDenoms,
        isVirtualReconciliation: safeIsVirtual,
        adjustmentTransactionId: adjId,
        notes:
          notes ||
          (variance === 0
            ? (safeIsVirtual ? "رصيد مطابق للتطبيق بالكامل" : "جرد فعلي مطابق للدفاتر بالكامل")
            : `تم تسوية فارق قدره ${variance} ج.م`),
        status: variance === 0 ? "verified_balanced" : "adjusted_with_voucher",
        createdAt: nowIso,
      };
      tx.set(db.collection("cash_count_sessions").doc(countSessionId), sessionDoc);

      writeAuditLogInTx(tx, db, {
        action: safeIsVirtual ? "virtual_safe_reconciliation" : "safe_count_audit",
        module: "finance",
        collectionName: "cash_count_sessions",
        docId: countSessionId,
        actor,
        summary: `${safeIsVirtual ? "Virtual safe balance reconciliation" : "Physical safe audit"} ${countSessionId} on ${safeId} (variance ${variance})`,
        before: { bookTotal },
        after: { countedTotal, variance, adjustmentVoucherId: adjId },
      });

      return { adjId, countedTotal };
    });

    return {
      success: true,
      countSessionId,
      adjustmentVoucherId: auditResult.adjId,
      countedTotal: auditResult.countedTotal,
    };
  }
);

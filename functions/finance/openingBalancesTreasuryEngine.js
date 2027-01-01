/**
 * Go-Live Opening Balances — Phase 2 Treasury Posting Engine (Cloud Function).
 *
 * General Admin callable: `financePostOpeningTreasuryTab`
 * Supported `tabId`: "safes" | "banks" | "cheques"
 * Supported `action`: "post" | "unlock"
 *
 * Posts deterministic, idempotent Journal Entries balanced against Suspense `20105`:
 *  - safes   -> JE-OB-SAFES   (1020101 per safe sub-ledger <-> 20105)
 *  - banks   -> JE-OB-BANKS   (1020103 / 1020104 / 2020401 / 2020402 / 20301 <-> 20105)
 *  - cheques -> JE-OB-CHEQUES (1020302 / 2020103 per party sub-ledger <-> 20105 + `bank_transactions/OB-CHQ-*` as `not_yet`)
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { getCairoTodayIso } from "./bankTransactionHelpers.js";

const EGP_SAFE_DENOMS = [200, 100, 50, 20, 10, 5, 1, 0.5];
const OPENING_SUSPENSE_CODE = "20105";
const JE_ID_BY_TAB = {
  safes: "JE-OB-SAFES",
  banks: "JE-OB-BANKS",
  cheques: "JE-OB-CHEQUES",
};

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function sanitizeDenominationsMap(raw = {}) {
  const out = {};
  for (const denom of EGP_SAFE_DENOMS) {
    const rawVal = raw?.[denom] ?? raw?.[String(denom)];
    const parsed = Math.floor(Number(rawVal) || 0);
    out[String(denom)] = parsed > 0 ? parsed : 0;
  }
  return out;
}

function computeSafeDenominationTotal(denominations = {}) {
  let total = 0;
  for (const denom of EGP_SAFE_DENOMS) {
    const count = Number(denominations?.[denom] ?? denominations?.[String(denom)]) || 0;
    if (count > 0) total += denom * count;
  }
  return round2(total);
}

function classifyBankNature(bank = {}) {
  const type = String(bank?.accountType || "current").toLowerCase();
  const cat = String(bank?.accountCategory || "").toLowerCase();
  if (type === "investment_fund" || type === "investment" || cat === "fund" || Boolean(bank?.isInvestmentFund)) {
    return "investment_fund";
  }
  if (type === "loan" || cat === "loan") return "loan";
  if (type === "overdraft" || cat === "overdraft") return "overdraft";
  return "bank";
}

function computeBankOpeningBreakdown(bank = {}, record = null) {
  const nature = classifyBankNature(bank);
  const currency = String(bank?.currency || record?.currency || "EGP").toUpperCase();
  const isEgp = currency === "EGP";
  const fxRate = isEgp
    ? 1
    : Math.max(0.0001, Number(record?.fxRate ?? bank?.openingExchangeRate ?? bank?.exchangeRate) || 1);
  const rec = record || {};

  if (nature === "investment_fund") {
    const units = Number(rec.openingUnits ?? bank?.openingUnits ?? 0) || 0;
    const nav = Number(rec.openingNav ?? bank?.openingNav ?? bank?.navPerUnit ?? 0) || 0;
    const explicitBal = Number(rec.openingBalance ?? 0) || 0;
    const rawAmount =
      units > 0 && nav > 0 ? round2(units * nav) : round2(explicitBal || Number(bank?.openingBalance || 0));
    const totalEgp = round2(rawAmount * fxRate);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: units,
      openingNav: nav,
      rawAmount,
      totalEgp,
      debitEgp: totalEgp >= 0 ? totalEgp : 0,
      creditEgp: totalEgp < 0 ? Math.abs(totalEgp) : 0,
      shortTermLoanEgp: 0,
      longTermLoanEgp: 0,
    };
  }

  if (nature === "loan") {
    const hasSplit = rec.shortTermLoanEgp !== undefined || rec.longTermLoanEgp !== undefined;
    const rawShort = Number(rec.shortTermLoanEgp ?? bank?.openingLoanShortTermEgp ?? 0) || 0;
    const rawLong = Number(rec.longTermLoanEgp ?? bank?.openingLoanLongTermEgp ?? 0) || 0;
    let shortTermLoanEgp = round2(Math.max(0, rawShort) * fxRate);
    let longTermLoanEgp = round2(Math.max(0, rawLong) * fxRate);
    if (!hasSplit && shortTermLoanEgp === 0 && longTermLoanEgp === 0) {
      const fallbackRaw = Math.abs(Number(rec.openingBalance ?? bank?.openingBalance ?? 0) || 0);
      shortTermLoanEgp = round2(fallbackRaw * fxRate);
    }
    const totalEgp = round2(shortTermLoanEgp + longTermLoanEgp);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: 0,
      openingNav: 0,
      rawAmount: fxRate > 0 ? round2(-totalEgp / fxRate) : 0,
      totalEgp,
      debitEgp: 0,
      creditEgp: totalEgp,
      shortTermLoanEgp,
      longTermLoanEgp,
    };
  }

  if (nature === "overdraft") {
    const rawInput =
      rec.openingBalance !== undefined && rec.openingBalance !== ""
        ? Number(rec.openingBalance) || 0
        : Number(bank?.openingBalance ?? 0) || 0;
    const drawnAmount = Math.abs(rawInput);
    const totalEgp = round2(drawnAmount * fxRate);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: 0,
      openingNav: 0,
      rawAmount: round2(-drawnAmount),
      totalEgp,
      debitEgp: 0,
      creditEgp: totalEgp,
      shortTermLoanEgp: 0,
      longTermLoanEgp: 0,
    };
  }

  const rawBalance =
    rec.openingBalance !== undefined && rec.openingBalance !== ""
      ? Number(rec.openingBalance) || 0
      : Number(bank?.openingBalance ?? 0) || 0;
  const totalEgp = round2(rawBalance * fxRate);
  return {
    nature: "bank",
    currency,
    fxRate,
    openingUnits: 0,
    openingNav: 0,
    rawAmount: round2(rawBalance),
    totalEgp,
    debitEgp: totalEgp >= 0 ? totalEgp : 0,
    creditEgp: totalEgp < 0 ? Math.abs(totalEgp) : 0,
    shortTermLoanEgp: 0,
    longTermLoanEgp: 0,
  };
}

function balanceWithSuspense(lines, tabId) {
  let totalDebit = 0;
  let totalCredit = 0;
  for (const l of lines) {
    totalDebit += Number(l.debit) || 0;
    totalCredit += Number(l.credit) || 0;
  }
  totalDebit = round2(totalDebit);
  totalCredit = round2(totalCredit);
  const diff = round2(totalDebit - totalCredit);
  if (Math.abs(diff) >= 0.01) {
    lines.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: "تسوية الأرصدة الافتتاحية",
      nature: diff >= 0 ? "credit" : "debit",
      debit: diff < 0 ? Math.abs(diff) : 0,
      credit: diff >= 0 ? diff : 0,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `مقابل الأرصدة الافتتاحية (${tabId})`,
    });
    if (diff >= 0) totalCredit = round2(totalCredit + diff);
    else totalDebit = round2(totalDebit + Math.abs(diff));
  }
  return { lines, totalDebit, totalCredit, rawDebit: round2(totalDebit - (diff < 0 ? Math.abs(diff) : 0)), rawCredit: round2(totalCredit - (diff > 0 ? diff : 0)), suspenseDelta: diff };
}

export const financePostOpeningTreasuryTab = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can approve, post, or unlock Opening Balances tabs."
      );
    }

    const data = request.data || {};
    const tabId = String(data.tabId || "").trim();
    const action = String(data.action || "post").trim();
    const reason = String(data.reason || "").trim().slice(0, 240);

    if (!["safes", "banks", "cheques"].includes(tabId)) {
      throw new HttpsError("invalid-argument", `Unsupported treasury tabId: ${tabId}`);
    }
    if (!["post", "unlock"].includes(action)) {
      throw new HttpsError("invalid-argument", `Unsupported action: ${action}`);
    }

    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const sessionRef = db.collection("opening_balance_sessions").doc(tabId);

    // ─── UNLOCK FOR EDIT ───
    if (action === "unlock") {
      return db.runTransaction(async (tx) => {
        const sessionSnap = await tx.get(sessionRef);
        const prev = sessionSnap.exists ? sessionSnap.data() || {} : {};
        const prevHistory = Array.isArray(prev.revisionHistory) ? prev.revisionHistory : [];
        const entry = {
          action: "unlocked_for_edit",
          actorId: actor.effectiveUserId,
          actorName: actor.effectiveUserName,
          reason: reason || "General Admin unlocked tab for post-posting adjustment",
          at: nowIso,
        };
        tx.set(
          sessionRef,
          {
            tabId,
            status: "unlocked_for_edit",
            lastActiveUserId: actor.effectiveUserId,
            lastActiveUserName: actor.effectiveUserName,
            lastSavedAt: nowIso,
            revisionHistory: [...prevHistory.slice(-29), entry],
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          actor,
          action: "opening_balances_unlock",
          module: "opening_balances",
          tab: `ob_${tabId}`,
          collectionName: "opening_balance_sessions",
          docId: tabId,
          summary: `Unlocked Opening Balances tab (${tabId}) for edit${reason ? `: ${reason}` : ""}`,
          before: { status: prev.status || null },
          after: { status: "unlocked_for_edit" },
          nowIso,
        });
        return { success: true, tabId, status: "unlocked_for_edit" };
      });
    }

    // ─── POST & LOCK TAB ───
    const [configSnap, linksSnap, recsSnap] = await Promise.all([
      db.collection("system_config").doc("opening_balances_config").get(),
      db.collection("system_config").doc("accounting_links").get(),
      db.collection("opening_balance_records").where("tabId", "==", tabId).get(),
    ]);

    const configData = configSnap.exists ? configSnap.data() || {} : {};
    const cutoverDate = /^\d{4}-\d{2}-\d{2}$/.test(String(configData.cutoverDate || ""))
      ? String(configData.cutoverDate)
      : getCairoTodayIso();
    const links = linksSnap.exists ? linksSnap.data() || {} : {};
    const records = recsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => r.recordKind !== "tab_attachment" && r.recordKind !== "session_entry");
    const jeId = JE_ID_BY_TAB[tabId];
    const jeRef = db.collection("journal_entries").doc(jeId);

    const safeGl = String(links?.cashSafeGlCode || "1020101");
    const bankGl = String(links?.bankAccountGlCode || "1020103");
    const fundGl = String(links?.investmentFundGlCode || "1020104");
    const overdraftGl = String(links?.overdraftGlCode || "2020401");
    const shortLoanGl = String(links?.shortTermLoanGlCode || "2020402");
    const longLoanGl = String(links?.longTermLoanGlCode || "20301");
    const notesRecGl = String(links?.notesReceivableGlCode || "1020302");
    const notesPayGl = String(links?.notesPayableGlCode || "2020103");

    return db.runTransaction(async (tx) => {
      const sessionSnap = await tx.get(sessionRef);
      const prevSession = sessionSnap.exists ? sessionSnap.data() || {} : {};
      const nextVersion = (Number(prevSession.postedVersion) || 0) + 1;
      const lines = [];
      let totalItems = 0;
      let completedItems = 0;
      let rawDebitEgp = 0;
      let rawCreditEgp = 0;

      if (tabId === "safes") {
        const safesSnap = await tx.get(db.collection("cash_safes"));
        const recsByEntity = {};
        records.forEach((r) => {
          if (r?.entityId && !r.isDeleted) recsByEntity[r.entityId] = r;
        });

        const activeSafes = safesSnap.docs
          .map((d) => ({ id: d.id, ref: d.ref, data: d.data() || {} }))
          .filter((s) => !s.data.isDeleted);
        totalItems = activeSafes.length;

        for (const s of activeSafes) {
          const rec = recsByEntity[s.id];
          if (!rec) continue;
          completedItems += 1;

          const isVirt =
            s.data.safeType === "e_wallet" ||
            s.data.safeType === "instapay" ||
            s.data.isVirtual === true;
          const newDenoms = isVirt ? {} : sanitizeDenominationsMap(rec.denominations);
          const newOpening = isVirt
            ? round2(Math.max(0, Number(rec.amount ?? rec.openingBalance ?? 0) || 0))
            : computeSafeDenominationTotal(newDenoms);

          const prevOpening = round2(
            Number(s.data.openingBalance ?? s.data.balances?.EGP?.openingBalance ?? 0) || 0
          );
          const prevOpeningDenoms = isVirt
            ? {}
            : sanitizeDenominationsMap(
                s.data.openingDenominations || s.data.balances?.EGP?.openingDenominations || {}
              );
          const currBalance = round2(
            Number(s.data.balances?.EGP?.currentBalance ?? s.data.currentBalance ?? s.data.balance ?? 0) || 0
          );
          const currDenoms = isVirt
            ? {}
            : sanitizeDenominationsMap(
                s.data.balances?.EGP?.denominations || s.data.denominations || {}
              );

          // Self-heal if currentBalance was previously wiped to 0 while prevOpening was already posted
          const wasWipedToZero = currBalance === 0 && prevOpening > 0;
          const baseCurrBalance = wasWipedToZero ? prevOpening : currBalance;
          const baseCurrDenoms = wasWipedToZero ? prevOpeningDenoms : currDenoms;

          const updatedDenoms = {};
          if (!isVirt) {
            for (const d of EGP_SAFE_DENOMS) {
              const k = String(d);
              const deltaCount = (newDenoms[k] || 0) - (prevOpeningDenoms[k] || 0);
              const nextCount = (baseCurrDenoms[k] || 0) + deltaCount;
              if (nextCount < 0) {
                throw new HttpsError(
                  "failed-precondition",
                  `Cannot reduce ${d} EGP notes in safe "${s.data.nameAr || s.id}" below already-spent notes (current: ${baseCurrDenoms[k] || 0}, delta: ${deltaCount}).`
                );
              }
              updatedDenoms[k] = nextCount;
            }
          }

          const balDelta = round2(newOpening - prevOpening);
          const nextBalance = round2(baseCurrBalance + balDelta);
          if (nextBalance < -0.01) {
            throw new HttpsError(
              "failed-precondition",
              `Cannot reduce opening balance for safe "${s.data.nameAr || s.id}" below already-spent funds.`
            );
          }

          tx.update(s.ref, {
            openingBalance: newOpening,
            openingBalanceDate: cutoverDate,
            openingDenominations: newDenoms,
            denominations: updatedDenoms,
            currentBalance: nextBalance,
            balance: nextBalance,
            "balances.EGP.openingBalance": newOpening,
            "balances.EGP.openingDenominations": newDenoms,
            "balances.EGP.denominations": updatedDenoms,
            "balances.EGP.currentBalance": nextBalance,
            updatedAt: nowIso,
          });

          if (newOpening >= 0.01) {
            rawDebitEgp = round2(rawDebitEgp + newOpening);
            lines.push({
              accountCode: s.data.glAccountCode || safeGl,
              accountNameAr: s.data.nameAr || s.data.nameEn || s.id,
              nature: "debit",
              debit: newOpening,
              credit: 0,
              subledgerType: "safe",
              subledgerId: s.id,
              subledgerName: s.data.nameAr || s.data.nameEn || s.id,
              notes: rec.notes || `رصيد افتتاحي خزينة (${s.data.nameAr || s.id})`,
            });
          }
        }
      } else if (tabId === "banks") {
        const banksSnap = await tx.get(db.collection("corporate_banks"));
        const recsByEntity = {};
        records.forEach((r) => {
          if (r?.entityId && !r.isDeleted) recsByEntity[r.entityId] = r;
        });

        const activeBanks = banksSnap.docs
          .map((d) => ({ id: d.id, ref: d.ref, data: d.data() || {} }))
          .filter((b) => !b.data.isDeleted);
        totalItems = activeBanks.length;

        for (const b of activeBanks) {
          const rec = recsByEntity[b.id];
          if (!rec) continue;
          completedItems += 1;

          const br = computeBankOpeningBreakdown(b.data, rec);
          const prevNativeOpening = round2(Number(b.data.openingBalance || 0) || 0);
          const currNativeBalance = round2(
            Number(b.data.currentBalance ?? b.data.balance ?? prevNativeOpening) || 0
          );
          const nativeDelta = round2(br.rawAmount - prevNativeOpening);
          const nextNativeBalance = round2(currNativeBalance + nativeDelta);

          tx.update(b.ref, {
            openingBalance: br.rawAmount,
            openingBalanceDate: cutoverDate,
            openingExchangeRate: br.fxRate,
            exchangeRate: br.fxRate,
            openingUnits: br.openingUnits,
            openingNav: br.openingNav,
            openingLoanShortTermEgp: br.shortTermLoanEgp,
            openingLoanLongTermEgp: br.longTermLoanEgp,
            currentBalance: nextNativeBalance,
            balance: nextNativeBalance,
            updatedAt: nowIso,
          });

          const bLabel = b.data.bankNameAr || b.data.accountLabel || b.data.bankNameEn || b.id;
          if (br.nature === "loan") {
            if (br.shortTermLoanEgp >= 0.01) {
              rawCreditEgp = round2(rawCreditEgp + br.shortTermLoanEgp);
              lines.push({
                accountCode: shortLoanGl,
                accountNameAr: `${bLabel} (≤12ش)`,
                nature: "credit",
                debit: 0,
                credit: br.shortTermLoanEgp,
                subledgerType: "bank",
                subledgerId: b.id,
                subledgerName: bLabel,
                notes: rec.notes || `رصيد افتتاحي قرض قصير الأجل (${bLabel})`,
              });
            }
            if (br.longTermLoanEgp >= 0.01) {
              rawCreditEgp = round2(rawCreditEgp + br.longTermLoanEgp);
              lines.push({
                accountCode: longLoanGl,
                accountNameAr: `${bLabel} (>12ش)`,
                nature: "credit",
                debit: 0,
                credit: br.longTermLoanEgp,
                subledgerType: "bank",
                subledgerId: b.id,
                subledgerName: bLabel,
                notes: rec.notes || `رصيد افتتاحي قرض طويل الأجل (${bLabel})`,
              });
            }
          } else if (br.nature === "overdraft") {
            if (br.creditEgp >= 0.01) {
              rawCreditEgp = round2(rawCreditEgp + br.creditEgp);
              lines.push({
                accountCode: overdraftGl,
                accountNameAr: bLabel,
                nature: "credit",
                debit: 0,
                credit: br.creditEgp,
                subledgerType: "bank",
                subledgerId: b.id,
                subledgerName: bLabel,
                notes: rec.notes || `رصيد افتتاحي جاري مدين (${bLabel})`,
              });
            }
          } else if (br.nature === "investment_fund") {
            if (br.debitEgp >= 0.01) {
              rawDebitEgp = round2(rawDebitEgp + br.debitEgp);
              lines.push({
                accountCode: fundGl,
                accountNameAr: bLabel,
                nature: "debit",
                debit: br.debitEgp,
                credit: 0,
                subledgerType: "bank",
                subledgerId: b.id,
                subledgerName: bLabel,
                notes: rec.notes || `رصيد افتتاحي صندوق استثمار (${bLabel})`,
              });
            }
          } else if (br.debitEgp >= 0.01) {
            rawDebitEgp = round2(rawDebitEgp + br.debitEgp);
            lines.push({
              accountCode: bankGl,
              accountNameAr: bLabel,
              nature: "debit",
              debit: br.debitEgp,
              credit: 0,
              subledgerType: "bank",
              subledgerId: b.id,
              subledgerName: bLabel,
              notes: rec.notes || `رصيد افتتاحي بنكي (${bLabel})`,
            });
          } else if (br.creditEgp >= 0.01) {
            rawCreditEgp = round2(rawCreditEgp + br.creditEgp);
            lines.push({
              accountCode: bankGl,
              accountNameAr: bLabel,
              nature: "credit",
              debit: 0,
              credit: br.creditEgp,
              subledgerType: "bank",
              subledgerId: b.id,
              subledgerName: bLabel,
              notes: rec.notes || `رصيد افتتاحي بنكي دائن (${bLabel})`,
            });
          }
        }
      } else if (tabId === "cheques") {
        const existingTxSnap = await tx.get(
          db.collection("bank_transactions").where("isOpeningBalance", "==", true)
        );
        const existingByEntity = {};
        existingTxSnap.docs.forEach((d) => {
          const td = d.data() || {};
          if (td.originModule === "opening_balances") {
            const key = String(td.openingRecordEntityId || d.id.replace(/^OB-CHQ-/, ""));
            existingByEntity[key] = { id: d.id, ref: d.ref, data: td };
          }
        });

        const activeRecs = records.filter((r) => !r.isDeleted && round2(Number(r.amount) || 0) > 0);
        const activeKeys = new Set();
        totalItems = activeRecs.length;

        for (const r of activeRecs) {
          const key = String(r.entityId || r.id.replace(/^OBREC-cheques-/, ""));
          activeKeys.add(key);
          const amt = round2(Math.max(0, Number(r.amount) || 0));
          const isOut = r.direction === "out";
          const existing = existingByEntity[key];
          const txId = existing?.id || `OB-CHQ-${key}`;
          const txRef = db.collection("bank_transactions").doc(txId);

          if (existing?.data?.status === "done") {
            const prevAmt = round2(isOut ? existing.data.credit : existing.data.debit);
            if (
              Math.abs(prevAmt - amt) >= 0.01 ||
              String(existing.data.chequeSerial || "") !== String(r.chequeSerial || "") ||
              String(existing.data.bankAccountId || "") !== String(r.bankAccountId || "")
            ) {
              throw new HttpsError(
                "failed-precondition",
                `Opening cheque #${existing.data.chequeSerial || txId} is already cleared (Done) and cannot be altered.`
              );
            }
          } else {
            tx.set(
              txRef,
              {
                id: txId,
                openingRecordEntityId: key,
                bankAccountId: String(r.bankAccountId || "").trim(),
                bankAccountNameAr: String(r.bankAccountNameAr || "").trim(),
                currency: "EGP",
                tranxType: isOut ? "cheque_out" : "cheque_in",
                postingDate: cutoverDate,
                documentDate: String(r.documentDate || cutoverDate).slice(0, 10),
                chequeDueDate: String(r.chequeDueDate || cutoverDate).slice(0, 10),
                expectedValueDate: String(r.chequeDueDate || cutoverDate).slice(0, 10),
                status: "not_yet",
                debit: isOut ? 0 : amt,
                credit: isOut ? amt : 0,
                feeAmount: 0,
                chequeSerial: String(r.chequeSerial || "").trim(),
                refNumber: String(r.chequeSerial || "").trim(),
                partnerType: isOut ? "supplier" : "client",
                partnerId: String(r.partnerId || "").trim(),
                partnerName: String(r.partnerName || "").trim(),
                description: r.notes || (isOut ? `شيك مورد افتتاحي #${r.chequeSerial || ""}` : `شيك عميل افتتاحي #${r.chequeSerial || ""}`),
                useNotesTransit: true,
                jeTransitId: jeId,
                originModule: "opening_balances",
                isOpeningBalance: true,
                isTaxOfficial: true,
                isDeleted: false,
                createdBy: existing?.data?.createdBy || actor.effectiveUserName,
                createdAt: existing?.data?.createdAt || nowIso,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }

          completedItems += 1;
          if (isOut) rawCreditEgp = round2(rawCreditEgp + amt);
          else rawDebitEgp = round2(rawDebitEgp + amt);

          lines.push({
            accountCode: isOut ? notesPayGl : notesRecGl,
            accountNameAr: isOut ? "أوراق الدفع (شيكات موردين)" : "أوراق القبض (شيكات عملاء)",
            nature: isOut ? "credit" : "debit",
            debit: isOut ? 0 : amt,
            credit: isOut ? amt : 0,
            subledgerType: isOut ? "supplier" : "client",
            subledgerId: String(r.partnerId || ""),
            subledgerName: String(r.partnerName || ""),
            notes: r.notes || `شيك افتتاحي #${r.chequeSerial || ""} — استحقاق ${r.chequeDueDate || ""}`,
          });
        }

        // Cancel removed opening cheques (blocking removal of already-cleared cheques)
        for (const [key, ex] of Object.entries(existingByEntity)) {
          if (activeKeys.has(key) || ex.data.isDeleted) continue;
          if (ex.data.status === "done") {
            throw new HttpsError(
              "failed-precondition",
              `Opening cheque #${ex.data.chequeSerial || ex.id} is already cleared (Done) and cannot be deleted.`
            );
          }
          tx.set(ex.ref, { status: "cancelled", isDeleted: true, updatedAt: nowIso }, { merge: true });
        }
      }

      const balanced = balanceWithSuspense(lines, tabId);
      if (balanced.lines.length > 0) {
        tx.set(
          jeRef,
          {
            id: jeId,
            entryNumber: jeId,
            sourceDocType: `opening_balances_${tabId}`,
            sourceDocId: `OB-${tabId.toUpperCase()}`,
            docLabelAr: `قيد الأرصدة الافتتاحية (${tabId})`,
            docLabelEn: `Opening Balances JE (${tabId})`,
            entryDate: cutoverDate,
            descriptionAr: `قيد ترحيل الأرصدة الافتتاحية لتبويب (${tabId}) — إصدار v${nextVersion}`,
            descriptionEn: `Opening Balances posted for ${tabId} (v${nextVersion})`,
            referenceNumber: `OB-${tabId.toUpperCase()}`,
            status: "posted",
            isTaxOfficial: true,
            lines: balanced.lines,
            totalDebit: balanced.totalDebit,
            totalCredit: balanced.totalCredit,
            postedVersion: nextVersion,
            updatedBy: actor.effectiveUserName,
            updatedAt: nowIso,
            createdAt: prevSession.approvedAt || nowIso,
          },
          { merge: false }
        );
      }

      const prevHistory = Array.isArray(prevSession.revisionHistory) ? prevSession.revisionHistory : [];
      tx.set(
        sessionRef,
        {
          tabId,
          status: "posted_locked",
          totalItems,
          completedItems,
          totalDebitEgp: rawDebitEgp,
          totalCreditEgp: rawCreditEgp,
          netSuspenseDeltaEgp: round2(rawDebitEgp - rawCreditEgp),
          approvedBy: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          approvedAt: nowIso,
          postedJeId: jeId,
          postedVersion: nextVersion,
          lastActiveUserId: actor.effectiveUserId,
          lastActiveUserName: actor.effectiveUserName,
          lastSavedAt: nowIso,
          isPaused: false,
          revisionHistory: [
            ...prevHistory.slice(-29),
            {
              action: "posted_locked",
              version: nextVersion,
              actorId: actor.effectiveUserId,
              actorName: actor.effectiveUserName,
              totalDebitEgp: rawDebitEgp,
              totalCreditEgp: rawCreditEgp,
              jeId,
              at: nowIso,
            },
          ],
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        actor,
        action: "opening_balances_post",
        module: "opening_balances",
        tab: `ob_${tabId}`,
        collectionName: "journal_entries",
        docId: jeId,
        summary: `Posted Opening Balances tab (${tabId}) v${nextVersion} — DR ${rawDebitEgp} / CR ${rawCreditEgp} EGP`,
        before: { postedVersion: prevSession.postedVersion || 0 },
        after: { postedVersion: nextVersion, totalDebitEgp: rawDebitEgp, totalCreditEgp: rawCreditEgp, jeId },
        nowIso,
      });

      return {
        success: true,
        tabId,
        status: "posted_locked",
        jeId,
        postedVersion: nextVersion,
        totalDebitEgp: rawDebitEgp,
        totalCreditEgp: rawCreditEgp,
        suspenseDelta: round2(rawDebitEgp - rawCreditEgp),
      };
    });
  }
);

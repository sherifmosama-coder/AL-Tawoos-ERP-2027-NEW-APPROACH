/**
 * Server-Side System Backup & Restore (Time Machine) Engine (Phase 2C)
 * Strictly General-Admin-only (`caller.isGeneralAdmin`).
 * Protects:
 *  - system_restore_points
 *  - system_restore_blobs
 *  - system_restore_config
 *  - system_restore_logs
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, Timestamp, FieldValue } from "firebase-admin/firestore";
import { gzipSync, gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

export const RESTORE_INTERNAL_SET = new Set([
  "system_restore_points",
  "system_restore_blobs",
  "system_restore_config",
  "system_restore_logs",
]);

const DEFAULT_RESTORE_CONFIG = {
  enabled: true,
  intervalMinutes: 15,
  intraDayRetentionHours: 12,
  dailyRetentionDays: 14,
  maxDailyReadBudget: 35000,
  keepSafetyPointsCount: 8,
};

const MAX_CHUNK_CHARS = 650000;
const WRITE_BATCH_SIZE = 400;

function assertGeneralAdminCaller(request) {
  const caller = assertErpCaller(request);
  if (!caller.isGeneralAdmin) {
    throw new HttpsError(
      "permission-denied",
      "Only General Admin is authorized to execute System Restore operations."
    );
  }
  return caller;
}

async function writeRestoreAuditLog(
  db,
  { action, collectionName, docId, actor, summary = "", before = null, after = null }
) {
  const auditRef = db.collection("audit_logs").doc();
  await auditRef.set({
    id: auditRef.id,
    action: String(action || "mutation"),
    module: "system",
    collection: String(collectionName || ""),
    docId: String(docId || ""),
    summary: String(summary || ""),
    actorUid: actor?.authUid || "",
    actorErpUserId: actor?.realErpUserId || "",
    actorEmail: actor?.authEmail || "",
    effectiveUserId: actor?.effectiveUserId || "",
    effectiveUserName: actor?.effectiveUserName || "",
    actedAsPersona: actor?.actedAsPersona || null,
    before: before || null,
    after: after || null,
    timestamp: new Date().toISOString(),
    createdAt: FieldValue.serverTimestamp(),
  });
}

export function validateRestoreCollectionName(collName, { allowInternal = false } = {}) {
  const clean = String(collName || "").trim();
  if (!clean || clean.includes("/") || clean.length > 128) {
    return { valid: false, error: `Invalid collection name: "${clean}"` };
  }
  if (!allowInternal && RESTORE_INTERNAL_SET.has(clean)) {
    return { valid: false, error: `Cannot mutate internal restore collection "${clean}".` };
  }
  return { valid: true, collectionName: clean };
}

function serializeDocValueCanonical(value) {
  if (value === null || value === undefined) return value;
  if (
    typeof value === "object" &&
    typeof value.toDate === "function" &&
    typeof value.seconds === "number"
  ) {
    return {
      _nanoseconds: Number(value.nanoseconds || 0),
      _seconds: value.seconds,
      _type: "firestore_timestamp",
    };
  }
  if (value instanceof Date) {
    return { _iso: value.toISOString(), _type: "date_iso" };
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeDocValueCanonical(item));
  }
  if (typeof value === "object") {
    const sorted = {};
    Object.keys(value)
      .sort()
      .forEach((k) => {
        if (value[k] !== undefined) {
          sorted[k] = serializeDocValueCanonical(value[k]);
        }
      });
    return sorted;
  }
  return value;
}

/**
 * Pure helper: hydrates serialized backup values back into Firestore Admin SDK types.
 */
export function hydrateRestoreValueServer(value, TimestampClass = Timestamp) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => hydrateRestoreValueServer(item, TimestampClass));
  }
  if (typeof value === "object") {
    if (value._type === "firestore_timestamp" && typeof value._seconds === "number") {
      return new TimestampClass(value._seconds, Number(value._nanoseconds || 0));
    }
    if (value._type === "date_iso" && typeof value._iso === "string") {
      return new Date(value._iso);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = hydrateRestoreValueServer(v, TimestampClass);
      }
    }
    return out;
  }
  return value;
}

function getCairoDateKey(ms = Date.now()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

async function commitChunkedOps(db, opFns = []) {
  for (let i = 0; i < opFns.length; i += WRITE_BATCH_SIZE) {
    const batch = db.batch();
    opFns.slice(i, i + WRITE_BATCH_SIZE).forEach((fn) => fn(batch));
    await batch.commit();
  }
  return opFns.length;
}

async function loadSnapshotCollectionDocsServer(db, collMeta) {
  if (!collMeta?.sha256) return [];
  const rootSnap = await db.collection("system_restore_blobs").doc(collMeta.sha256).get();
  if (!rootSnap.exists) {
    throw new HttpsError("not-found", `Missing restore blob payload for hash ${collMeta.sha256}`);
  }
  const rootData = rootSnap.data() || {};
  const chunkCount = Math.max(1, Number(rootData.chunkCount || collMeta.chunkCount || 1));
  const encoding = rootData.encoding || collMeta.encoding || "gzip+base64";
  const chunks = [rootData.payload || ""];

  if (chunkCount > 1) {
    const extraSnaps = await Promise.all(
      Array.from({ length: chunkCount - 1 }, (_, i) =>
        db.collection("system_restore_blobs").doc(`${collMeta.sha256}__p${i + 1}`).get()
      )
    );
    extraSnaps.forEach((s, i) => {
      if (!s.exists) {
        throw new HttpsError("data-loss", `Missing chunk #${i + 1} for blob ${collMeta.sha256}`);
      }
      chunks.push(s.data()?.payload || "");
    });
  }

  const encoded = chunks.join("");
  const jsonStr =
    encoding === "gzip+base64"
      ? gunzipSync(Buffer.from(encoded, "base64")).toString("utf8")
      : Buffer.from(encoded, "base64").toString("utf8");
  const parsed = JSON.parse(jsonStr);
  return Array.isArray(parsed) ? parsed : [];
}

async function deleteOrphanedBlobsServer(db, survivingPoints = [], deletedPoints = []) {
  const referencedHashes = new Set();
  survivingPoints.forEach((p) => {
    Object.values(p.collections || {}).forEach((meta) => {
      if (meta?.sha256) referencedHashes.add(meta.sha256);
    });
  });

  const orphanMetaByHash = new Map();
  deletedPoints.forEach((p) => {
    Object.values(p.collections || {}).forEach((meta) => {
      if (meta?.sha256 && !referencedHashes.has(meta.sha256)) {
        orphanMetaByHash.set(meta.sha256, Math.max(1, Number(meta.chunkCount || 1)));
      }
    });
  });

  const deleteOps = [];
  orphanMetaByHash.forEach((chunkCount, hash) => {
    deleteOps.push((batch) => batch.delete(db.collection("system_restore_blobs").doc(hash)));
    for (let i = 1; i < chunkCount; i += 1) {
      deleteOps.push((batch) =>
        batch.delete(db.collection("system_restore_blobs").doc(`${hash}__p${i}`))
      );
    }
  });

  if (deleteOps.length > 0) {
    await commitChunkedOps(db, deleteOps);
  }
  return orphanMetaByHash.size;
}

async function pruneExpiredPointsServer(db, config = null) {
  const cfgSnap = await db.collection("system_restore_config").doc("scheduler").get();
  const cfg = config || (cfgSnap.exists ? { ...DEFAULT_RESTORE_CONFIG, ...cfgSnap.data() } : { ...DEFAULT_RESTORE_CONFIG });
  const allPtsSnap = await db.collection("system_restore_points").get();
  if (allPtsSnap.empty) return { deletedPoints: 0, deletedBlobs: 0 };

  const nowMs = Date.now();
  const allPts = allPtsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));

  const intraMs = Math.max(1, Number(cfg.intraDayRetentionHours || 12)) * 3600 * 1000;
  const dailyMs = Math.max(1, Number(cfg.dailyRetentionDays || 14)) * 86400 * 1000;
  const maxSafety = Math.max(2, Number(cfg.keepSafetyPointsCount || 8));

  const keepIds = new Set();
  let safetyCount = 0;
  const dailyAnchor = new Map();

  allPts.forEach((p) => {
    if (p.pinned || p.kind === "manual") keepIds.add(p.id);
    if (p.kind === "pre_restore" || p.kind === "pre_purge") {
      if (safetyCount < maxSafety || nowMs - Number(p.createdAtMs || 0) <= dailyMs) {
        keepIds.add(p.id);
        safetyCount += 1;
      }
    }
    if (p.kind === "auto" && nowMs - Number(p.createdAtMs || 0) <= intraMs) {
      keepIds.add(p.id);
    }
    if (p.kind === "daily" && nowMs - Number(p.createdAtMs || 0) <= dailyMs) {
      const dk = p.localDateKey || getCairoDateKey(p.createdAtMs);
      if (!dailyAnchor.has(dk)) dailyAnchor.set(dk, p.id);
    }
  });
  allPts.forEach((p) => {
    if (p.kind === "auto" && nowMs - Number(p.createdAtMs || 0) <= dailyMs) {
      const dk = p.localDateKey || getCairoDateKey(p.createdAtMs);
      if (!dailyAnchor.has(dk)) dailyAnchor.set(dk, p.id);
    }
  });
  dailyAnchor.forEach((pid) => keepIds.add(pid));

  const expiredPts = allPts.filter((p) => !keepIds.has(p.id));
  if (expiredPts.length === 0) return { deletedPoints: 0, deletedBlobs: 0 };

  const survivingPts = allPts.filter((p) => keepIds.has(p.id));
  await commitChunkedOps(
    db,
    expiredPts.map((p) => (b) => b.delete(db.collection("system_restore_points").doc(p.id)))
  );
  const deletedBlobs = await deleteOrphanedBlobsServer(db, survivingPts, expiredPts);
  return { deletedPoints: expiredPts.length, deletedBlobs };
}

async function createSnapshotPointServer(db, opts = {}) {
  const {
    kind = "manual",
    source = "manual_admin",
    labelAr = "",
    labelEn = "",
    notes = "",
    pinned = false,
    actorId = "system",
    actorName = "General Admin",
  } = opts;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const localDateKey = getCairoDateKey(nowMs);
  const pointId = `RP-${localDateKey.replace(/-/g, "")}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;

  const allCollections = await db.listCollections();
  const targetColls = allCollections
    .map((c) => c.id)
    .filter((id) => !RESTORE_INTERNAL_SET.has(id))
    .sort((a, b) => a.localeCompare(b));

  const prevSnap = await db
    .collection("system_restore_points")
    .orderBy("createdAtMs", "desc")
    .limit(1)
    .get();
  const prevColls = prevSnap.empty ? {} : prevSnap.docs[0].data()?.collections || {};

  const collectionsMeta = {};
  let totalDocuments = 0;
  let totalRawBytes = 0;
  let totalCompressedBytes = 0;
  let blobsUploadedCount = 0;
  let collectionsReusedCount = 0;
  let totalReads = 2;

  for (const collName of targetColls) {
    const snap = await db.collection(collName).get();
    totalReads += Math.max(1, snap.size);

    const normalizedDocs = snap.docs
      .map((d) => ({
        _docId: d.id,
        ...serializeDocValueCanonical(d.data()),
      }))
      .sort((a, b) => String(a._docId).localeCompare(String(b._docId)));

    const json = JSON.stringify(normalizedDocs);
    const sha256 = createHash("sha256").update(json, "utf8").digest("hex");
    const docCount = normalizedDocs.length;
    totalDocuments += docCount;

    const prevMeta = prevColls[collName];
    if (prevMeta && prevMeta.sha256 === sha256 && Number(prevMeta.chunkCount || 1) >= 1) {
      collectionsMeta[collName] = {
        sha256,
        docCount,
        rawBytes: Number(prevMeta.rawBytes || Buffer.byteLength(json, "utf8")),
        compressedBytes: Number(prevMeta.compressedBytes || 0),
        chunkCount: Number(prevMeta.chunkCount || 1),
        encoding: prevMeta.encoding || "gzip+base64",
        reused: true,
      };
      totalRawBytes += collectionsMeta[collName].rawBytes;
      totalCompressedBytes += collectionsMeta[collName].compressedBytes;
      collectionsReusedCount += 1;
      continue;
    }

    const blobRef = db.collection("system_restore_blobs").doc(sha256);
    const existingBlob = await blobRef.get();
    totalReads += 1;

    if (existingBlob.exists) {
      const eb = existingBlob.data() || {};
      collectionsMeta[collName] = {
        sha256,
        docCount,
        rawBytes: Number(eb.rawBytes || Buffer.byteLength(json, "utf8")),
        compressedBytes: Number(eb.compressedBytes || 0),
        chunkCount: Number(eb.chunkCount || 1),
        encoding: eb.encoding || "gzip+base64",
        reused: true,
      };
      totalRawBytes += collectionsMeta[collName].rawBytes;
      totalCompressedBytes += collectionsMeta[collName].compressedBytes;
      collectionsReusedCount += 1;
      continue;
    }

    const rawBytes = Buffer.byteLength(json, "utf8");
    const gz = gzipSync(Buffer.from(json, "utf8"));
    const encoded = gz.toString("base64");
    const compressedBytes = gz.byteLength;
    const chunks = [];
    for (let i = 0; i < encoded.length; i += MAX_CHUNK_CHARS) {
      chunks.push(encoded.slice(i, i + MAX_CHUNK_CHARS));
    }
    if (chunks.length === 0) chunks.push("");

    const ops = chunks.map((payloadChunk, idx) => (b) => {
      const docId = idx === 0 ? sha256 : `${sha256}__p${idx}`;
      const ref = db.collection("system_restore_blobs").doc(docId);
      b.set(
        ref,
        idx === 0
          ? {
              sha256,
              collectionName: collName,
              encoding: "gzip+base64",
              chunkCount: chunks.length,
              chunkIndex: 0,
              payload: payloadChunk,
              rawBytes,
              compressedBytes,
              docCount,
              createdAt: nowIso,
              createdAtMs: nowMs,
            }
          : {
              sha256,
              parentHash: sha256,
              collectionName: collName,
              chunkIndex: idx,
              payload: payloadChunk,
              createdAt: nowIso,
              createdAtMs: nowMs,
            }
      );
    });
    await commitChunkedOps(db, ops);
    blobsUploadedCount += 1;

    collectionsMeta[collName] = {
      sha256,
      docCount,
      rawBytes,
      compressedBytes,
      chunkCount: chunks.length,
      encoding: "gzip+base64",
      reused: false,
    };
    totalRawBytes += rawBytes;
    totalCompressedBytes += compressedBytes;
  }

  const defaultLabels = {
    auto: {
      ar: `نقطة استعادة تلقائية (${localDateKey})`,
      en: `Auto Checkpoint (${localDateKey})`,
    },
    daily: {
      ar: `لقطة يومية شاملة (${localDateKey})`,
      en: `Daily Snapshot (${localDateKey})`,
    },
    manual: {
      ar: `نقطة يدوية محفوظة (${localDateKey})`,
      en: `Manual Checkpoint (${localDateKey})`,
    },
    pre_restore: {
      ar: "نقطة أمان تلقائية قبل الاستعادة",
      en: "Auto Pre-Restore Safety Point",
    },
    pre_purge: {
      ar: "نقطة أمان تلقائية قبل التصفير",
      en: "Auto Pre-Purge Safety Point",
    },
  };

  const manifest = {
    id: pointId,
    kind,
    source,
    pinned: Boolean(pinned),
    labelAr: String(labelAr || "").trim() || defaultLabels[kind]?.ar || defaultLabels.manual.ar,
    labelEn: String(labelEn || "").trim() || defaultLabels[kind]?.en || defaultLabels.manual.en,
    notes: String(notes || "").trim(),
    localDateKey,
    createdAt: nowIso,
    createdAtMs: nowMs,
    createdBy: actorId,
    createdByName: actorName,
    collectionCount: Object.keys(collectionsMeta).length,
    totalDocuments,
    totalRawBytes,
    totalCompressedBytes,
    blobsUploadedCount,
    collectionsReusedCount,
    firestoreReadsUsed: totalReads,
    collections: collectionsMeta,
  };

  await db.collection("system_restore_points").doc(pointId).set(manifest);

  const cfgRef = db.collection("system_restore_config").doc("scheduler");
  const cfgSnap = await cfgRef.get();
  const cfg = cfgSnap.exists ? { ...DEFAULT_RESTORE_CONFIG, ...cfgSnap.data() } : { ...DEFAULT_RESTORE_CONFIG };
  const sameDay = cfg.dailyReadCounterDate === localDateKey;
  const cfgPatch = {
    dailyReadCounterDate: localDateKey,
    dailyReadsUsed: (sameDay ? Number(cfg.dailyReadsUsed || 0) : 0) + totalReads,
    lastSnapshotAt: nowIso,
    lastSnapshotId: pointId,
  };
  if (kind === "auto" || kind === "daily") {
    cfgPatch.lastAutoSnapshotAt = nowIso;
    cfgPatch.lastAutoSnapshotAtMs = nowMs;
    cfgPatch.lastAutoSnapshotId = pointId;
  }
  if (kind === "daily" || !cfg.lastDailySnapshotDate) {
    cfgPatch.lastDailySnapshotDate = localDateKey;
  }
  await cfgRef.set(cfgPatch, { merge: true });

  if (kind === "auto" || kind === "daily") {
    await pruneExpiredPointsServer(db, { ...cfg, ...cfgPatch });
  }

  return manifest;
}

async function recalculateItemsStockServer(db) {
  const [itemsSnap, ledgerSnap] = await Promise.all([
    db.collection("items").get(),
    db.collection("stock_ledger").get(),
  ]);
  if (itemsSnap.empty) return;

  const stockByVariant = {};
  const stockByItem = {};
  ledgerSnap.docs.forEach((lDoc) => {
    const l = lDoc.data() || {};
    if (l.status === "cancelled" || l.isCancelled) return;
    const qty = Number(l.qty) || 0;
    const itemCode = String(l.itemId || "").trim();
    const varCode = String(l.variantCode || "").trim();
    if (varCode) stockByVariant[varCode] = (stockByVariant[varCode] || 0) + qty;
    if (itemCode) stockByItem[itemCode] = (stockByItem[itemCode] || 0) + qty;
  });

  const ops = itemsSnap.docs.map((itemDoc) => (batch) => {
    const data = itemDoc.data() || {};
    const itemCode = data.code || itemDoc.id;
    const variations = Array.isArray(data.variations) ? data.variations : [];
    let computedItemTotal = 0;
    const updatedVariations = variations.map((v) => {
      const vSuffix = v.suffix || "A";
      const vCode = v.variantCode || `${itemCode}-${vSuffix}`;
      const vStock = Math.max(0, Number((stockByVariant[vCode] || 0).toFixed(4)));
      computedItemTotal += vStock;
      return { ...v, stock: vStock };
    });
    const finalItemStock =
      variations.length > 0
        ? computedItemTotal
        : Math.max(0, Number((stockByItem[itemCode] || 0).toFixed(4)));
    batch.set(
      itemDoc.ref,
      { stock: finalItemStock, variations: updatedVariations, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
  });

  await commitChunkedOps(db, ops);
}

async function recalculateSafesAndBanksServer(db) {
  const zeroDenominations = { 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0, "0.5": 0 };
  const [safesSnap, banksSnap, txSnap, bankTxSnap] = await Promise.all([
    db.collection("cash_safes").get(),
    db.collection("corporate_banks").get(),
    db.collection("cash_transactions").get(),
    db.collection("bank_transactions").get(),
  ]);

  const safeBalances = {};
  const safeDenoms = {};
  const bankBalances = {};

  banksSnap.docs.forEach((bankDoc) => {
    const bData = bankDoc.data() || {};
    bankBalances[bankDoc.id] = Number(bData.openingBalance) || 0;
  });

  const ensureSafeDenoms = (sId) => {
    if (!safeDenoms[sId]) safeDenoms[sId] = { ...zeroDenominations };
    return safeDenoms[sId];
  };

  const addDenomMap = (sId, denomObj, multiplier = 1) => {
    if (!sId || !denomObj || typeof denomObj !== "object") return;
    const map = ensureSafeDenoms(sId);
    Object.entries(denomObj).forEach(([k, v]) => {
      const count = Number(v) || 0;
      if (count !== 0) {
        map[k] = Math.max(0, (Number(map[k]) || 0) + count * multiplier);
      }
    });
  };

  txSnap.docs.forEach((tDoc) => {
    const tx = tDoc.data() || {};
    if (
      ["cancelled", "reversed", "rejected", "draft", "pending_approval", "pending_receiver_approval"].includes(
        tx.status
      )
    ) {
      return;
    }
    const txType = String(tx.type || tx.voucherType || "").toLowerCase();
    const amt = Math.abs(Number(tx.amount || tx.totalAmount || 0));
    const sourceSafe = tx.safeId || tx.sourceSafeId || tx.vaultId;
    const targetSafe = tx.targetSafeId;
    const targetBank = tx.bankId || tx.bankAccountId;

    if (txType === "safe_transfer") {
      if (sourceSafe && amt) {
        safeBalances[sourceSafe] = (safeBalances[sourceSafe] || 0) - amt;
        addDenomMap(sourceSafe, tx.denominationsOut || tx.denominations, -1);
      }
      if (targetSafe && amt) {
        safeBalances[targetSafe] = (safeBalances[targetSafe] || 0) + amt;
        addDenomMap(targetSafe, tx.denominationsIn || tx.denominationsOut || tx.denominations, 1);
      }
      return;
    }

    if (txType === "change_exchange") {
      if (sourceSafe) {
        addDenomMap(sourceSafe, tx.denominationsIn, 1);
        addDenomMap(sourceSafe, tx.denominationsOut, -1);
      }
      return;
    }

    if (!amt && txType !== "balance_adjustment") return;

    const dir = String(tx.direction || "").toLowerCase();
    const isInflow =
      dir === "in" ||
      ["receipt", "inflow", "deposit", "collection", "custody_settle", "advance_settle", "opening_balance"].includes(
        txType
      );
    const signedAmt = isInflow ? amt : -amt;

    if (sourceSafe) {
      safeBalances[sourceSafe] = (safeBalances[sourceSafe] || 0) + signedAmt;
      if (tx.denominationsIn || tx.denominationsOut) {
        addDenomMap(sourceSafe, tx.denominationsIn, 1);
        addDenomMap(sourceSafe, tx.denominationsOut, -1);
      } else if (tx.denominations) {
        addDenomMap(sourceSafe, tx.denominations, isInflow ? 1 : -1);
      }
    }
    if (targetBank && !tx.linkedBankTxId) {
      bankBalances[targetBank] = (bankBalances[targetBank] || 0) + signedAmt;
    }
  });

  bankTxSnap.docs.forEach((bDoc) => {
    const bTx = bDoc.data() || {};
    if (bTx.isDeleted || bTx.status !== "done") return;
    const bId = bTx.bankAccountId || bTx.bankId;
    if (!bId) return;
    bankBalances[bId] = (bankBalances[bId] || 0) + ((Number(bTx.debit) || 0) - (Number(bTx.credit) || 0));
  });

  if (!safesSnap.empty) {
    const ops = safesSnap.docs.map((safeDoc) => (batch) => {
      const sData = safeDoc.data() || {};
      const newBal = Number(((safeBalances[safeDoc.id] || 0) + (safeBalances[sData.code] || 0)).toFixed(2));
      const computedDenoms =
        newBal === 0
          ? { ...zeroDenominations }
          : safeDenoms[safeDoc.id] || safeDenoms[sData.code] || sData.balances?.EGP?.denominations || { ...zeroDenominations };
      const existingBalances = sData.balances && typeof sData.balances === "object" ? sData.balances : {};
      batch.set(
        safeDoc.ref,
        {
          currentBalance: newBal,
          balance: newBal,
          denominations: computedDenoms,
          balances: {
            ...existingBalances,
            EGP: { ...(existingBalances.EGP || {}), currentBalance: newBal, denominations: computedDenoms },
          },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });
    await commitChunkedOps(db, ops);
  }

  if (!banksSnap.empty) {
    const ops = banksSnap.docs.map((bankDoc) => (batch) => {
      const bData = bankDoc.data() || {};
      const newBal = Number(((bankBalances[bankDoc.id] || 0) + (bankBalances[bData.code] || 0)).toFixed(2));
      const payload = {
        currentBalance: newBal,
        balance: newBal,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (bData.balances && typeof bData.balances === "object") {
        payload.balances = {
          ...bData.balances,
          EGP: { ...(bData.balances.EGP || {}), currentBalance: newBal },
        };
      }
      batch.set(bankDoc.ref, payload, { merge: true });
    });
    await commitChunkedOps(db, ops);
  }
}

export const systemRestoreSaveConfig = onCall({ region: "me-central1" }, async (request) => {
  const caller = assertGeneralAdminCaller(request);
  const data = request.data || {};
  const actor = resolveActorIdentity(caller, data.currentUser);
  const partial = data.partial && typeof data.partial === "object" ? data.partial : {};
  const db = getFirestore();

  let saved;
  await db.runTransaction(async (tx) => {
    const ref = db.collection("system_restore_config").doc("scheduler");
    const snap = await tx.get(ref);
    const current = snap.exists ? { ...DEFAULT_RESTORE_CONFIG, ...snap.data() } : { ...DEFAULT_RESTORE_CONFIG };
    saved = {
      ...current,
      ...partial,
      intervalMinutes: Math.max(5, Number(partial.intervalMinutes ?? current.intervalMinutes ?? 15)),
      intraDayRetentionHours: Math.max(1, Number(partial.intraDayRetentionHours ?? current.intraDayRetentionHours ?? 12)),
      dailyRetentionDays: Math.max(1, Number(partial.dailyRetentionDays ?? current.dailyRetentionDays ?? 14)),
      maxDailyReadBudget: Math.max(1000, Number(partial.maxDailyReadBudget ?? current.maxDailyReadBudget ?? 35000)),
      keepSafetyPointsCount: Math.max(2, Number(partial.keepSafetyPointsCount ?? current.keepSafetyPointsCount ?? 8)),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.effectiveUserId,
      updatedByName: actor.effectiveUserName,
    };
    tx.set(ref, saved, { merge: true });
    writeAuditLogInTx(tx, db, {
      action: "system_restore_config_updated",
      module: "system",
      collectionName: "system_restore_config",
      docId: "scheduler",
      actor,
      summary: "Updated automated system restore scheduler config",
      before: snap.exists ? { enabled: current.enabled, intervalMinutes: current.intervalMinutes } : null,
      after: { enabled: saved.enabled, intervalMinutes: saved.intervalMinutes },
    });
  });

  return { config: saved };
});

export const systemRestoreCreatePoint = onCall(
  { region: "me-central1", memory: "512MiB", timeoutSeconds: 300 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const manifest = await createSnapshotPointServer(db, {
      kind: String(data.kind || "manual"),
      source: String(data.source || "manual_admin"),
      labelAr: data.labelAr || "",
      labelEn: data.labelEn || "",
      notes: data.notes || "",
      pinned: Boolean(data.pinned),
      actorId: actor.effectiveUserId,
      actorName: actor.effectiveUserName,
    });

    await writeRestoreAuditLog(db, {
      action: "system_restore_point_created",
      collectionName: "system_restore_points",
      docId: manifest.id,
      actor,
      summary: `Created restore point ${manifest.id} (${manifest.kind}, ${manifest.totalDocuments} docs)`,
    });

    return { manifest };
  }
);

export const systemRestoreTogglePin = onCall({ region: "me-central1" }, async (request) => {
  const caller = assertGeneralAdminCaller(request);
  const data = request.data || {};
  const actor = resolveActorIdentity(caller, data.currentUser);
  const pointId = String(data.pointId || "").trim();
  if (!pointId || pointId.includes("/")) {
    throw new HttpsError("invalid-argument", "Valid pointId is required.");
  }
  const db = getFirestore();
  await db.collection("system_restore_points").doc(pointId).set({ pinned: Boolean(data.pinned) }, { merge: true });
  await writeRestoreAuditLog(db, {
    action: "system_restore_point_pinned",
    collectionName: "system_restore_points",
    docId: pointId,
    actor,
    summary: `${data.pinned ? "Pinned" : "Unpinned"} restore point ${pointId}`,
  });
  return { success: true };
});

export const systemRestoreDeletePoint = onCall(
  { region: "me-central1", memory: "512MiB", timeoutSeconds: 300 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const pointId = String(data.pointId || "").trim();
    if (!pointId || pointId.includes("/")) {
      throw new HttpsError("invalid-argument", "Valid pointId is required.");
    }
    const db = getFirestore();
    const allSnap = await db.collection("system_restore_points").get();
    const allPoints = allSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const target = allPoints.find((p) => p.id === pointId);
    if (!target) return { success: true, deletedBlobs: 0 };

    const surviving = allPoints.filter((p) => p.id !== pointId);
    await db.collection("system_restore_points").doc(pointId).delete();
    const deletedBlobs = await deleteOrphanedBlobsServer(db, surviving, [target]);

    await writeRestoreAuditLog(db, {
      action: "system_restore_point_deleted",
      collectionName: "system_restore_points",
      docId: pointId,
      actor,
      summary: `Deleted restore point ${pointId} (${deletedBlobs} orphan blob(s) cleaned)`,
    });
    return { success: true, deletedBlobs };
  }
);

export const systemRestorePruneExpired = onCall(
  { region: "me-central1", memory: "512MiB", timeoutSeconds: 300 },
  async (request) => {
    assertGeneralAdminCaller(request);
    const db = getFirestore();
    return pruneExpiredPointsServer(db);
  }
);

export const systemRestoreExecute = onCall(
  { region: "me-central1", memory: "512MiB", timeoutSeconds: 540 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const pointId = String(data.pointId || "").trim();
    const targetCollections = Array.isArray(data.targetCollections) ? data.targetCollections : [];
    const createSafetyCheckpoint = data.createSafetyCheckpoint !== false;
    const recalculate = data.recalculate && typeof data.recalculate === "object" ? data.recalculate : {};

    if (!pointId || pointId.includes("/")) {
      throw new HttpsError("invalid-argument", "Valid pointId is required.");
    }
    if (targetCollections.length === 0) {
      throw new HttpsError("invalid-argument", "targetCollections must be a non-empty array.");
    }
    for (const c of targetCollections) {
      const check = validateRestoreCollectionName(c);
      if (!check.valid) throw new HttpsError("invalid-argument", check.error);
    }

    const db = getFirestore();
    let safetyPoint = null;
    if (createSafetyCheckpoint) {
      safetyPoint = await createSnapshotPointServer(db, {
        kind: "pre_restore",
        source: "safety_guard",
        pinned: false,
        labelAr: `أمان قبل استعادة (${pointId})`,
        labelEn: `Safety Point before Restore (${pointId})`,
        notes: `Auto safety capture prior to ${data.scopeType || "system"} rollback (${data.moduleId || "all"}/${data.tabId || "all"})`,
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
      });
    }

    const pointSnap = await db.collection("system_restore_points").doc(pointId).get();
    if (!pointSnap.exists) {
      throw new HttpsError("not-found", `Restore point ${pointId} does not exist.`);
    }
    const pointMeta = { id: pointSnap.id, ...pointSnap.data() };

    let totalCreated = 0;
    let totalUpdated = 0;
    let totalDeleted = 0;
    let totalUnchanged = 0;

    for (const collName of targetCollections) {
      const collMeta = pointMeta.collections?.[collName];
      if (!collMeta) continue;

      const [snapDocs, liveSnap] = await Promise.all([
        loadSnapshotCollectionDocsServer(db, collMeta),
        db.collection(collName).get(),
      ]);

      const snapMap = new Map();
      snapDocs.forEach((d) => {
        if (d && d._docId) snapMap.set(String(d._docId), d);
      });
      const liveMap = new Map();
      liveSnap.docs.forEach((d) => {
        liveMap.set(d.id, { _docId: d.id, ...serializeDocValueCanonical(d.data()) });
      });

      const ops = [];
      for (const [docId, sDoc] of snapMap.entries()) {
        const lDoc = liveMap.get(docId);
        const body = { ...sDoc };
        delete body._docId;
        const hydrated = hydrateRestoreValueServer(body);
        if (!lDoc) {
          totalCreated += 1;
          ops.push((b) => b.set(db.collection(collName).doc(docId), hydrated));
        } else {
          const sCanonical = JSON.stringify(serializeDocValueCanonical(sDoc));
          const lCanonical = JSON.stringify(lDoc);
          if (sCanonical !== lCanonical) {
            totalUpdated += 1;
            ops.push((b) => b.set(db.collection(collName).doc(docId), hydrated));
          } else {
            totalUnchanged += 1;
          }
        }
      }
      for (const docId of liveMap.keys()) {
        if (!snapMap.has(docId)) {
          totalDeleted += 1;
          ops.push((b) => b.delete(db.collection(collName).doc(docId)));
        }
      }
      if (ops.length > 0) {
        await commitChunkedOps(db, ops);
      }
    }

    if (recalculate.recalcItemsStock) {
      await recalculateItemsStockServer(db);
    }
    if (recalculate.recalcSafesAndBanks) {
      await recalculateSafesAndBanksServer(db);
    }

    const executedAtMs = Date.now();
    const executedAt = new Date(executedAtMs).toISOString();
    const logId = `RLOG-${executedAtMs}-${Math.random().toString(36).slice(2, 6)}`;
    const totals = {
      created: totalCreated,
      updated: totalUpdated,
      deleted: totalDeleted,
      unchanged: totalUnchanged,
    };
    const logEntry = {
      id: logId,
      pointId,
      pointCreatedAt: pointMeta.createdAt || "",
      pointLabelAr: pointMeta.labelAr || "",
      pointLabelEn: pointMeta.labelEn || "",
      safetyPointId: safetyPoint?.id || "",
      scopeType: String(data.scopeType || "system"),
      moduleId: String(data.moduleId || ""),
      tabId: String(data.tabId || ""),
      scopeLabelAr: String(data.scopeLabelAr || ""),
      scopeLabelEn: String(data.scopeLabelEn || ""),
      totals,
      recalculate,
      actorId: actor.effectiveUserId,
      actorName: actor.effectiveUserName,
      executedAt,
      executedAtMs,
    };

    await db.collection("system_restore_logs").doc(logId).set(logEntry);
    await writeRestoreAuditLog(db, {
      action: "system_restore_executed",
      collectionName: "system_restore_logs",
      docId: logId,
      actor,
      summary: `Executed restore from ${pointId} (created=${totalCreated}, updated=${totalUpdated}, deleted=${totalDeleted})`,
    });

    return { logEntry, safetyPoint, totals };
  }
);

export const systemRestoreImportCollectionBatch = onCall(
  { region: "me-central1", memory: "512MiB", timeoutSeconds: 300 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const mode = String(data.mode || "write").trim();
    const check = validateRestoreCollectionName(data.collectionName);
    if (!check.valid) {
      throw new HttpsError("invalid-argument", check.error);
    }
    const collName = check.collectionName;
    const db = getFirestore();

    if (mode === "purge") {
      const snap = await db.collection(collName).get();
      if (!snap.empty) {
        const ops = snap.docs.map((d) => (b) => b.delete(d.ref));
        await commitChunkedOps(db, ops);
      }
      await writeRestoreAuditLog(db, {
        action: "system_backup_import_purged",
        collectionName: collName,
        docId: collName,
        actor,
        summary: `Purged ${snap.size} docs from ${collName} for JSON restore`,
      });
      return { success: true, purged: snap.size };
    }

    const docs = Array.isArray(data.docs) ? data.docs : [];
    if (docs.length > 400) {
      throw new HttpsError("invalid-argument", "Maximum 400 docs per import batch.");
    }
    const merge = Boolean(data.merge);
    const batch = db.batch();
    let written = 0;
    docs.forEach((item) => {
      if (!item || typeof item !== "object" || !item._docId) return;
      const docId = String(item._docId).trim();
      if (!docId || docId.includes("/")) return;
      const body = { ...item };
      delete body._docId;
      const hydrated = hydrateRestoreValueServer(body);
      batch.set(db.collection(collName).doc(docId), hydrated, { merge });
      written += 1;
    });
    if (written > 0) {
      await batch.commit();
    }
    return { success: true, written };
  }
);

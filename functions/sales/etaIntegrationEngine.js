/**
 * Server-Side Egypt ETA e-Invoicing Integration Engine (`me-central1`)
 *
 * Strictly isolates ETA OAuth `clientSecret` credentials inside `system_secrets/eta_credentials`
 * (never exposed to client browsers) and provides:
 *  - `salesSaveEtaCredentials`: General-Admin-only vault updater + masked profile summary
 *  - `salesSwitchEtaEnvironment`: General-Admin-only explicit toggle between Pre-Prod & Production
 *  - `salesTestEtaConnection`: Verifies OAuth Bearer token retrieval against Pre-Prod or Production
 *  - `salesSubmitInvoiceToEta`: Approver-gated (`canApproveAndSubmitEta`) submission (`v0.9` or signed `v1.0`)
 *  - `salesSyncEtaDocuments`: Polls live statuses for submitted invoices & reconciles manual ETA Portal docs
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { gzipSync } from "node:zlib";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { compareErpWithExternalEtaDoc } from "./etaExternalAlignment.js";

const CAIRO_TZ = "Africa/Cairo";
const cairoDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAIRO_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const cairoTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: CAIRO_TZ,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function buildCairoClockInfo(nowMs = Date.now()) {
  const dt = new Date(Number(nowMs || Date.now()));
  const cairoDate = cairoDateFmt.format(dt);
  const rawTime = cairoTimeFmt.format(dt);
  const cairoTime = rawTime.startsWith("24:") ? `00:${rawTime.slice(3)}` : rawTime;
  return {
    serverNowMs: dt.getTime(),
    cairoDate,
    cairoTime,
    cairoDateTime: `${cairoDate} ${cairoTime}`,
  };
}

function parseHttpDateMs(resp) {
  try {
    const raw = resp?.headers?.get?.("date");
    if (!raw) return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

const ETA_ENDPOINTS = {
  preprod: {
    idUrl: "https://id.preprod.eta.gov.eg/connect/token",
    apiUrl: "https://api.preprod.invoicing.eta.gov.eg",
    portalBase: "https://preprod.invoicing.eta.gov.eg",
  },
  production: {
    idUrl: "https://id.eta.gov.eg/connect/token",
    apiUrl: "https://api.invoicing.eta.gov.eg",
    portalBase: "https://invoicing.eta.gov.eg",
  },
};

function maskId(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "****" + s.slice(-4);
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function pickScopedActionFlag(actionsMap = {}, tabId, actionKey) {
  const scopedKey = `${tabId}.${actionKey}`;
  if (typeof actionsMap?.[scopedKey] === "boolean") {
    return actionsMap[scopedKey];
  }
  if (typeof actionsMap?.[actionKey] === "boolean") {
    return actionsMap[actionKey];
  }
  return undefined;
}

async function assertEtaApprover(db, caller) {
  if (caller.isGeneralAdmin || caller.role === "general_admin") return true;
  const [userSnap, permsSnap] = await Promise.all([
    db.collection("users").doc(caller.erpUserId).get(),
    db.collection("system_config").doc("permissions").get(),
  ]);
  const userData = userSnap.exists ? userSnap.data() : {};
  if (userData?.isGeneralAdmin === true || userData?.role === "general_admin") {
    return true;
  }

  const permsData = permsSnap.exists ? permsSnap.data() : {};
  const userOverride = permsData?.userOverrides?.[caller.erpUserId] || {};
  if (userOverride?.modules?.sales_invoicing === false) {
    throw new HttpsError(
      "permission-denied",
      "Permission `canApproveAndSubmitEta` is required to approve or submit invoices to ETA."
    );
  }

  const userOverrideFlag = pickScopedActionFlag(
    userOverride?.actions,
    "sales_invoicing",
    "canApproveAndSubmitEta"
  );
  if (typeof userOverrideFlag === "boolean") {
    if (userOverrideFlag) return true;
    throw new HttpsError(
      "permission-denied",
      "Permission `canApproveAndSubmitEta` is required to approve or submit invoices to ETA."
    );
  }

  const deptIds = Array.from(
    new Set(
      [
        ...(Array.isArray(userData?.departmentIds) ? userData.departmentIds : []),
        ...(userData?.departmentId ? [userData.departmentId] : []),
        ...(Array.isArray(caller.departmentIds) ? caller.departmentIds : []),
      ].filter(Boolean)
    )
  );
  let deptGranted = false;
  for (const dId of deptIds) {
    const dOv = permsData?.departmentOverrides?.[dId] || {};
    if (dOv?.modules?.sales_invoicing === false) continue;
    const dFlag = pickScopedActionFlag(
      dOv?.actions,
      "sales_invoicing",
      "canApproveAndSubmitEta"
    );
    if (dFlag === true) {
      deptGranted = true;
      break;
    }
  }
  const userDocFlag = pickScopedActionFlag(
    userData?.permissions?.actions,
    "sales_invoicing",
    "canApproveAndSubmitEta"
  );
  if (deptGranted || userDocFlag === true) {
    return true;
  }
  throw new HttpsError(
    "permission-denied",
    "Permission `canApproveAndSubmitEta` is required to approve or submit invoices to ETA."
  );
}

async function requestTokenPair(idUrl, clientId, secret) {
  const form = new URLSearchParams();
  form.set("grant_type", "client_credentials");
  form.set("client_id", clientId);
  form.set("client_secret", secret);
  form.set("scope", "InvoicingAPI");

  const resp = await fetch(idUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!resp.ok || !json?.access_token) {
    const detail = json?.error_description || json?.error || text || `HTTP ${resp.status}`;
    const err = new Error(`ETA OAuth token error (${resp.status}): ${detail}`);
    err.status = resp.status;
    throw err;
  }
  const etaServerNowMs = parseHttpDateMs(resp);
  return { ...json, _etaServerNowMs: etaServerNowMs };
}

async function fetchEtaAccessToken(env, credDoc) {
  const cfg = ETA_ENDPOINTS[env] || ETA_ENDPOINTS.preprod;
  const envCred = credDoc?.[env] || {};
  const clientId = String(envCred.clientId || "").trim();
  const secret1 = String(envCred.secret1 || "").trim();
  const secret2 = String(envCred.secret2 || "").trim();

  if (!clientId || (!secret1 && !secret2)) {
    throw new HttpsError(
      "failed-precondition",
      `ETA credentials are not configured for '${env}'. Set them in General Settings first.`
    );
  }

  try {
    return await requestTokenPair(cfg.idUrl, clientId, secret1 || secret2);
  } catch (err1) {
    if (secret2 && secret1 && secret2 !== secret1) {
      return await requestTokenPair(cfg.idUrl, clientId, secret2);
    }
    throw new HttpsError("unavailable", err1.message || "Failed authenticating with ETA Identity Service.");
  }
}

function extractEtaErrorDetails(rawText, fallbackStatus) {
  const clean = String(rawText || "").trim();
  if (!clean) return `HTTP ${fallbackStatus}`;
  try {
    const parsed = JSON.parse(clean);
    const nested =
      parsed?.error?.details?.[0]?.message ||
      parsed?.error?.details?.[0]?.target ||
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.error;
    if (nested) return String(nested).slice(0, 300);
  } catch {
    // Non-JSON response body
  }
  return clean.slice(0, 300);
}

async function fetchAndArchiveEtaPdf({
  db,
  endpoints,
  headers,
  docId,
  invData,
  activeEnv,
  effectiveEtaStatus,
  actor,
}) {
  const etaUuid = String(invData?.etaUuid || "").trim();
  if (!etaUuid) {
    throw new HttpsError("failed-precondition", "Invoice has no ETA UUID yet.");
  }

  const normalizedStatus = String(effectiveEtaStatus || invData?.etaStatus || "").toLowerCase();
  if (normalizedStatus === "invalid" || normalizedStatus === "rejected") {
    throw new HttpsError(
      "failed-precondition",
      "Cannot download official ETA PDF for an Invalid/Rejected document."
    );
  }

  const pdfUrl = `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(etaUuid)}/pdf`;
  let pdfResp = null;
  let lastStatus = 0;
  let lastErrText = "";
  const maxAttempts = 2;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      pdfResp = await fetch(pdfUrl, {
        method: "GET",
        headers: {
          ...headers,
          Accept: "*/*",
          "Accept-Language": "ar",
        },
      });
    } catch (netErr) {
      console.error("[ETA PDF] Network failure", {
        docId,
        etaUuid,
        activeEnv,
        attempt: attempt + 1,
        error: netErr?.message || String(netErr),
      });
      if (attempt < maxAttempts - 1) {
        await sleep(2500);
        continue;
      }
      throw new HttpsError(
        "unavailable",
        `Network error fetching ETA PDF: ${netErr?.message || "Unknown network error"}`
      );
    }

    if (pdfResp.ok) break;

    lastStatus = pdfResp.status;
    lastErrText = await pdfResp.text().catch(() => "");

    // Retry once on transient ETA processing delay (400 NotReady), rate limit (429), or 5xx
    if (
      attempt < maxAttempts - 1 &&
      (lastStatus === 400 || lastStatus === 429 || lastStatus >= 500)
    ) {
      await sleep(lastStatus === 429 ? 5200 : 2500);
      continue;
    }
    break;
  }

  if (!pdfResp || !pdfResp.ok) {
    const parsedMsg = extractEtaErrorDetails(lastErrText, lastStatus);
    console.error("[ETA PDF] Download rejected", {
      docId,
      etaUuid,
      activeEnv,
      status: lastStatus,
      detail: parsedMsg,
    });
    if (lastStatus === 404) {
      throw new HttpsError("not-found", `ETA PDF not found (HTTP 404): ${parsedMsg}`);
    }
    if (lastStatus === 401) {
      throw new HttpsError(
        "unauthenticated",
        `ETA authentication failed while fetching PDF (HTTP 401): ${parsedMsg}`
      );
    }
    if (lastStatus === 429) {
      throw new HttpsError(
        "failed-precondition",
        "ETA PDF download rate limit exceeded (1 request / 5 seconds). Please wait a few seconds and retry."
      );
    }
    if (lastStatus >= 400 && lastStatus < 500) {
      throw new HttpsError(
        "failed-precondition",
        `ETA PDF is not ready or unavailable (${lastStatus}): ${parsedMsg}`
      );
    }
    throw new HttpsError(
      "unavailable",
      `ETA PDF service error (HTTP ${lastStatus || 502}): ${parsedMsg}`
    );
  }

  const arrBuf = await pdfResp.arrayBuffer();
  const pdfBuffer = Buffer.from(arrBuf);
  if (pdfBuffer.length < 100 || pdfBuffer.subarray(0, 4).toString("ascii") !== "%PDF") {
    throw new HttpsError("internal", "ETA returned an invalid or empty PDF response.");
  }

  const nowIso = new Date().toISOString();
  const serialClean = String(invData?.serialNo || docId).replace(/[^A-Za-z0-9_-]/g, "_");
  const fileName = `ETA-${serialClean}-${etaUuid.slice(0, 8)}.pdf`;

  const rawBase64 = pdfBuffer.toString("base64");
  const isOversizedForRaw = rawBase64.length > 780000;
  let archiveDocPayload;
  if (isOversizedForRaw) {
    const gzBuf = gzipSync(pdfBuffer);
    const gzBase64 = gzBuf.toString("base64");
    if (gzBase64.length > 900000) {
      throw new HttpsError("resource-exhausted", "ETA PDF exceeds maximum archive size limit.");
    }
    archiveDocPayload = {
      docId,
      orderId: String(invData?.orderId || ""),
      orderNo: String(invData?.orderNo || ""),
      serialNo: String(invData?.serialNo || ""),
      docType: String(invData?.docType || ""),
      environment: activeEnv,
      etaUuid,
      etaStatusAtArchive: String(effectiveEtaStatus || invData?.etaStatus || "valid").toLowerCase(),
      fileName,
      mimeType: "application/pdf",
      encoding: "gzip_base64",
      dataBase64: gzBase64,
      sizeBytes: pdfBuffer.length,
      archivedAt: nowIso,
      archivedAtServer: FieldValue.serverTimestamp(),
      archivedBy: actor?.effectiveUserId || "system",
      archivedByName: actor?.effectiveUserName || "ETA Sync",
    };
  } else {
    archiveDocPayload = {
      docId,
      orderId: String(invData?.orderId || ""),
      orderNo: String(invData?.orderNo || ""),
      serialNo: String(invData?.serialNo || ""),
      docType: String(invData?.docType || ""),
      environment: activeEnv,
      etaUuid,
      etaStatusAtArchive: String(effectiveEtaStatus || invData?.etaStatus || "valid").toLowerCase(),
      fileName,
      mimeType: "application/pdf",
      encoding: "data_url",
      dataUrl: `data:application/pdf;base64,${rawBase64}`,
      sizeBytes: pdfBuffer.length,
      archivedAt: nowIso,
      archivedAtServer: FieldValue.serverTimestamp(),
      archivedBy: actor?.effectiveUserId || "system",
      archivedByName: actor?.effectiveUserName || "ETA Sync",
    };
  }

  const archivedStatus = String(effectiveEtaStatus || invData?.etaStatus || "valid").toLowerCase();
  const orderId = String(invData?.orderId || "").trim();
  const orderRef = orderId ? db.collection("sales_orders").doc(orderId) : null;
  const orderSnap = orderRef ? await orderRef.get() : null;

  const batch = db.batch();
  batch.set(db.collection("eta_pdf_archives").doc(docId), archiveDocPayload);
  batch.update(db.collection("sales_invoices").doc(docId), {
    etaPdfArchived: true,
    etaPdfArchivedAt: nowIso,
    etaPdfArchivedStatus: archivedStatus,
    etaPdfFileName: fileName,
    etaPdfSizeBytes: pdfBuffer.length,
  });

  if (orderRef && orderSnap?.exists) {
    const orderData = orderSnap.data() || {};
    const invoicing = orderData.invoicing || {};
    const pdfMeta = {
      etaPdfArchived: true,
      etaPdfArchivedAt: nowIso,
      etaPdfArchivedStatus: archivedStatus,
      etaPdfFileName: fileName,
      etaStatus: archivedStatus,
      etaUuid,
    };
    const patchSlices = (Array.isArray(invoicing.slices) ? invoicing.slices : []).map((sl) =>
      sl.docId === docId ? { ...sl, ...pdfMeta } : sl
    );
    const typeKey = invData?.docType === "PL" ? "pl" : "tawoos";
    const typeObj =
      invoicing[typeKey]?.docId === docId
        ? { ...invoicing[typeKey], ...pdfMeta }
        : invoicing[typeKey] || null;
    batch.update(orderRef, {
      invoicing: {
        ...invoicing,
        [typeKey]: typeObj,
        slices: patchSlices,
        lastUpdatedAt: nowIso,
      },
    });
  }

  await batch.commit();

  return {
    docId,
    fileName,
    sizeBytes: pdfBuffer.length,
    encoding: archiveDocPayload.encoding,
    dataUrl: archiveDocPayload.dataUrl || null,
    dataBase64: archiveDocPayload.dataBase64 || null,
    archivedStatus,
    archivedAt: nowIso,
  };
}

export const salesGetEtaClockStatus = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    assertErpCaller(request);
    return buildCairoClockInfo(Date.now());
  }
);

export const salesSaveEtaCredentials = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can configure ETA Portal credentials."
      );
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const activityCode = String(data.etaActivityCode || "").trim();
    const branchCode = String(data.etaBranchCode ?? "0").trim();
    const preprodIn = data.preprod || {};
    const prodIn = data.production || {};

    const result = await db.runTransaction(async (tx) => {
      const secretRef = db.collection("system_secrets").doc("eta_credentials");
      const profileRef = db.collection("system_config").doc("company_profile");
      const [secretSnap, profileSnap] = await Promise.all([
        tx.get(secretRef),
        tx.get(profileRef),
      ]);
      const prevSecret = secretSnap.exists ? secretSnap.data() : {};
      const prevProfile = profileSnap.exists ? profileSnap.data() : {};

      const nextPreprod = {
        clientId: String(preprodIn.clientId || prevSecret?.preprod?.clientId || "").trim(),
        secret1: String(preprodIn.secret1 || prevSecret?.preprod?.secret1 || "").trim(),
        secret2: String(preprodIn.secret2 || prevSecret?.preprod?.secret2 || "").trim(),
      };
      const nextProd = {
        clientId: String(prodIn.clientId || prevSecret?.production?.clientId || "").trim(),
        secret1: String(prodIn.secret1 || prevSecret?.production?.secret1 || "").trim(),
        secret2: String(prodIn.secret2 || prevSecret?.production?.secret2 || "").trim(),
      };

      const preprodConfigured = Boolean(
        nextPreprod.clientId && (nextPreprod.secret1 || nextPreprod.secret2)
      );
      const prodConfigured = Boolean(
        nextProd.clientId && (nextProd.secret1 || nextProd.secret2)
      );

      tx.set(
        secretRef,
        {
          preprod: nextPreprod,
          production: nextProd,
          updatedAt: nowIso,
          updatedAtServer: FieldValue.serverTimestamp(),
          updatedBy: actor.effectiveUserId,
          updatedByName: actor.effectiveUserName,
        },
        { merge: true }
      );

      const profilePatch = {
        etaEnvironment: prevProfile.etaEnvironment || "preprod",
        etaActivityCode: activityCode || prevProfile.etaActivityCode || "1079",
        etaBranchCode: branchCode !== "" ? branchCode : prevProfile.etaBranchCode || "0",
        etaPreprodConfigured: preprodConfigured,
        etaPreprodClientIdMasked: maskId(nextPreprod.clientId),
        etaProdConfigured: prodConfigured,
        etaProdClientIdMasked: maskId(nextProd.clientId),
        etaCredentialsUpdatedAt: nowIso,
      };
      tx.set(profileRef, profilePatch, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "ETA_CREDENTIALS_UPDATED",
        module: "sales",
        collectionName: "system_secrets",
        docId: "eta_credentials",
        actor,
        summary: `Updated ETA Portal credentials & issuer codes (Activity: ${profilePatch.etaActivityCode}, Branch: ${profilePatch.etaBranchCode})`,
        before: {
          preprodConfigured: Boolean(prevProfile.etaPreprodConfigured),
          prodConfigured: Boolean(prevProfile.etaProdConfigured),
        },
        after: {
          preprodConfigured,
          prodConfigured,
          etaActivityCode: profilePatch.etaActivityCode,
          etaBranchCode: profilePatch.etaBranchCode,
        },
      });

      return {
        success: true,
        ...profilePatch,
      };
    });

    return result;
  }
);

export const salesSwitchEtaEnvironment = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can switch ETA submission environment."
      );
    }
    const data = request.data || {};
    const targetEnv = String(data.environment || "").trim().toLowerCase();
    const confirmPhrase = String(data.confirmPhrase || "").trim();
    const actor = resolveActorIdentity(caller, data.currentUser);

    if (targetEnv !== "preprod" && targetEnv !== "production") {
      throw new HttpsError("invalid-argument", "environment must be 'preprod' or 'production'.");
    }
    if (targetEnv === "production" && confirmPhrase !== "PRODUCTION") {
      throw new HttpsError(
        "failed-precondition",
        "Explicit confirmation phrase 'PRODUCTION' is required to activate Production ETA submissions."
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const secretRef = db.collection("system_secrets").doc("eta_credentials");
      const profileRef = db.collection("system_config").doc("company_profile");
      const [secretSnap, profileSnap] = await Promise.all([
        tx.get(secretRef),
        tx.get(profileRef),
      ]);
      const secretData = secretSnap.exists ? secretSnap.data() : {};
      const prevEnv = profileSnap.exists ? profileSnap.data()?.etaEnvironment || "preprod" : "preprod";

      const envCred = secretData?.[targetEnv] || {};
      if (!envCred.clientId || (!envCred.secret1 && !envCred.secret2)) {
        throw new HttpsError(
          "failed-precondition",
          `Cannot switch to ${targetEnv}: credentials are not configured yet.`
        );
      }

      const patch = {
        etaEnvironment: targetEnv,
        etaEnvSwitchedAt: nowIso,
        etaEnvSwitchedByName: actor.effectiveUserName,
      };
      if (targetEnv === "production") {
        patch.etaProdConfirmedAt = nowIso;
        patch.etaProdConfirmedByName = actor.effectiveUserName;
      }
      tx.set(profileRef, patch, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "ETA_ENVIRONMENT_SWITCHED",
        module: "sales",
        collectionName: "system_config",
        docId: "company_profile",
        actor,
        summary: `Switched active ETA Environment: ${prevEnv.toUpperCase()} -> ${targetEnv.toUpperCase()}`,
        before: { etaEnvironment: prevEnv },
        after: { etaEnvironment: targetEnv },
      });

      return { success: true, etaEnvironment: targetEnv, switchedAt: nowIso };
    });

    return result;
  }
);

export const salesTestEtaConnection = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertEtaApprover(db, caller);

    const data = request.data || {};
    const targetEnv =
      String(data.environment || "preprod").trim().toLowerCase() === "production"
        ? "production"
        : "preprod";

    const secretSnap = await db.collection("system_secrets").doc("eta_credentials").get();
    const secretData = secretSnap.exists ? secretSnap.data() : {};
    const tokenRes = await fetchEtaAccessToken(targetEnv, secretData);
    const clock = buildCairoClockInfo(tokenRes._etaServerNowMs || Date.now());

    return {
      success: true,
      environment: targetEnv,
      expiresIn: Number(tokenRes.expires_in || 3600),
      tokenType: tokenRes.token_type || "Bearer",
      testedAt: new Date().toISOString(),
      etaServerNowMs: tokenRes._etaServerNowMs || null,
      ...clock,
    };
  }
);

function isDuplicateSubmissionError(submitStatus, rejected, respJson, respText) {
  if (submitStatus === 409) return true;
  const hay = [
    rejected?.error?.code,
    rejected?.error?.message,
    ...(Array.isArray(rejected?.error?.details)
      ? rejected.error.details.map((d) => `${d?.code || ""} ${d?.message || ""}`)
      : []),
    respJson?.error?.code,
    respJson?.error?.message,
    respText,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /duplicate|already\s*exists|already\s*submitted|already\s*valid|internal\s*id.*used/.test(hay);
}

async function persistExternalVerificationResult({
  db,
  docId,
  invData,
  activeEnv,
  endpoints,
  headers,
  actor,
  newEtaStatus,
  portalUuid,
  portalLongId,
  portalPublicUrl,
  mismatches,
  cairoClock,
  nowIso,
}) {
  const effectivePublicUrl =
    portalPublicUrl ||
    (portalUuid && portalLongId
      ? `${endpoints.portalBase}/documents/${portalUuid}/share/${portalLongId}`
      : invData.etaPublicUrl || null);
  const effectivePdfUrl = portalUuid
    ? `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(portalUuid)}/pdf`
    : invData.etaPdfUrl || null;

  await db.runTransaction(async (tx) => {
    const invRef = db.collection("sales_invoices").doc(docId);
    const orderId = String(invData.orderId || "").trim();
    const orderRef = orderId ? db.collection("sales_orders").doc(orderId) : null;
    const orderSnap = orderRef ? await tx.get(orderRef) : null;

    const invPatch = {
      etaEnvironment: activeEnv,
      etaStatus: newEtaStatus,
      etaSubmissionSource: "external",
      etaUuid: portalUuid || invData.etaUuid || null,
      etaLongId: portalLongId || invData.etaLongId || null,
      etaPublicUrl: effectivePublicUrl,
      etaPdfUrl: effectivePdfUrl,
      etaValidationErrors: newEtaStatus === "external_valid" ? [] : invData.etaValidationErrors || [],
      etaExternalComparison: {
        verified: newEtaStatus === "external_valid",
        checkedAt: nowIso,
        portalUuid: portalUuid || null,
        portalStatus: portalUuid ? "valid" : null,
        mismatches,
      },
      etaLastSyncedAt: nowIso,
    };
    tx.update(invRef, invPatch);

    if (orderRef && orderSnap?.exists) {
      const orderData = orderSnap.data() || {};
      const invoicing = orderData.invoicing || {};
      const patchSlices = (Array.isArray(invoicing.slices) ? invoicing.slices : []).map((sl) =>
        sl.docId === docId ? { ...sl, etaStatus: newEtaStatus, etaUuid: invPatch.etaUuid } : sl
      );
      const typeKey = invData.docType === "PL" ? "pl" : "tawoos";
      const typeObj =
        invoicing[typeKey]?.docId === docId
          ? { ...invoicing[typeKey], etaStatus: newEtaStatus, etaUuid: invPatch.etaUuid }
          : invoicing[typeKey] || null;
      tx.update(orderRef, {
        invoicing: {
          ...invoicing,
          [typeKey]: typeObj,
          slices: patchSlices,
          lastUpdatedAt: nowIso,
        },
      });
    }

    writeAuditLogInTx(tx, db, {
      action:
        newEtaStatus === "external_valid"
          ? "ETA_EXTERNAL_VERIFIED_VALID"
          : "ETA_EXTERNAL_MISMATCH_FOUND",
      module: "sales",
      collectionName: "sales_invoices",
      docId,
      actor,
      summary:
        newEtaStatus === "external_valid"
          ? `Verified external Valid ETA submission (${portalUuid}) for ${invData.docType} #${invData.serialNo}`
          : `External ETA mismatch on #${invData.serialNo} (${mismatches.map((m) => m.field).join(", ")})`,
      before: { etaStatus: invData.etaStatus || "not_submitted" },
      after: { etaStatus: newEtaStatus, etaUuid: invPatch.etaUuid, mismatchesCount: mismatches.length },
    });
  });

  if (newEtaStatus === "external_valid" && portalUuid && !invData.etaPdfArchived) {
    try {
      await fetchAndArchiveEtaPdf({
        db,
        endpoints,
        headers,
        docId,
        invData: { ...invData, etaUuid: portalUuid, etaStatus: "external_valid" },
        activeEnv,
        effectiveEtaStatus: "valid",
        actor,
      });
    } catch {
      // Non-blocking: PDF toggler remains available below status
    }
  }

  return {
    success: newEtaStatus === "external_valid",
    verifiedExternalValid: newEtaStatus === "external_valid",
    externalMismatch: newEtaStatus === "external_mismatch",
    docId,
    environment: activeEnv,
    etaStatus: newEtaStatus,
    etaUuid: portalUuid || invData.etaUuid || null,
    etaLongId: portalLongId || invData.etaLongId || null,
    mismatches,
    validationErrors: [],
    etaServerNowMs: null,
    ...cairoClock,
  };
}

async function findAndVerifyExternalValidDoc({
  db,
  endpoints,
  headers,
  docId,
  invData,
  etaDocument,
  activeEnv,
  actor,
  cairoClock,
}) {
  const nowIso = new Date().toISOString();
  const serialClean = String(etaDocument?.internalID || invData?.serialNo || "")
    .trim()
    .toLowerCase();

  let validPortalDoc = null;
  const candidateUuids = [];
  if (invData?.etaUuid) candidateUuids.push(String(invData.etaUuid).trim());

  // Check cached portal docs matching serial
  if (serialClean) {
    const cachedSnap = await db
      .collection("eta_portal_documents")
      .where("environment", "==", activeEnv)
      .where("internalId", "==", String(etaDocument?.internalID || invData?.serialNo || "").trim())
      .get();
    cachedSnap.docs.forEach((s) => {
      const d = s.data() || {};
      if (d.uuid && String(d.status || "").toLowerCase() === "valid") {
        candidateUuids.push(String(d.uuid));
      }
    });
  }

  // Also check live ETA recent documents list
  try {
    const recentResp = await fetch(
      `${endpoints.apiUrl}/api/v1.0/documents/recent?pageSize=100&pageNo=1`,
      { method: "GET", headers }
    );
    if (recentResp.ok) {
      const rJson = await recentResp.json().catch(() => ({}));
      const list = Array.isArray(rJson?.result) ? rJson.result : [];
      for (const p of list) {
        if (!p?.uuid) continue;
        const pSerial = String(p.internalId || "").trim().toLowerCase();
        const pStatus = String(p.status || "").toLowerCase();
        if (pStatus === "valid" && serialClean && pSerial === serialClean) {
          candidateUuids.unshift(String(p.uuid));
          validPortalDoc = p;
          break;
        }
      }
    }
  } catch {
    // Proceed with collected candidates
  }

  const uniqueUuids = Array.from(new Set(candidateUuids.filter(Boolean)));
  let rawDocPayload = null;
  let resolvedUuid = "";
  let resolvedLongId = validPortalDoc?.longId || "";
  let resolvedPublicUrl = validPortalDoc?.publicUrl || "";

  for (const candUuid of uniqueUuids) {
    try {
      const rawResp = await fetch(
        `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(candUuid)}/raw`,
        { method: "GET", headers }
      );
      if (!rawResp.ok) continue;
      const rawJson = await rawResp.json().catch(() => null);
      if (!rawJson) continue;
      const st = String(rawJson.status || "").toLowerCase();
      if (st === "valid") {
        rawDocPayload = rawJson;
        resolvedUuid = String(rawJson.uuid || candUuid);
        resolvedLongId = String(rawJson.longId || resolvedLongId || "");
        resolvedPublicUrl = String(rawJson.publicUrl || resolvedPublicUrl || "");
        break;
      }
    } catch {
      // Try next candidate UUID
    }
  }

  if (!rawDocPayload) {
    return persistExternalVerificationResult({
      db,
      docId,
      invData,
      activeEnv,
      endpoints,
      headers,
      actor,
      newEtaStatus: "external_mismatch",
      portalUuid: "",
      portalLongId: "",
      portalPublicUrl: "",
      mismatches: [
        {
          field: "portal_lookup",
          labelAr: "مستند بوابة ETA",
          labelEn: "ETA Portal Lookup",
          erpValue: `#${invData.serialNo || ""}`,
          portalValue: "Duplicate / already exists on ETA, but Valid raw doc could not be retrieved from recent 100 portal docs",
        },
      ],
      cairoClock,
      nowIso,
    });
  }

  const comparison = compareErpWithExternalEtaDoc(etaDocument, rawDocPayload, { invData });
  return persistExternalVerificationResult({
    db,
    docId,
    invData,
    activeEnv,
    endpoints,
    headers,
    actor,
    newEtaStatus: comparison.status,
    portalUuid: resolvedUuid,
    portalLongId: resolvedLongId,
    portalPublicUrl: resolvedPublicUrl,
    mismatches: comparison.mismatches,
    cairoClock,
    nowIso,
  });
}

export const salesSubmitInvoiceToEta = onCall(
  { region: "me-central1", cors: true, timeoutSeconds: 60, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertEtaApprover(db, caller);

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const docId = String(data.docId || "").trim();
    const etaDocument = data.etaDocument || null;
    const signatures = Array.isArray(data.signatures) ? data.signatures : [];

    if (!docId) {
      throw new HttpsError("invalid-argument", "docId is required.");
    }
    if (!etaDocument || typeof etaDocument !== "object") {
      throw new HttpsError("invalid-argument", "etaDocument payload is required.");
    }

    const [invSnap, profileSnap, secretSnap] = await Promise.all([
      db.collection("sales_invoices").doc(docId).get(),
      db.collection("system_config").doc("company_profile").get(),
      db.collection("system_secrets").doc("eta_credentials").get(),
    ]);
    if (!invSnap.exists) {
      throw new HttpsError("not-found", `Invoice document ${docId} does not exist.`);
    }
    const invData = { id: invSnap.id, ...invSnap.data() };
    if (invData.docType !== "Tawoos" && invData.docType !== "PL") {
      throw new HttpsError("failed-precondition", "Only Tax Invoices (Tawoos / PL) can be submitted to ETA.");
    }
    const st = String(invData.status || "issued").toLowerCase();
    if (st === "voided" || st === "superseded" || invData.isLatestVersion === false) {
      throw new HttpsError("failed-precondition", "Cannot push a voided or superseded document to ETA.");
    }

    const profileData = profileSnap.exists ? profileSnap.data() : {};
    const activeEnv = profileData.etaEnvironment === "production" ? "production" : "preprod";
    const secretData = secretSnap.exists ? secretSnap.data() : {};
    const endpoints = ETA_ENDPOINTS[activeEnv];

    const tokenRes = await fetchEtaAccessToken(activeEnv, secretData);
    const authHeaders = { Authorization: `Bearer ${tokenRes.access_token}` };
    const authoritativeNowMs = Number(tokenRes._etaServerNowMs || Date.now());
    const cairoClock = buildCairoClockInfo(authoritativeNowMs);

    // If ERP record claims valid/external_valid/external_mismatch, verify strictly against live ETA raw doc instead of throwing blind 409
    const currentEtaStatus = String(invData.etaStatus || "").toLowerCase();
    if (
      currentEtaStatus === "valid" ||
      currentEtaStatus === "external_valid" ||
      currentEtaStatus === "external_mismatch"
    ) {
      return findAndVerifyExternalValidDoc({
        db,
        endpoints,
        headers: authHeaders,
        docId,
        invData,
        etaDocument,
        activeEnv,
        actor,
        cairoClock,
      });
    }

    if (activeEnv === "production") {
      if (signatures.length === 0 || !signatures[0]?.value) {
        throw new HttpsError(
          "failed-precondition",
          "Production ETA submissions require a valid CAdES-BES USB e-Token signature."
        );
      }
      etaDocument.documentTypeVersion = "1.0";
      etaDocument.signatures = signatures;
    } else {
      // Pre-Prod supports v0.9 unsigned schema testing or signed v1.0 if provided
      if (signatures.length > 0 && signatures[0]?.value) {
        etaDocument.documentTypeVersion = "1.0";
        etaDocument.signatures = signatures;
      } else {
        etaDocument.documentTypeVersion = "0.9";
        delete etaDocument.signatures;
      }
    }

    const invDateOnly = String(invData.invoiceDate || "").slice(0, 10);

    if (invDateOnly && invDateOnly > cairoClock.cairoDate) {
      throw new HttpsError(
        "failed-precondition",
        `Invoice date (${invDateOnly}) is in the future relative to Cairo/ETA Portal date (${cairoClock.cairoDate}). ETA Portal rejects future-dated documents.`
      );
    }

    // For unsigned Pre-Prod submissions, guarantee dateTimeIssued never exceeds ETA server UTC
    if (signatures.length === 0) {
      const issuedMs = Date.parse(etaDocument.dateTimeIssued || "");
      const safeLimitMs = authoritativeNowMs - 120 * 1000;
      if (!Number.isFinite(issuedMs) || issuedMs > authoritativeNowMs - 30 * 1000) {
        etaDocument.dateTimeIssued = new Date(safeLimitMs).toISOString().replace(/\.\d{3}Z$/, "Z");
      }
    }

    const submitResp = await fetch(`${endpoints.apiUrl}/api/v1.0/documentsubmissions`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ documents: [etaDocument] }),
    });

    const respText = await submitResp.text();
    let respJson = null;
    try {
      respJson = JSON.parse(respText);
    } catch {
      respJson = null;
    }

    const accepted = Array.isArray(respJson?.acceptedDocuments)
      ? respJson.acceptedDocuments[0]
      : null;
    const rejected = Array.isArray(respJson?.rejectedDocuments)
      ? respJson.rejectedDocuments[0]
      : null;

    if (
      !accepted?.uuid &&
      isDuplicateSubmissionError(submitResp.status, rejected, respJson, respText)
    ) {
      return findAndVerifyExternalValidDoc({
        db,
        endpoints,
        headers: authHeaders,
        docId,
        invData,
        etaDocument,
        activeEnv,
        actor,
        cairoClock,
      });
    }

    if (!submitResp.ok && !respJson) {
      throw new HttpsError(
        "unavailable",
        `ETA submission HTTP ${submitResp.status}: ${respText.slice(0, 400)}`
      );
    }

    const nowIso = new Date().toISOString();
    const submissionId = String(respJson?.submissionId || "");

    const newEtaStatus = accepted?.uuid ? "submitted" : "invalid";
    const validationErrors = rejected
      ? [
          {
            code: rejected.error?.code || "ETA_REJECTED",
            message: rejected.error?.message || "Rejected by ETA",
            details: Array.isArray(rejected.error?.details)
              ? rejected.error.details.map((d) => ({
                  code: d.code || "",
                  target: d.target || "",
                  message: d.message || "",
                }))
              : [],
          },
        ]
      : respJson?.error
        ? [{ code: respJson.error.code || "ETA_ERROR", message: respJson.error.message || respText }]
        : [];

    await db.runTransaction(async (tx) => {
      const invRef = db.collection("sales_invoices").doc(docId);
      const orderId = String(invData.orderId || "").trim();
      const orderRef = orderId ? db.collection("sales_orders").doc(orderId) : null;
      const orderSnap = orderRef ? await tx.get(orderRef) : null;

      const invPatch = {
        etaEnvironment: activeEnv,
        etaStatus: newEtaStatus,
        etaSubmissionId: submissionId || null,
        etaUuid: accepted?.uuid || invData.etaUuid || null,
        etaLongId: accepted?.longId || invData.etaLongId || null,
        etaHashKey: accepted?.hashKey || null,
        etaPublicUrl:
          accepted?.uuid && accepted?.longId
            ? `${endpoints.portalBase}/documents/${accepted.uuid}/share/${accepted.longId}`
            : invData.etaPublicUrl || null,
        etaValidationErrors: validationErrors,
        etaSubmittedAt: nowIso,
        etaApprovedBy: actor.effectiveUserId,
        etaApprovedByName: actor.effectiveUserName,
      };
      tx.update(invRef, invPatch);

      if (orderRef && orderSnap?.exists) {
        const orderData = orderSnap.data() || {};
        const invoicing = orderData.invoicing || {};
        const patchSlices = (Array.isArray(invoicing.slices) ? invoicing.slices : []).map((sl) =>
          sl.docId === docId ? { ...sl, etaStatus: newEtaStatus, etaUuid: invPatch.etaUuid } : sl
        );
        const typeKey = invData.docType === "PL" ? "pl" : "tawoos";
        const typeObj = invoicing[typeKey]?.docId === docId
          ? { ...invoicing[typeKey], etaStatus: newEtaStatus, etaUuid: invPatch.etaUuid }
          : invoicing[typeKey] || null;
        tx.update(orderRef, {
          invoicing: {
            ...invoicing,
            [typeKey]: typeObj,
            slices: patchSlices,
            lastUpdatedAt: nowIso,
          },
        });
      }

      writeAuditLogInTx(tx, db, {
        action: accepted?.uuid ? "ETA_DOCUMENT_SUBMITTED" : "ETA_DOCUMENT_REJECTED",
        module: "sales",
        collectionName: "sales_invoices",
        docId,
        actor,
        summary: accepted?.uuid
          ? `Submitted ${invData.docType} #${invData.serialNo} to ETA (${activeEnv.toUpperCase()}) — UUID: ${accepted.uuid}`
          : `ETA (${activeEnv.toUpperCase()}) rejected ${invData.docType} #${invData.serialNo}`,
        before: { etaStatus: invData.etaStatus || "not_submitted" },
        after: {
          etaStatus: newEtaStatus,
          etaEnvironment: activeEnv,
          etaUuid: invPatch.etaUuid,
          etaSubmissionId: submissionId || null,
        },
      });
    });

    return {
      success: Boolean(accepted?.uuid),
      docId,
      environment: activeEnv,
      etaStatus: newEtaStatus,
      submissionId: submissionId || null,
      etaUuid: accepted?.uuid || null,
      etaLongId: accepted?.longId || null,
      validationErrors,
      etaServerNowMs: tokenRes._etaServerNowMs || null,
      ...cairoClock,
    };
  }
);

async function runEtaSyncAndArchiveCore({
  db,
  secretData,
  profileData,
  actor,
  maxPdfArchivesPerRun = 3,
}) {
  const activeEnv = profileData.etaEnvironment === "production" ? "production" : "preprod";
  const endpoints = ETA_ENDPOINTS[activeEnv];

  const tokenRes = await fetchEtaAccessToken(activeEnv, secretData);
  const headers = { Authorization: `Bearer ${tokenRes.access_token}` };

  // 1. Fetch recent documents from ETA Portal (both ERP & manual portal documents)
  const recentResp = await fetch(
    `${endpoints.apiUrl}/api/v1.0/documents/recent?pageSize=100&pageNo=1`,
    { method: "GET", headers }
  );
  const etaHeaderNowMs = parseHttpDateMs(recentResp) || tokenRes._etaServerNowMs || null;
  const recentJson = recentResp.ok ? await recentResp.json() : { result: [] };
  const portalList = Array.isArray(recentJson?.result) ? recentJson.result : [];

  const nowIso = new Date().toISOString();
  const portalBatch = db.batch();
  const portalByUuid = new Map();

  for (const pDoc of portalList) {
    if (!pDoc?.uuid) continue;
    const docRecord = {
      uuid: String(pDoc.uuid),
      longId: String(pDoc.longId || ""),
      internalId: String(pDoc.internalId || ""),
      documentTypeNamePrimary: String(pDoc.documentTypeNamePrimary || pDoc.typeName || ""),
      documentTypeVersionName: String(pDoc.typeVersionName || ""),
      issuerId: String(pDoc.issuerId || ""),
      issuerName: String(pDoc.issuerName || ""),
      receiverId: String(pDoc.receiverId || ""),
      receiverName: String(pDoc.receiverName || ""),
      dateTimeIssued: String(pDoc.dateTimeIssued || ""),
      dateTimeReceived: String(pDoc.dateTimeReceived || ""),
      totalSales: Number(pDoc.totalSales || 0),
      totalDiscount: Number(pDoc.totalDiscount || 0),
      netAmount: Number(pDoc.netAmount || 0),
      total: Number(pDoc.total || 0),
      status: String(pDoc.status || "Valid").toLowerCase(),
      publicUrl: String(pDoc.publicUrl || ""),
      environment: activeEnv,
      syncedAt: nowIso,
    };
    portalByUuid.set(docRecord.uuid, docRecord);
    const cacheId = `${activeEnv}_${docRecord.uuid}`;
    portalBatch.set(db.collection("eta_portal_documents").doc(cacheId), docRecord, {
      merge: true,
    });
  }
  await portalBatch.commit();

  // 2. Refresh status on submitted ERP invoices + auto-archive official ETA PDFs on Valid
  const [pendingErpSnap, validErpSnap] = await Promise.all([
    db.collection("sales_invoices").where("etaStatus", "==", "submitted").get(),
    db.collection("sales_invoices").where("etaStatus", "in", ["valid", "external_valid"]).get(),
  ]);

  let updatedErpCount = 0;
  let archivedPdfCount = 0;
  const validCandidatesForPdf = [];
  const seenCandidateIds = new Set();

  for (const snap of pendingErpSnap.docs) {
    const inv = snap.data();
    if (inv.etaEnvironment && inv.etaEnvironment !== activeEnv) continue;
    if (!inv.etaUuid) continue;

    let liveStatus = "";
    let validationResults = null;
    let publicUrl = inv.etaPublicUrl || "";
    const matchedRecent = portalByUuid.get(String(inv.etaUuid));

    if (matchedRecent && matchedRecent.status !== "submitted") {
      liveStatus = matchedRecent.status;
      if (matchedRecent.publicUrl) publicUrl = matchedRecent.publicUrl;
    } else {
      try {
        const detResp = await fetch(
          `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(inv.etaUuid)}/details`,
          { method: "GET", headers }
        );
        if (detResp.ok) {
          const detJson = await detResp.json();
          liveStatus = String(detJson?.status || "").toLowerCase();
          validationResults = detJson?.validationResults || null;
          if (detJson?.publicUrl) publicUrl = detJson.publicUrl;
        }
      } catch {
        // Ignore single document transient detail error
      }
    }

    if (liveStatus && liveStatus !== "submitted") {
      const mappedErrors = [];
      if (validationResults?.validationSteps) {
        for (const step of validationResults.validationSteps) {
          if (step.status === "Invalid" && step.error) {
            mappedErrors.push({
              code: step.name || "ETA_STEP_INVALID",
              message: step.error.error || step.error.innerError?.[0]?.error || "Validation failed",
            });
          }
        }
      }
      await snap.ref.update({
        etaStatus: liveStatus,
        etaPublicUrl: publicUrl || null,
        etaPdfUrl: `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(inv.etaUuid)}/pdf`,
        etaValidationErrors: mappedErrors,
        etaLastSyncedAt: nowIso,
      });
      updatedErpCount += 1;
      if (liveStatus === "valid" && !seenCandidateIds.has(snap.id)) {
        seenCandidateIds.add(snap.id);
        validCandidatesForPdf.push({
          docId: snap.id,
          inv: { ...inv, etaStatus: "valid", etaPublicUrl: publicUrl || inv.etaPublicUrl || null },
        });
      }
    }
  }

  for (const snap of validErpSnap.docs) {
    const inv = snap.data();
    if (inv.etaEnvironment && inv.etaEnvironment !== activeEnv) continue;
    if (!inv.etaUuid) continue;
    const matchedRecent = portalByUuid.get(String(inv.etaUuid));
    if (matchedRecent?.status && matchedRecent.status !== "valid") {
      await snap.ref.update({
        etaStatus: matchedRecent.status,
        etaLastSyncedAt: nowIso,
      });
      updatedErpCount += 1;
      continue;
    }
    const st = String(inv.status || "issued").toLowerCase();
    if (st === "voided" || st === "superseded" || inv.isLatestVersion === false) continue;
    if (inv.etaPdfArchived === true && inv.etaPdfArchivedStatus === "valid") continue;
    if (seenCandidateIds.has(snap.id)) continue;
    seenCandidateIds.add(snap.id);
    validCandidatesForPdf.push({ docId: snap.id, inv });
  }

  const batchCandidates = validCandidatesForPdf.slice(0, maxPdfArchivesPerRun);
  for (let idx = 0; idx < batchCandidates.length; idx += 1) {
    const cand = batchCandidates[idx];
    // Respect ETA API strict 1 req / 5s rate limit on GET /documents/{uuid}/pdf
    if (idx > 0) await sleep(5200);
    try {
      await fetchAndArchiveEtaPdf({
        db,
        endpoints,
        headers,
        docId: cand.docId,
        invData: cand.inv,
        activeEnv,
        effectiveEtaStatus: "valid",
        actor,
      });
      archivedPdfCount += 1;
    } catch (err) {
      console.warn("[ETA Sync Auto-Archive] Deferred PDF for", cand.docId, err?.message || err);
    }
  }

  await db.collection("system_config").doc("company_profile").set(
    {
      etaLastSyncAt: nowIso,
      etaLastSyncByName: actor.effectiveUserName,
    },
    { merge: true }
  );

  const clock = buildCairoClockInfo(etaHeaderNowMs || Date.now());
  return {
    success: true,
    environment: activeEnv,
    syncedPortalCount: portalByUuid.size,
    updatedErpCount,
    archivedPdfCount,
    syncedAt: nowIso,
    etaServerNowMs: etaHeaderNowMs,
    ...clock,
  };
}

export const salesSyncEtaDocuments = onCall(
  { region: "me-central1", cors: true, timeoutSeconds: 120, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const [profileSnap, secretSnap] = await Promise.all([
      db.collection("system_config").doc("company_profile").get(),
      db.collection("system_secrets").doc("eta_credentials").get(),
    ]);
    const profileData = profileSnap.exists ? profileSnap.data() : {};
    const secretData = secretSnap.exists ? secretSnap.data() : {};

    return runEtaSyncAndArchiveCore({
      db,
      secretData,
      profileData,
      actor,
      maxPdfArchivesPerRun: 3,
    });
  }
);

export const scheduledEtaSyncAndArchive = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "Africa/Cairo",
    region: "me-central1",
    timeoutSeconds: 120,
    maxInstances: 1,
  },
  async () => {
    const db = getFirestore();
    const [profileSnap, secretSnap] = await Promise.all([
      db.collection("system_config").doc("company_profile").get(),
      db.collection("system_secrets").doc("eta_credentials").get(),
    ]);
    const profileData = profileSnap.exists ? profileSnap.data() : {};
    const activeEnv = profileData.etaEnvironment === "production" ? "production" : "preprod";
    const secretData = secretSnap.exists ? secretSnap.data() : {};
    const envCred = secretData?.[activeEnv] || {};
    if (!envCred.clientId || !envCred.clientSecret) {
      console.log(`[ETA Auto-Sync] Skipped: ${activeEnv} credentials not configured.`);
      return;
    }

    try {
      const result = await runEtaSyncAndArchiveCore({
        db,
        secretData,
        profileData,
        actor: { effectiveUserId: "system_scheduler", effectiveUserName: "ETA Auto-Sync (15m)" },
        maxPdfArchivesPerRun: 4,
      });
      console.log("[ETA Auto-Sync] Completed", {
        environment: result.environment,
        syncedPortalCount: result.syncedPortalCount,
        updatedErpCount: result.updatedErpCount,
        archivedPdfCount: result.archivedPdfCount,
      });
    } catch (err) {
      console.error("[ETA Auto-Sync] Failed", err?.message || err);
    }
  }
);

export const salesVerifyEtaCodes = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertEtaApprover(db, caller);

    const data = request.data || {};
    const requestedCodes = Array.isArray(data.codes) ? data.codes : [];

    const [profileSnap, secretSnap] = await Promise.all([
      db.collection("system_config").doc("company_profile").get(),
      db.collection("system_secrets").doc("eta_credentials").get(),
    ]);
    const profileData = profileSnap.exists ? profileSnap.data() : {};
    const activeEnv = profileData.etaEnvironment === "production" ? "production" : "preprod";
    const secretData = secretSnap.exists ? secretSnap.data() : {};
    const endpoints = ETA_ENDPOINTS[activeEnv];

    const tokenRes = await fetchEtaAccessToken(activeEnv, secretData);
    const headers = { Authorization: `Bearer ${tokenRes.access_token}` };

    // 1. Pull taxpayer's own EGS/GS1 code requests (New + Reusage)
    const myRequests = [];
    for (let pn = 1; pn <= 3; pn += 1) {
      const resp = await fetch(
        `${endpoints.apiUrl}/api/v1.0/codetypes/requests/my?Ps=100&Pn=${pn}`,
        { method: "GET", headers }
      );
      if (!resp.ok) break;
      const json = await resp.json().catch(() => ({}));
      const items = Array.isArray(json?.result) ? json.result : [];
      items.forEach((it) => myRequests.push(it));
      const totalPages = Number(json?.metadata?.totalPages || 1);
      if (pn >= totalPages || items.length === 0) break;
    }

    const myByCode = new Map();
    for (const reqItem of myRequests) {
      const k = String(reqItem?.itemCode || "").trim().toLowerCase();
      if (k && !myByCode.has(k)) {
        myByCode.set(k, reqItem);
      }
    }

    // 2. Verify each requested item code against taxpayer requests + global published catalog
    const results = [];
    const seen = new Set();
    for (const entry of requestedCodes) {
      const itemCode = String(entry?.itemCode || entry?.code || "").trim();
      if (!itemCode || seen.has(itemCode.toLowerCase())) continue;
      seen.add(itemCode.toLowerCase());
      const itemType = entry?.itemType === "EGS" || itemCode.startsWith("EG-") ? "EGS" : "GS1";

      const myMatch = myByCode.get(itemCode.toLowerCase()) || null;
      if (myMatch) {
        results.push({
          itemCode,
          itemType,
          label: entry?.label || "",
          foundInMyRequests: true,
          foundInCatalog: true,
          status: String(myMatch.status || "Unknown"),
          active: Boolean(myMatch.active),
          requestType: String(myMatch.requestTypeName || myMatch.requestType || ""),
          codeName: String(myMatch.codeNameAr || myMatch.codeName || ""),
          activeFrom: String(myMatch.activeFrom || ""),
          activeTo: String(myMatch.activeTo || ""),
        });
        continue;
      }

      // Fallback: inspect global published code catalog (/codetypes/:type/codes/:itemCode)
      let catalogItem = null;
      try {
        const catResp = await fetch(
          `${endpoints.apiUrl}/api/v1.0/codetypes/${itemType}/codes/${encodeURIComponent(itemCode)}`,
          { method: "GET", headers }
        );
        if (catResp.ok) {
          const catJson = await catResp.json().catch(() => null);
          if (catJson && (catJson.codeLookupValue || catJson.itemCode || catJson.codeID)) {
            catalogItem = catJson;
          }
        }
      } catch {
        // Ignore single lookup transient error
      }

      results.push({
        itemCode,
        itemType,
        label: entry?.label || "",
        foundInMyRequests: false,
        foundInCatalog: Boolean(catalogItem),
        status: catalogItem ? "CatalogOnly" : "NotFound",
        active: Boolean(catalogItem?.active),
        requestType: "",
        codeName: String(
          catalogItem?.codeNameSecondaryLang || catalogItem?.codeNamePrimaryLang || catalogItem?.codeName || ""
        ),
        activeFrom: String(catalogItem?.activeFrom || ""),
        activeTo: String(catalogItem?.activeTo || ""),
      });
    }

    return {
      success: true,
      environment: activeEnv,
      portalCodesUrl: `${endpoints.portalBase}/codeUsageRequests`,
      myTotalCount: myRequests.length,
      myApprovedCount: myRequests.filter(
        (r) => String(r?.status || "").toLowerCase() === "approved" && r?.active
      ).length,
      mySampleCodes: myRequests.slice(0, 50).map((r) => ({
        itemCode: String(r?.itemCode || ""),
        codeType: String(r?.codeTypeName || (String(r?.itemCode || "").startsWith("EG-") ? "EGS" : "GS1")),
        codeName: String(r?.codeNameAr || r?.codeName || ""),
        status: String(r?.status || ""),
        active: Boolean(r?.active),
        activeFrom: String(r?.activeFrom || ""),
        activeTo: String(r?.activeTo || ""),
      })),
      results,
    };
  }
);

export const salesArchiveEtaPdf = onCall(
  { region: "me-central1", cors: true, timeoutSeconds: 60, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const docId = String(data.docId || "").trim();
    if (!docId) {
      throw new HttpsError("invalid-argument", "docId is required.");
    }

    const db = getFirestore();
    const [invSnap, profileSnap, secretSnap] = await Promise.all([
      db.collection("sales_invoices").doc(docId).get(),
      db.collection("system_config").doc("company_profile").get(),
      db.collection("system_secrets").doc("eta_credentials").get(),
    ]);
    if (!invSnap.exists) {
      throw new HttpsError("not-found", `Invoice document ${docId} does not exist.`);
    }
    const invData = { id: invSnap.id, ...invSnap.data() };
    if (!invData.etaUuid) {
      throw new HttpsError(
        "failed-precondition",
        "Invoice has not been submitted to ETA yet (missing UUID)."
      );
    }

    const activeEnv =
      invData.etaEnvironment === "production"
        ? "production"
        : invData.etaEnvironment === "preprod"
          ? "preprod"
          : profileSnap.exists && profileSnap.data()?.etaEnvironment === "production"
            ? "production"
            : "preprod";
    const secretData = secretSnap.exists ? secretSnap.data() : {};
    const endpoints = ETA_ENDPOINTS[activeEnv];

    const tokenRes = await fetchEtaAccessToken(activeEnv, secretData);
    const headers = { Authorization: `Bearer ${tokenRes.access_token}` };

    // Refresh live ETA status first so Valid status is captured accurately on archived PDF
    let liveStatus = String(invData.etaStatus || "submitted").toLowerCase();
    try {
      const detResp = await fetch(
        `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(invData.etaUuid)}/details`,
        { method: "GET", headers }
      );
      if (detResp.ok) {
        const detJson = await detResp.json();
        const detStatus = String(detJson?.status || "").toLowerCase();
        if (detStatus) {
          liveStatus = detStatus;
          await invSnap.ref.update({
            etaStatus: liveStatus,
            etaPublicUrl: detJson?.publicUrl || invData.etaPublicUrl || null,
            etaPdfUrl: `${endpoints.apiUrl}/api/v1.0/documents/${encodeURIComponent(invData.etaUuid)}/pdf`,
            etaLastSyncedAt: new Date().toISOString(),
          });
        }
      }
    } catch {
      // Proceed with PDF fetch using known status
    }

    const archived = await fetchAndArchiveEtaPdf({
      db,
      endpoints,
      headers,
      docId,
      invData,
      activeEnv,
      effectiveEtaStatus: liveStatus,
      actor,
    });

    await db.collection("audit_logs").doc().set({
      action: "ETA_PDF_ARCHIVED",
      module: "sales",
      collectionName: "eta_pdf_archives",
      docId,
      performedBy: actor.effectiveUserName,
      performedById: actor.effectiveUserId,
      createdAt: FieldValue.serverTimestamp(),
      createdAtIso: archived.archivedAt,
      summary: `Archived permanent ETA PDF (${archived.fileName}, ${archived.sizeBytes} bytes, status: ${liveStatus}) for ${invData.docType} #${invData.serialNo}`,
    });

    return {
      success: true,
      environment: activeEnv,
      etaStatus: liveStatus,
      ...archived,
    };
  }
);

/**
 * Pure 6-point comparison helper for reconciling an ERP Tax Invoice (`etaDocument`)
 * against an existing Valid document fetched from ETA Portal (`GET /documents/{uuid}/raw`).
 *
 * Verifies:
 *   1. Serial number (`internalID`)
 *   2. Issuance date (`Africa/Cairo` calendar day)
 *   3. Client & branch (`receiver.id`, `type`, `branchID` / branch city when explicit)
 *   4. Products (`itemType`, `itemCode`, `quantity`, `unitType`)
 *   5. Prices (`unitValue.amountEGP`, `salesTotal`, `discount`, `netTotal`, `total`)
 *   6. Tax types added (`T1`/`T4`/etc., `subType`, `rate`, `amount`, and `taxTotals`)
 */

const AMOUNT_TOLERANCE = 0.05;
const QTY_TOLERANCE = 0.001;

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const digitsOnly = (v) => String(v || "").replace(/\D+/g, "");
const normText = (v) =>
  String(v || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

export function toCairoDateOnly(val) {
  const raw = String(val || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function extractPortalRawDocumentBody(portalRaw) {
  if (!portalRaw || typeof portalRaw !== "object") return null;
  let body = portalRaw.document || portalRaw.rawDocument || null;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }
  if (!body && (Array.isArray(portalRaw.invoiceLines) || portalRaw.internalID)) {
    body = portalRaw;
  }
  return body && typeof body === "object" ? body : null;
}

function summarizeLineTaxes(taxItems = []) {
  const map = new Map();
  (Array.isArray(taxItems) ? taxItems : []).forEach((t) => {
    if (!t) return;
    const taxType = String(t.taxType || "").trim().toUpperCase();
    const subType = String(t.subType || "").trim().toUpperCase();
    const rate = r2(t.rate || 0);
    const amount = Number(t.amount || 0);
    // Ignore explicit zero non-mandatory entries? Keep exact taxType+rate+subType key for strict matching
    const key = `${taxType}:${subType}:${rate}`;
    map.set(key, r2((map.get(key) || 0) + amount));
  });
  return map;
}

function summarizeDocTaxTotals(taxTotals = []) {
  const map = new Map();
  (Array.isArray(taxTotals) ? taxTotals : []).forEach((t) => {
    if (!t) return;
    const taxType = String(t.taxType || "").trim().toUpperCase();
    map.set(taxType, r2((map.get(taxType) || 0) + Number(t.amount || 0)));
  });
  return map;
}

function formatLineSummary(line = {}) {
  const code = line.itemCode || line.internalCode || line.description || "?";
  const qty = Number(line.quantity || 0);
  const unit = line.unitType || "";
  return `${code} × ${qty}${unit ? ` ${unit}` : ""}`;
}

function formatTaxesSummary(taxItems = []) {
  if (!Array.isArray(taxItems) || taxItems.length === 0) return "None";
  return taxItems
    .map((t) => `${t.taxType || ""}(${t.subType || ""}@${Number(t.rate || 0)}%)=${r2(t.amount)}`)
    .join(", ");
}

export function compareErpWithExternalEtaDoc(erpDoc = {}, portalRaw = {}, { invData = null } = {}) {
  const mismatches = [];
  const portalBody = extractPortalRawDocumentBody(portalRaw);

  const portalUuid = String(portalRaw?.uuid || "").trim();
  const portalLongId = String(portalRaw?.longId || "").trim();
  const portalSerial = String(portalBody?.internalID || portalRaw?.internalId || "").trim();
  const erpSerial = String(erpDoc?.internalID || invData?.serialNo || "").trim();

  // 1. Serial Number
  if (!portalSerial || portalSerial.toLowerCase() !== erpSerial.toLowerCase()) {
    mismatches.push({
      field: "serial",
      labelAr: "رقم المسلسل",
      labelEn: "Serial Number",
      erpValue: erpSerial || "—",
      portalValue: portalSerial || "—",
    });
  }

  // 2. Issuance Date (Africa/Cairo business day)
  const erpDate = toCairoDateOnly(invData?.invoiceDate || erpDoc?.dateTimeIssued);
  const portalDate = toCairoDateOnly(portalBody?.dateTimeIssued || portalRaw?.dateTimeIssued);
  if (!portalDate || !erpDate || erpDate !== portalDate) {
    mismatches.push({
      field: "date",
      labelAr: "تاريخ الإصدار",
      labelEn: "Issuance Date",
      erpValue: erpDate || "—",
      portalValue: portalDate || "—",
    });
  }

  // 3. Client & Branch
  const erpRec = erpDoc?.receiver || {};
  const portalRec = portalBody?.receiver || {};
  const erpRecType = String(erpRec.type || "B").trim().toUpperCase();
  const portalRecType = String(
    portalRec.type || (digitsOnly(portalRec.id || portalRaw?.receiverId) ? "B" : "P")
  )
    .trim()
    .toUpperCase();
  const erpTin = digitsOnly(erpRec.id);
  const portalTin = digitsOnly(portalRec.id || portalRaw?.receiverId);
  const erpRecName = normText(erpRec.name || invData?.clientName);
  const portalRecName = normText(portalRec.name || portalRaw?.receiverName);

  const erpBranchId = String(erpRec.address?.branchID ?? "").trim();
  const portalBranchId = String(portalRec.address?.branchID ?? "").trim();
  const erpBranchText = normText(
    invData?.modelSnapshot?.buyer?.branchName || invData?.branchName || ""
  );
  const portalAddrText = normText(
    [
      portalRec.address?.governate,
      portalRec.address?.regionCity,
      portalRec.address?.street,
      portalRec.name,
    ]
      .filter(Boolean)
      .join(" ")
  );
  const genericRegions = new Set(["", "cairo", "القاهرة", "egypt", "مصر", "n/a", "giza", "الجيزة"]);

  let clientBranchMismatchReason = "";
  if (erpRecType !== portalRecType) {
    clientBranchMismatchReason = `Type ${erpRecType} ≠ ${portalRecType}`;
  } else if (erpRecType === "B") {
    if (!portalTin || erpTin !== portalTin) {
      clientBranchMismatchReason = `TIN ${erpTin || "—"} ≠ ${portalTin || "—"}`;
    } else if (erpBranchId && portalBranchId && erpBranchId !== portalBranchId) {
      clientBranchMismatchReason = `Branch ID ${erpBranchId} ≠ ${portalBranchId}`;
    } else if (
      portalRec.address &&
      erpBranchText &&
      !genericRegions.has(erpBranchText) &&
      portalRec.address?.regionCity &&
      !genericRegions.has(normText(portalRec.address.regionCity)) &&
      !portalAddrText.includes(erpBranchText) &&
      !erpBranchText.includes(normText(portalRec.address.regionCity))
    ) {
      clientBranchMismatchReason = `Branch ${invData?.branchName || erpBranchText} ≠ ${portalRec.address.regionCity}`;
    }
  } else if (erpRecName && portalRecName && erpRecName !== portalRecName) {
    clientBranchMismatchReason = `Name ${erpRec.name} ≠ ${portalRec.name || portalRaw?.receiverName}`;
  }

  if (clientBranchMismatchReason) {
    mismatches.push({
      field: "client_branch",
      labelAr: "العميل / الفرع",
      labelEn: "Client / Branch",
      erpValue: `${erpRec.name || "—"}${erpTin ? ` (${erpTin})` : ""}${erpBranchText ? ` • ${erpBranchText}` : ""}`,
      portalValue: `${portalRec.name || portalRaw?.receiverName || "—"}${portalTin ? ` (${portalTin})` : ""}${portalRec.address?.regionCity ? ` • ${portalRec.address.regionCity}` : ""}`,
    });
  }

  // Cannot compare lines/prices/line taxes without raw document lines
  if (!portalBody || !Array.isArray(portalBody.invoiceLines)) {
    mismatches.push({
      field: "products",
      labelAr: "تفاصيل الأصناف والأسعار",
      labelEn: "Line Items & Pricing",
      erpValue: `${(erpDoc?.invoiceLines || []).length} lines • ${r2(erpDoc?.totalAmount)} EGP`,
      portalValue: "Raw document line details unavailable from ETA API",
    });
    return {
      isFullyAligned: false,
      status: "external_mismatch",
      mismatches,
      portalSummary: {
        uuid: portalUuid,
        longId: portalLongId,
        internalId: portalSerial,
        dateTimeIssued: portalBody?.dateTimeIssued || portalRaw?.dateTimeIssued || "",
        cairoDate: portalDate,
        receiverId: portalTin,
        receiverName: portalRec.name || portalRaw?.receiverName || "",
        netAmount: r2(portalRaw?.netAmount),
        totalAmount: r2(portalRaw?.total),
      },
    };
  }

  // 4, 5, 6. Match and Compare Products, Prices, and Tax Types
  const erpLines = Array.isArray(erpDoc?.invoiceLines) ? erpDoc.invoiceLines : [];
  const portalLines = Array.isArray(portalBody.invoiceLines) ? portalBody.invoiceLines : [];

  if (erpLines.length !== portalLines.length) {
    mismatches.push({
      field: "products",
      labelAr: "عدد وبنود الأصناف",
      labelEn: "Products / Line Count",
      erpValue: `${erpLines.length} lines (${erpLines.map(formatLineSummary).join(", ")})`,
      portalValue: `${portalLines.length} lines (${portalLines.map(formatLineSummary).join(", ")})`,
    });
  } else {
    const usedPortalIdx = new Set();
    let productsMismatch = null;
    let pricesMismatch = null;
    let taxesMismatch = null;

    for (let i = 0; i < erpLines.length; i += 1) {
      const eLine = erpLines[i] || {};
      const eCode = normText(eLine.itemCode);
      const eType = normText(eLine.itemType);

      let matchIdx = portalLines.findIndex(
        (pLine, idx) =>
          !usedPortalIdx.has(idx) &&
          normText(pLine?.itemCode) === eCode &&
          (!eType || !pLine?.itemType || normText(pLine?.itemType) === eType)
      );
      if (matchIdx === -1 && eLine.internalCode) {
        const eInt = normText(eLine.internalCode);
        matchIdx = portalLines.findIndex(
          (pLine, idx) => !usedPortalIdx.has(idx) && normText(pLine?.internalCode) === eInt
        );
      }

      if (matchIdx === -1) {
        productsMismatch = {
          field: "products",
          labelAr: "الأصناف والكميات",
          labelEn: "Products & Quantities",
          erpValue: formatLineSummary(eLine),
          portalValue: portalLines.map(formatLineSummary).join(" | "),
        };
        break;
      }
      usedPortalIdx.add(matchIdx);
      const pLine = portalLines[matchIdx] || {};

      // Quantity & UnitType check
      const eQty = Number(eLine.quantity || 0);
      const pQty = Number(pLine.quantity || 0);
      const eUnit = normText(eLine.unitType);
      const pUnit = normText(pLine.unitType);
      if (Math.abs(eQty - pQty) > QTY_TOLERANCE || (eUnit && pUnit && eUnit !== pUnit)) {
        productsMismatch = productsMismatch || {
          field: "products",
          labelAr: "الأصناف والكميات",
          labelEn: "Products & Quantities",
          erpValue: formatLineSummary(eLine),
          portalValue: formatLineSummary(pLine),
        };
      }

      // Prices check on line
      const eUnitPrice = r2(eLine.unitValue?.amountEGP);
      const pUnitPrice = r2(pLine.unitValue?.amountEGP);
      const eSales = r2(eLine.salesTotal);
      const pSales = r2(pLine.salesTotal);
      const eDisc = r2(eLine.discount?.amount);
      const pDisc = r2(pLine.discount?.amount);
      const eNet = r2(eLine.netTotal);
      const pNet = r2(pLine.netTotal);
      const eTot = r2(eLine.total);
      const pTot = r2(pLine.total);

      if (
        Math.abs(eUnitPrice - pUnitPrice) > AMOUNT_TOLERANCE ||
        Math.abs(eSales - pSales) > AMOUNT_TOLERANCE ||
        Math.abs(eDisc - pDisc) > AMOUNT_TOLERANCE ||
        Math.abs(eNet - pNet) > AMOUNT_TOLERANCE ||
        Math.abs(eTot - pTot) > AMOUNT_TOLERANCE
      ) {
        pricesMismatch = pricesMismatch || {
          field: "prices",
          labelAr: "الأسعار والخصومات",
          labelEn: "Prices & Amounts",
          erpValue: `${eLine.itemCode}: Unit ${eUnitPrice}, Net ${eNet}, Total ${eTot}`,
          portalValue: `${pLine.itemCode || ""}: Unit ${pUnitPrice}, Net ${pNet}, Total ${pTot}`,
        };
      }

      // Tax Types check on line
      const eTaxMap = summarizeLineTaxes(eLine.taxableItems);
      const pTaxMap = summarizeLineTaxes(pLine.taxableItems);
      const allKeys = new Set([...eTaxMap.keys(), ...pTaxMap.keys()]);
      for (const k of allKeys) {
        const eAmt = eTaxMap.get(k) ?? 0;
        const pAmt = pTaxMap.get(k) ?? 0;
        if (!eTaxMap.has(k) || !pTaxMap.has(k) || Math.abs(eAmt - pAmt) > AMOUNT_TOLERANCE) {
          taxesMismatch = taxesMismatch || {
            field: "taxes",
            labelAr: "أنواع ونسب الضرائب",
            labelEn: "Tax Types & Rates",
            erpValue: `${eLine.itemCode}: ${formatTaxesSummary(eLine.taxableItems)}`,
            portalValue: `${pLine.itemCode || ""}: ${formatTaxesSummary(pLine.taxableItems)}`,
          };
          break;
        }
      }
    }

    if (productsMismatch) mismatches.push(productsMismatch);
    if (pricesMismatch) mismatches.push(pricesMismatch);
    if (taxesMismatch) mismatches.push(taxesMismatch);
  }

  // Document-level Prices & Tax Totals cross-check
  const erpTotal = r2(erpDoc?.totalAmount);
  const portalTotal = r2(portalBody?.totalAmount ?? portalRaw?.total);
  const erpNet = r2(erpDoc?.netAmount);
  const portalNet = r2(portalBody?.netAmount ?? portalRaw?.netAmount);
  if (
    (Math.abs(erpTotal - portalTotal) > AMOUNT_TOLERANCE ||
      Math.abs(erpNet - portalNet) > AMOUNT_TOLERANCE) &&
    !mismatches.some((m) => m.field === "prices")
  ) {
    mismatches.push({
      field: "prices",
      labelAr: "إجمالي الفاتورة والصافي",
      labelEn: "Document Totals & Net",
      erpValue: `Net ${erpNet} • Total ${erpTotal} EGP`,
      portalValue: `Net ${portalNet} • Total ${portalTotal} EGP`,
    });
  }

  const eDocTaxMap = summarizeDocTaxTotals(erpDoc?.taxTotals);
  const pDocTaxMap = summarizeDocTaxTotals(portalBody?.taxTotals);
  const docTaxKeys = new Set([...eDocTaxMap.keys(), ...pDocTaxMap.keys()]);
  for (const k of docTaxKeys) {
    const eAmt = eDocTaxMap.get(k) ?? 0;
    const pAmt = pDocTaxMap.get(k) ?? 0;
    if (
      (!eDocTaxMap.has(k) || !pDocTaxMap.has(k) || Math.abs(eAmt - pAmt) > AMOUNT_TOLERANCE) &&
      !mismatches.some((m) => m.field === "taxes")
    ) {
      mismatches.push({
        field: "taxes",
        labelAr: "إجمالي الضرائب المضافة",
        labelEn: "Document Tax Totals",
        erpValue: Array.from(eDocTaxMap.entries()).map(([t, a]) => `${t}:${a}`).join(", ") || "None",
        portalValue: Array.from(pDocTaxMap.entries()).map(([t, a]) => `${t}:${a}`).join(", ") || "None",
      });
      break;
    }
  }

  return {
    isFullyAligned: mismatches.length === 0,
    status: mismatches.length === 0 ? "external_valid" : "external_mismatch",
    mismatches,
    portalSummary: {
      uuid: portalUuid,
      longId: portalLongId,
      internalId: portalSerial,
      dateTimeIssued: portalBody?.dateTimeIssued || portalRaw?.dateTimeIssued || "",
      cairoDate: portalDate,
      receiverId: portalTin,
      receiverName: portalRec.name || portalRaw?.receiverName || "",
      netAmount: portalNet,
      totalAmount: portalTotal,
    },
  };
}

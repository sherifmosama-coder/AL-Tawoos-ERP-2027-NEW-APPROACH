/**
 * Lazy-loaded Excel (.xlsx) Import / Export Utility backed by
 * `write-excel-file/universal` & `read-excel-file/universal`.
 * Replaces unmaintained/vulnerable `xlsx` and heavy `exceljs` while keeping
 * bundle size small via dynamic imports and pure in-memory `fflate` ZIP handling.
 */

function sanitizeSheetName(rawName, usedNames) {
  const cleaned =
    String(rawName || 'Sheet')
      .replace(/[\[\]:*?/\\]/g, '_')
      .trim()
      .slice(0, 31) || 'Sheet';
  let candidate = cleaned;
  let n = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${n}`;
    candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    n += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function toTypedCell(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return { value: null };
  }
  if (typeof rawVal === 'number') {
    return Number.isFinite(rawVal)
      ? { value: rawVal, type: Number }
      : { value: String(rawVal), type: String };
  }
  if (typeof rawVal === 'boolean') {
    return { value: rawVal, type: Boolean };
  }
  if (rawVal instanceof Date) {
    return Number.isNaN(rawVal.getTime())
      ? { value: null }
      : { value: rawVal, type: Date };
  }
  return { value: String(rawVal), type: String };
}

/**
 * Builds an .xlsx ArrayBuffer from `{ name, rows, rtl, colWidths }` definitions.
 */
export async function buildWorkbookBuffer(sheets = []) {
  const mod = await import('write-excel-file/universal');
  const writeXlsxFile = mod?.default || mod;
  const usedNames = new Set();

  const sheetEntries = (sheets.length > 0 ? sheets : [{ name: 'Sheet1', rows: [] }]).map(
    (sheetDef) => {
      const {
        name = 'Sheet',
        rows = [],
        rtl = false,
        colWidths = [],
      } = sheetDef || {};

      const safeName = sanitizeSheetName(name, usedNames);

      const headerOrder = [];
      const seenHeaders = new Set();
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        for (const key of Object.keys(row)) {
          if (!seenHeaders.has(key)) {
            seenHeaders.add(key);
            headerOrder.push(key);
          }
        }
      }

      if (headerOrder.length === 0) {
        return {
          sheet: safeName,
          data: [[{ value: null }]],
          ...(rtl ? { rightToLeft: true } : {}),
        };
      }

      const headerRow = headerOrder.map((header) => ({
        value: header,
        type: String,
        fontWeight: 'bold',
      }));

      const dataRows = rows
        .filter((row) => row && typeof row === 'object')
        .map((row) => headerOrder.map((header) => toTypedCell(row[header])));

      return {
        sheet: safeName,
        data: [headerRow, ...dataRows],
        ...(rtl ? { rightToLeft: true } : {}),
        columns: headerOrder.map((_, idx) => ({
          width: Number(colWidths[idx]) || 18,
        })),
      };
    }
  );

  return writeXlsxFile(sheetEntries).toArrayBuffer();
}

/**
 * Generates and downloads an `.xlsx` file in the browser.
 */
export async function exportSheetsToXlsx({ fileName, sheets = [] }) {
  const buffer = await buildWorkbookBuffer(sheets);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return buffer;
  }

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'export.xlsx';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return buffer;
}

/**
 * Reads an ArrayBuffer/Uint8Array/Blob `.xlsx` workbook into flat row objects
 * matching `XLSX.utils.sheet_to_json` conventions across all worksheets.
 */
export async function readXlsxBufferToRows(input) {
  const mod = await import('read-excel-file/universal');
  const readXlsxFile = mod?.default || mod;
  const parsedSheets = await readXlsxFile(input);

  const importedRows = [];
  for (const sheetObj of parsedSheets || []) {
    const matrix = Array.isArray(sheetObj?.data) ? sheetObj.data : [];
    if (matrix.length < 2) continue;

    const rawHeaderRow = Array.isArray(matrix[0]) ? matrix[0] : [];
    const headersByIdx = [];
    rawHeaderRow.forEach((cellVal, colIdx) => {
      const header = cellVal === null || cellVal === undefined ? '' : String(cellVal).trim();
      if (header) headersByIdx.push([colIdx, header]);
    });
    if (headersByIdx.length === 0) continue;

    for (let r = 1; r < matrix.length; r += 1) {
      const row = Array.isArray(matrix[r]) ? matrix[r] : [];
      const obj = {};
      let hasAnyValue = false;
      for (const [colIdx, header] of headersByIdx) {
        const val = row[colIdx];
        if (val !== null && val !== undefined && val !== '') {
          obj[header] = val instanceof Date ? val.toISOString() : val;
          hasAnyValue = true;
        }
      }
      if (hasAnyValue) {
        importedRows.push(obj);
      }
    }
  }

  return importedRows;
}

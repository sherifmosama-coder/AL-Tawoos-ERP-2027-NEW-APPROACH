/**
 * Lazy-loaded Excel (.xlsx) Import / Export Utility backed by `exceljs`.
 * Replaces unmaintained/vulnerable `xlsx` (SheetJS 0.18.x) and keeps the
 * main bundle small via dynamic `import('exceljs')`.
 */

async function loadExcelJs() {
  const mod = await import('exceljs');
  return mod?.default || mod;
}

function sanitizeSheetName(rawName, usedNames) {
  const cleaned = String(rawName || 'Sheet')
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

function normalizeCellValue(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (val instanceof Date) return val.toISOString();
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part?.text || '').join('');
    }
    if ('result' in val && val.result !== undefined) return val.result;
    if ('text' in val && val.text !== undefined) return val.text;
    if ('hyperlink' in val && val.text === undefined) return val.hyperlink;
  }
  return val;
}

/**
 * Builds an .xlsx buffer from `{ name, rows, rtl, colWidths }` definitions.
 */
export async function buildWorkbookBuffer(sheets = []) {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  const usedNames = new Set();

  for (const sheetDef of sheets) {
    const {
      name = 'Sheet',
      rows = [],
      rtl = false,
      colWidths = [],
    } = sheetDef || {};

    const safeName = sanitizeSheetName(name, usedNames);
    const ws = wb.addWorksheet(safeName, {
      ...(rtl ? { views: [{ rightToLeft: true }] } : {}),
    });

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

    if (headerOrder.length > 0) {
      ws.columns = headerOrder.map((header, idx) => ({
        header,
        key: header,
        width: Number(colWidths[idx]) || 18,
      }));

      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        ws.addRow(row);
      }
    }
  }

  return wb.xlsx.writeBuffer();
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
 * Reads an ArrayBuffer/Uint8Array `.xlsx` workbook into flat row objects
 * matching `XLSX.utils.sheet_to_json` conventions across all worksheets.
 */
export async function readXlsxBufferToRows(arrayBuffer) {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(arrayBuffer);

  const importedRows = [];
  wb.eachSheet((ws) => {
    const headerRow = ws.getRow(1);
    const headersByCol = new Map();
    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const header = String(normalizeCellValue(cell.value) || '').trim();
      if (header) headersByCol.set(colNumber, header);
    });

    if (headersByCol.size === 0) return;

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj = {};
      let hasAnyValue = false;
      for (const [colNumber, header] of headersByCol.entries()) {
        const val = normalizeCellValue(row.getCell(colNumber).value);
        if (val !== '' && val !== null && val !== undefined) {
          obj[header] = val;
          hasAnyValue = true;
        }
      }
      if (hasAnyValue) {
        importedRows.push(obj);
      }
    });
  });

  return importedRows;
}

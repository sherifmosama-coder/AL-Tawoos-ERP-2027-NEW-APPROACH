import { doc, getDoc } from 'firebase/firestore';

/**
 * Extracts the highest numeric suffix from existing records matching a prefix/pattern.
 * Never uses array `.length`, `Date.now()`, or `Math.random()`.
 */
export function getNextSequentialNumber(records = [], options = {}) {
  const {
    prefix = '',
    regex = null,
    field = 'id',
    fallbackBase = 0,
    minNumber = 0,
  } = options;

  let maxNum = Math.max(Number(fallbackBase) || 0, Number(minNumber) || 0);
  const matcher =
    regex ||
    (prefix
      ? new RegExp(`^${String(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`, 'i')
      : /(\d+)$/);

  for (const rec of records || []) {
    if (!rec) continue;
    const rawValues = [];
    if (typeof field === 'function') {
      rawValues.push(field(rec));
    } else if (Array.isArray(field)) {
      for (const f of field) rawValues.push(rec[f]);
    } else {
      rawValues.push(rec[field]);
      if (field !== 'id' && rec.id) rawValues.push(rec.id);
      if (field !== 'code' && rec.code) rawValues.push(rec.code);
    }

    for (const val of rawValues) {
      if (val === null || val === undefined || val === '') continue;
      const str = String(val).trim();
      const match = str.match(matcher);
      if (match && match[1]) {
        const parsed = parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxNum) {
          maxNum = parsed;
        }
      }
    }
  }

  return maxNum + 1;
}

/**
 * Formats a sequential ID with optional zero-padding (e.g., `formatSequentialId('VEH-', 7, 2)` -> `VEH-07`).
 */
export function formatSequentialId(prefix, number, pad = 0) {
  const safeNum = Math.max(1, Math.floor(Number(number) || 1));
  const numStr = pad > 0 ? String(safeNum).padStart(pad, '0') : String(safeNum);
  return `${prefix}${numStr}`;
}

/**
 * Convenience helper returning the next formatted sequential ID string.
 */
export function getNextSequentialId(records = [], options = {}) {
  const { prefix = '', pad = 0 } = options;
  const nextNum = getNextSequentialNumber(records, options);
  return formatSequentialId(prefix, nextNum, pad);
}

/**
 * Strict Firestore collision guard for create operations.
 * Throws a clear error if a document with the target ID already exists,
 * preventing `setDoc(..., { merge: true })` from silently overwriting existing records.
 */
export async function assertDocDoesNotExist(db, collectionName, docId, options = {}) {
  const { isAr = true, labelAr = 'السجل', labelEn = 'record' } = options;
  const cleanId = String(docId || '').trim();
  if (!cleanId) {
    throw new Error(isAr ? 'معرّف السجل غير صالح.' : 'Invalid record ID.');
  }
  const snap = await getDoc(doc(db, collectionName, cleanId));
  if (snap.exists()) {
    throw new Error(
      isAr
        ? `تعذر الحفظ: يوجد ${labelAr} مسجل بالفعل بالكود (${cleanId}). تم منع الاستبدال لحماية البيانات الحالية.`
        : `Save blocked: a ${labelEn} with code (${cleanId}) already exists. Overwrite prevented to protect existing data.`
    );
  }
}

import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

/**
 * Strips client Firestore FieldValue sentinels (e.g. `serverTimestamp()`) before sending over httpsCallable.
 */
function stripSentinels(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(stripSentinels);
  if (typeof val === 'object') {
    if (typeof val._methodName === 'string') {
      return new Date().toISOString();
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = stripSentinels(v);
    }
    return out;
  }
  return val;
}

/**
 * Executes an atomic batch of production floor Firestore mutations via `productionExecuteFloorOps`.
 */
export async function executeFloorOps({
  actionLabel = 'production_floor_ops',
  primaryDocId = null,
  ops = [],
  currentUser = null,
}) {
  if (!Array.isArray(ops) || ops.length === 0) {
    return { success: true, opCount: 0, createdIds: [] };
  }
  const fn = httpsCallable(functions, 'productionExecuteFloorOps');
  const res = await fn({
    actionLabel,
    primaryDocId,
    ops: ops.map((op) => ({
      ...op,
      ...(op.data !== undefined ? { data: stripSentinels(op.data) } : {}),
    })),
    currentUser: currentUser
      ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr }
      : null,
  });
  return res?.data || { success: true, opCount: ops.length, createdIds: [] };
}

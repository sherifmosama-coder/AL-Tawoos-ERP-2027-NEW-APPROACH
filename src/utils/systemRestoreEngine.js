/**
 * Automated System Restore (Time Machine) — Live Subscriptions, Diff Preview,
 * JSON Export, and Server-Side Cloud Function Execution (Phase 2C).
 *
 * All mutations (config save, snapshot capture, pin/delete/prune, rollback execution)
 * execute inside General-Admin-only Cloud Functions (`me-central1`).
 */

import { db, functions } from '../firebase.js';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import { APP_ARCHITECTURE } from '../config/appArchitecture.js';
import {
  DEFAULT_RESTORE_CONFIG,
  RESTORE_INTERNAL_COLLECTIONS,
  decompressEncodedPayloadToJson,
  joinPayloadChunks,
  resolveRestoreScopePlan,
  computeRestoreDiffPlan,
} from './systemRestoreScopeCatalog.js';

const SCHEDULER_DOC_REF = () => doc(db, 'system_restore_config', 'scheduler');
const POINTS_COLL_REF = () => collection(db, 'system_restore_points');
const BLOBS_COLL_NAME = 'system_restore_blobs';
const LOGS_COLL_REF = () => collection(db, 'system_restore_logs');

function getActorPayload(actor = {}) {
  if (!actor || typeof actor !== 'object') return null;
  return {
    id: actor.id || actor.uid || 'system',
    name: actor.name || '',
    nameAr: actor.nameAr || '',
  };
}

function assertGeneralAdmin(actor = {}) {
  if (!actor || (!actor.isGeneralAdmin && actor.role !== 'general_admin')) {
    throw new Error('Only the General Admin is authorized to execute System Restore operations.');
  }
}

// =========================================================================
// CONFIG & LIVE SUBSCRIPTIONS (READ-ONLY ON CLIENT)
// =========================================================================

export async function getRestoreSchedulerConfig() {
  const snap = await getDoc(SCHEDULER_DOC_REF());
  return snap.exists()
    ? { ...DEFAULT_RESTORE_CONFIG, ...snap.data() }
    : { ...DEFAULT_RESTORE_CONFIG };
}

export async function saveRestoreSchedulerConfig(partial = {}, actor = {}) {
  const saveFn = httpsCallable(functions, 'systemRestoreSaveConfig');
  const res = await saveFn({
    partial,
    currentUser: getActorPayload(actor),
  });
  return res.data?.config || { ...DEFAULT_RESTORE_CONFIG, ...partial };
}

export function subscribeRestoreSchedulerConfig(callback) {
  return onSnapshot(
    SCHEDULER_DOC_REF(),
    (snap) => {
      callback(
        snap.exists()
          ? { ...DEFAULT_RESTORE_CONFIG, ...snap.data() }
          : { ...DEFAULT_RESTORE_CONFIG }
      );
    },
    (err) => {
      console.warn('Restore config listener warning:', err.message);
      callback({ ...DEFAULT_RESTORE_CONFIG });
    }
  );
}

export function subscribeRestorePoints(callback) {
  const q = query(POINTS_COLL_REF(), orderBy('createdAtMs', 'desc'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      callback(list);
    },
    async () => {
      try {
        const snap = await getDocs(POINTS_COLL_REF());
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
        callback(list);
      } catch (e) {
        console.warn('Restore points listener warning:', e.message);
        callback([]);
      }
    }
  );
}

export function subscribeRestoreLogs(callback) {
  const q = query(LOGS_COLL_REF(), orderBy('executedAtMs', 'desc'), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => Number(b.executedAtMs || 0) - Number(a.executedAtMs || 0));
      callback(list);
    },
    () => callback([])
  );
}

// =========================================================================
// SNAPSHOT CREATION, PINNING, DELETION & PRUNING (VIA CLOUD FUNCTIONS)
// =========================================================================

export async function createRestorePoint({
  kind = 'manual',
  source = 'manual_admin',
  labelAr = '',
  labelEn = '',
  notes = '',
  pinned = false,
  actor = {},
  onProgress = null,
} = {}) {
  if (typeof onProgress === 'function') {
    onProgress({ stage: 'capturing', completed: 0, total: 1, currentCollection: 'all' });
  }
  const createFn = httpsCallable(functions, 'systemRestoreCreatePoint');
  const res = await createFn({
    kind,
    source,
    labelAr,
    labelEn,
    notes,
    pinned: Boolean(pinned),
    currentUser: getActorPayload(actor),
  });
  if (typeof onProgress === 'function') {
    onProgress({ stage: 'capturing', completed: 1, total: 1, currentCollection: 'done' });
  }
  return res.data?.manifest;
}

export async function togglePinRestorePoint(pointId, pinned, actor = {}) {
  const pinFn = httpsCallable(functions, 'systemRestoreTogglePin');
  await pinFn({
    pointId,
    pinned: Boolean(pinned),
    currentUser: getActorPayload(actor),
  });
}

export async function deleteRestorePoint(pointId, actor = {}) {
  const delFn = httpsCallable(functions, 'systemRestoreDeletePoint');
  const res = await delFn({
    pointId,
    currentUser: getActorPayload(actor),
  });
  return res.data;
}

export async function pruneExpiredRestorePoints() {
  const pruneFn = httpsCallable(functions, 'systemRestorePruneExpired');
  const res = await pruneFn({});
  return res.data || { deletedPoints: 0, deletedBlobs: 0 };
}

// =========================================================================
// BLOB LOADING, JSON EXPORT & DIFF PREVIEW (READ-ONLY ON CLIENT)
// =========================================================================

async function loadSnapshotCollectionDocs(collMeta) {
  if (!collMeta?.sha256) return [];
  const rootSnap = await getDoc(doc(db, BLOBS_COLL_NAME, collMeta.sha256));
  if (!rootSnap.exists()) {
    throw new Error(`Missing restore blob payload for hash ${collMeta.sha256}`);
  }
  const rootData = rootSnap.data() || {};
  const chunkCount = Math.max(1, Number(rootData.chunkCount || collMeta.chunkCount || 1));
  const encoding = rootData.encoding || collMeta.encoding || 'gzip+base64';

  const chunks = [rootData.payload || ''];
  if (chunkCount > 1) {
    const extraSnaps = await Promise.all(
      Array.from({ length: chunkCount - 1 }, (_, i) =>
        getDoc(doc(db, BLOBS_COLL_NAME, `${collMeta.sha256}__p${i + 1}`))
      )
    );
    extraSnaps.forEach((s, i) => {
      if (!s.exists()) {
        throw new Error(`Missing chunk #${i + 1} for blob ${collMeta.sha256}`);
      }
      chunks.push(s.data()?.payload || '');
    });
  }

  const encoded = joinPayloadChunks(chunks);
  const jsonStr = await decompressEncodedPayloadToJson(encoded, encoding);
  const parsed = JSON.parse(jsonStr);
  return Array.isArray(parsed) ? parsed : [];
}

export async function downloadRestorePointAsJson(pointId) {
  const pointSnap = await getDoc(doc(db, 'system_restore_points', pointId));
  if (!pointSnap.exists()) {
    throw new Error(`Restore point ${pointId} not found.`);
  }
  const pointMeta = { id: pointSnap.id, ...pointSnap.data() };
  const collNames = Object.keys(pointMeta.collections || {});
  const collectionsData = {};
  const collectionCounts = {};

  for (let i = 0; i < collNames.length; i += 6) {
    const slice = collNames.slice(i, i + 6);
    await Promise.all(
      slice.map(async (collName) => {
        const docsList = await loadSnapshotCollectionDocs(pointMeta.collections[collName]);
        collectionsData[collName] = docsList;
        collectionCounts[collName] = docsList.length;
      })
    );
  }

  const envelope = {
    _backupHeader: {
      app: 'Al-Tawoos FMCG ERP',
      version: APP_ARCHITECTURE.version || '3.8.0',
      backupDate: pointMeta.createdAt || new Date().toISOString(),
      exportedBy: pointMeta.createdByName || 'Automated System Restore',
      restorePointId: pointId,
      isPartialBackup: false,
      selectedCollections: collNames,
      totalCollections: collNames.length,
      totalDocuments: Object.values(collectionCounts).reduce((a, b) => a + b, 0),
      collectionCounts,
    },
    collections: collectionsData,
  };

  const jsonStr = JSON.stringify(envelope, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const dateCompact = String(pointMeta.localDateKey || 'snapshot');
  link.download = `al_tawoos_restore_point_${dateCompact}_${pointId}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function previewRestoreOperation({
  pointId,
  scopeType = 'system',
  moduleId = '',
  tabId = '',
  onProgress = null,
} = {}) {
  const scopePlan = resolveRestoreScopePlan({
    scopeType,
    moduleId,
    tabId,
    architecture: APP_ARCHITECTURE,
  });

  const pointSnap = await getDoc(doc(db, 'system_restore_points', pointId));
  if (!pointSnap.exists()) {
    throw new Error(`Restore point ${pointId} does not exist.`);
  }
  const pointMeta = { id: pointSnap.id, ...pointSnap.data() };

  const snapshotDocsByCollection = {};
  const liveDocsByCollection = {};
  const entries = scopePlan.entries || [];

  for (let i = 0; i < entries.length; i += 6) {
    const slice = entries.slice(i, i + 6);
    if (typeof onProgress === 'function') {
      onProgress({
        stage: 'diffing',
        completed: i,
        total: entries.length,
        currentCollection: slice[0]?.collection,
      });
    }

    await Promise.all(
      slice.map(async (entry) => {
        const coll = entry.collection;
        const collMeta = pointMeta.collections?.[coll];
        const [snapDocs, liveSnap] = await Promise.all([
          collMeta ? loadSnapshotCollectionDocs(collMeta) : Promise.resolve([]),
          getDocs(collection(db, coll)),
        ]);
        snapshotDocsByCollection[coll] = snapDocs;
        liveDocsByCollection[coll] = liveSnap.docs.map((d) => ({
          _docId: d.id,
          ...d.data(),
        }));
      })
    );
  }

  const diffPlan = computeRestoreDiffPlan({
    scopePlan,
    snapshotMeta: pointMeta,
    snapshotDocsByCollection,
    liveDocsByCollection,
  });

  return {
    pointMeta,
    scopePlan,
    diffPlan,
  };
}

// =========================================================================
// SERVER-SIDE RESTORE EXECUTION (VIA CLOUD FUNCTION)
// =========================================================================

export async function executeRestoreOperation({
  pointId,
  scopeType = 'system',
  moduleId = '',
  tabId = '',
  actor = {},
  createSafetyCheckpoint = true,
  onProgress = null,
} = {}) {
  assertGeneralAdmin(actor);

  const scopePlan = resolveRestoreScopePlan({
    scopeType,
    moduleId,
    tabId,
    architecture: APP_ARCHITECTURE,
  });

  const targetCollections = (scopePlan.entries || [])
    .map((e) => e.collection)
    .filter((c) => Boolean(c) && !RESTORE_INTERNAL_COLLECTIONS.includes(c));

  const recalculate = {
    recalcItemsStock:
      scopeType !== 'system' &&
      targetCollections.some((c) => c === 'stock_ledger' || c === 'items'),
    recalcSafesAndBanks:
      scopeType !== 'system' &&
      targetCollections.some(
        (c) =>
          c === 'cash_transactions' ||
          c === 'cash_safes' ||
          c === 'bank_transactions' ||
          c === 'corporate_banks'
      ),
  };

  if (typeof onProgress === 'function') {
    onProgress({
      stage: createSafetyCheckpoint ? 'safety_checkpoint' : 'writing',
      completed: 0,
      total: targetCollections.length || 1,
    });
  }

  const execFn = httpsCallable(functions, 'systemRestoreExecute');
  const res = await execFn({
    pointId,
    targetCollections,
    scopeType: scopePlan.scopeType,
    moduleId: scopePlan.moduleId || '',
    tabId: scopePlan.tabId || '',
    scopeLabelAr: scopePlan.scopeLabelAr || '',
    scopeLabelEn: scopePlan.scopeLabelEn || '',
    createSafetyCheckpoint,
    recalculate,
    currentUser: getActorPayload(actor),
  });

  if (typeof onProgress === 'function') {
    onProgress({
      stage: 'writing',
      completed: targetCollections.length || 1,
      total: targetCollections.length || 1,
    });
  }

  return {
    logEntry: res.data?.logEntry,
    safetyPoint: res.data?.safetyPoint,
    diffPlan: {
      totals: res.data?.totals || {},
      recalculate,
    },
  };
}

export { RESTORE_INTERNAL_COLLECTIONS };

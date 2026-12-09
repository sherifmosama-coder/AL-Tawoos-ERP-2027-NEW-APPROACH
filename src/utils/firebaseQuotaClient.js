/**
 * Client Service for Firebase Quota & Cloud Monitoring Telemetry
 * - Calls `systemGetFirebaseQuota` (me-central1) gated to General Admin
 * - Maintains a 30-minute local memory cache for instant hover feedback
 * - Supports explicit `forceRefresh` requests from the Details Modal
 */
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

export const CLIENT_QUOTA_TTL_MS = 30 * 60 * 1000;

let clientQuotaCache = null;
let inflightPromise = null;

export function getCachedFirebaseQuotaSnapshot() {
  return clientQuotaCache;
}

export function clearFirebaseQuotaCache() {
  clientQuotaCache = null;
}

export async function fetchFirebaseQuotaSnapshot({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (
    !forceRefresh &&
    clientQuotaCache &&
    clientQuotaCache.ok &&
    now - Number(clientQuotaCache._clientReceivedAtMs || 0) < CLIENT_QUOTA_TTL_MS
  ) {
    return clientQuotaCache;
  }

  if (inflightPromise && !forceRefresh) {
    return inflightPromise;
  }

  const run = async () => {
    const fn = httpsCallable(functions, 'systemGetFirebaseQuota');
    const result = await fn({ forceRefresh });
    const payload = {
      ...(result?.data || {}),
      _clientReceivedAtMs: Date.now(),
    };
    clientQuotaCache = payload;
    return payload;
  };

  const p = run().finally(() => {
    if (inflightPromise === p) inflightPromise = null;
  });

  if (!forceRefresh) {
    inflightPromise = p;
  }

  return p;
}

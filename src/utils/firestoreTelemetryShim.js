/**
 * Transparent Firestore Telemetry & Shared Listener Pool Shim
 * - Re-exports every symbol from 'firebase/firestore' unchanged.
 * - Pools identical onSnapshot subscriptions across mounts & tab switches (5m linger window)
 *   to dramatically cut repeated full-collection reads while keeping real-time deltas live.
 * - Records zero-cost active browser session attribution for Quota Monitor.
 */
import * as FirestoreSDK from 'firebase/firestore';
import { recordOneTimeRead } from './firebaseQuotaTelemetry.js';
import { pooledOnSnapshot } from './firestoreSubscriptionPool.js';

export * from 'firebase/firestore';

export function onSnapshot(target, ...restArgs) {
  return pooledOnSnapshot(FirestoreSDK, target, ...restArgs);
}

export async function getDocs(queryRef, ...rest) {
  const snap = await FirestoreSDK.getDocs(queryRef, ...rest);
  recordOneTimeRead(queryRef, snap, 'getDocs');
  return snap;
}

export async function getDoc(docRef, ...rest) {
  const snap = await FirestoreSDK.getDoc(docRef, ...rest);
  recordOneTimeRead(docRef, snap, 'getDoc');
  return snap;
}

export async function getCountFromServer(queryRef, ...rest) {
  const snap = await FirestoreSDK.getCountFromServer(queryRef, ...rest);
  recordOneTimeRead(queryRef, snap, 'getCountFromServer');
  return snap;
}

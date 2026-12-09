/**
 * Transparent Firestore Telemetry Shim (Zero-Cost Client Session Attribution)
 * Re-exports every symbol from 'firebase/firestore' unchanged while observing
 * onSnapshot, getDocs, getDoc, and getCountFromServer for active session breakdown.
 */
import * as FirestoreSDK from 'firebase/firestore';
import {
  createSessionListenerTracker,
  recordOneTimeRead,
} from './firebaseQuotaTelemetry';

export * from 'firebase/firestore';

export function onSnapshot(target, ...restArgs) {
  const tracker = createSessionListenerTracker(target);
  const patchedArgs = [...restArgs];

  try {
    if (typeof patchedArgs[0] === 'function') {
      const origNext = patchedArgs[0];
      patchedArgs[0] = (snap) => {
        tracker.onSnapshotEvent(snap);
        return origNext(snap);
      };
    } else if (patchedArgs[0] && typeof patchedArgs[0] === 'object') {
      if (typeof patchedArgs[0].next === 'function') {
        const origObserver = patchedArgs[0];
        patchedArgs[0] = {
          ...origObserver,
          next: (snap) => {
            tracker.onSnapshotEvent(snap);
            return origObserver.next(snap);
          },
        };
      } else if (typeof patchedArgs[1] === 'function') {
        // (target, options, onNext, ...)
        const origNext = patchedArgs[1];
        patchedArgs[1] = (snap) => {
          tracker.onSnapshotEvent(snap);
          return origNext(snap);
        };
      } else if (patchedArgs[1] && typeof patchedArgs[1] === 'object' && typeof patchedArgs[1].next === 'function') {
        // (target, options, observer)
        const origObserver = patchedArgs[1];
        patchedArgs[1] = {
          ...origObserver,
          next: (snap) => {
            tracker.onSnapshotEvent(snap);
            return origObserver.next(snap);
          },
        };
      }
    }
  } catch {
    // Fall through with original args if unexpected signature
  }

  const unsub = FirestoreSDK.onSnapshot(target, ...patchedArgs);
  return () => {
    try {
      tracker.close();
    } catch {
      // Ignore tracker close errors
    }
    if (typeof unsub === 'function') return unsub();
    return undefined;
  };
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

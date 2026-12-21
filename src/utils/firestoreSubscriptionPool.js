/**
 * Shared Reference-Counted Firestore Listener Pool with Tab-Switch Linger Window
 * -----------------------------------------------------------------------------
 * Reduces redundant full-collection Firestore reads caused by mounting/unmounting
 * ERP tabs and sibling components subscribing to identical collections/queries,
 * while keeping real-time live deltas flowing so ERP integrity stays 100% live.
 *
 * - Multiplexes identical CollectionReference, DocumentReference, and Query listeners
 *   using Firebase's official `queryEqual` / `refEqual` matchers.
 * - Retains an unreferenced listener quietly for `POOL_LINGER_MS` (5 min) after tab
 *   unmount so bouncing back between tabs replays the live snapshot with 0 new reads.
 * - Caps lingering entries at `MAX_LINGERING_ENTRIES` and clears cleanly on sign-out.
 */

import {
  createSessionListenerTracker,
  extractCollectionFromRef,
} from './firebaseQuotaTelemetry.js';

export const POOL_LINGER_MS = 5 * 60 * 1000; // 5 minutes keep-alive across quick tab switches
export const MAX_LINGERING_ENTRIES = 24;

const bucketsByPath = new Map();

function isSameTarget(a, b, { queryEqual, refEqual }) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.type !== b.type) return false;
  try {
    if (a.type === 'document' && typeof refEqual === 'function') {
      return refEqual(a, b);
    }
    if ((a.type === 'collection' || a.type === 'query') && typeof queryEqual === 'function') {
      return queryEqual(a, b);
    }
  } catch {
    return false;
  }
  return false;
}

function parseSimpleObserverArgs(restArgs = []) {
  // Pool only standard (target, onNext, onError?) or (target, { next, error }) forms.
  // Skip calls with SnapshotListenOptions objects so custom metadata-change flags keep raw semantics.
  if (typeof restArgs[0] === 'function') {
    return {
      poolable: true,
      onNext: restArgs[0],
      onError: typeof restArgs[1] === 'function' ? restArgs[1] : undefined,
    };
  }
  if (
    restArgs[0] &&
    typeof restArgs[0] === 'object' &&
    typeof restArgs[0].next === 'function'
  ) {
    return {
      poolable: true,
      onNext: (snap) => restArgs[0].next(snap),
      onError:
        typeof restArgs[0].error === 'function'
          ? (err) => restArgs[0].error(err)
          : undefined,
    };
  }
  return { poolable: false };
}

function destroyEntry(entry) {
  if (!entry || entry.destroyed) return;
  entry.destroyed = true;
  if (entry.lingerTimer) {
    clearTimeout(entry.lingerTimer);
    entry.lingerTimer = null;
  }
  const bucket = bucketsByPath.get(entry.bucketKey);
  if (bucket) {
    const idx = bucket.indexOf(entry);
    if (idx >= 0) bucket.splice(idx, 1);
    if (bucket.length === 0) bucketsByPath.delete(entry.bucketKey);
  }
  try {
    entry.tracker?.close();
  } catch {
    // Ignore telemetry cleanup failure
  }
  try {
    if (typeof entry.rawUnsub === 'function') {
      entry.rawUnsub();
    }
  } catch {
    // Ignore SDK unsub failure
  }
}

function evictExcessLingeringEntries() {
  const lingering = [];
  for (const list of bucketsByPath.values()) {
    for (const entry of list) {
      if (entry.subscribers.size === 0 && !entry.destroyed) {
        lingering.push(entry);
      }
    }
  }
  if (lingering.length <= MAX_LINGERING_ENTRIES) return;
  lingering.sort((a, b) => a.lingeringSinceMs - b.lingeringSinceMs);
  const toEvict = lingering.length - MAX_LINGERING_ENTRIES;
  for (let i = 0; i < toEvict; i += 1) {
    destroyEntry(lingering[i]);
  }
}

export function clearFirestoreSubscriptionPool() {
  const all = [];
  for (const list of bucketsByPath.values()) {
    all.push(...list);
  }
  all.forEach((entry) => destroyEntry(entry));
  bucketsByPath.clear();
}

export function getFirestorePoolStats() {
  let totalEntries = 0;
  let activeConsumers = 0;
  let lingeringEntries = 0;
  for (const list of bucketsByPath.values()) {
    for (const entry of list) {
      totalEntries += 1;
      activeConsumers += entry.subscribers.size;
      if (entry.subscribers.size === 0) lingeringEntries += 1;
    }
  }
  return { totalEntries, activeConsumers, lingeringEntries };
}

export function pooledOnSnapshot(sdk, target, ...restArgs) {
  const parsed = parseSimpleObserverArgs(restArgs);
  const isTargetPoolable =
    parsed.poolable &&
    target &&
    (target.type === 'document' || target.type === 'collection' || target.type === 'query');

  if (!isTargetPoolable) {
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
          const origObs = patchedArgs[0];
          patchedArgs[0] = {
            ...origObs,
            next: (snap) => {
              tracker.onSnapshotEvent(snap);
              return origObs.next(snap);
            },
          };
        } else if (typeof patchedArgs[1] === 'function') {
          const origNext = patchedArgs[1];
          patchedArgs[1] = (snap) => {
            tracker.onSnapshotEvent(snap);
            return origNext(snap);
          };
        } else if (
          patchedArgs[1] &&
          typeof patchedArgs[1] === 'object' &&
          typeof patchedArgs[1].next === 'function'
        ) {
          const origObs = patchedArgs[1];
          patchedArgs[1] = {
            ...origObs,
            next: (snap) => {
              tracker.onSnapshotEvent(snap);
              return origObs.next(snap);
            },
          };
        }
      }
    } catch {
      // Pass through cleanly on unexpected signature
    }
    const rawUnsub = sdk.onSnapshot(target, ...patchedArgs);
    return () => {
      try {
        tracker.close();
      } catch {
        // Ignore tracker cleanup failure
      }
      if (typeof rawUnsub === 'function') return rawUnsub();
      return undefined;
    };
  }

  const bucketKey = `${target.type}:${extractCollectionFromRef(target)}`;
  let bucket = bucketsByPath.get(bucketKey);
  if (!bucket) {
    bucket = [];
    bucketsByPath.set(bucketKey, bucket);
  }

  let entry = bucket.find(
    (item) => !item.destroyed && isSameTarget(item.target, target, sdk)
  );

  if (!entry) {
    const tracker = createSessionListenerTracker(target);
    entry = {
      bucketKey,
      target,
      tracker,
      subscribers: new Set(),
      hasSnapshot: false,
      latestSnapshot: null,
      lingerTimer: null,
      lingeringSinceMs: 0,
      destroyed: false,
      rawUnsub: null,
    };
    bucket.push(entry);

    entry.rawUnsub = sdk.onSnapshot(
      target,
      (snap) => {
        if (entry.destroyed) return;
        tracker.onSnapshotEvent(snap);
        entry.hasSnapshot = true;
        entry.latestSnapshot = snap;
        const subs = Array.from(entry.subscribers);
        subs.forEach((sub) => {
          if (sub.closed) return;
          try {
            sub.onNext(snap);
          } catch (cbErr) {
            console.error('[FirestorePool] Subscriber callback error:', cbErr);
          }
        });
      },
      (err) => {
        const subs = Array.from(entry.subscribers);
        destroyEntry(entry);
        subs.forEach((sub) => {
          if (!sub.closed && typeof sub.onError === 'function') {
            try {
              sub.onError(err);
            } catch {
              // Ignore error handler failure
            }
          }
        });
      }
    );
  } else {
    if (entry.lingerTimer) {
      clearTimeout(entry.lingerTimer);
      entry.lingerTimer = null;
      entry.lingeringSinceMs = 0;
    }
  }

  const subscriber = {
    closed: false,
    onNext: parsed.onNext,
    onError: parsed.onError,
  };
  entry.subscribers.add(subscriber);

  if (entry.hasSnapshot) {
    const cachedSnap = entry.latestSnapshot;
    queueMicrotask(() => {
      if (!subscriber.closed && !entry.destroyed) {
        try {
          subscriber.onNext(cachedSnap);
        } catch (cbErr) {
          console.error('[FirestorePool] Replay callback error:', cbErr);
        }
      }
    });
  }

  return () => {
    if (subscriber.closed) return;
    subscriber.closed = true;
    entry.subscribers.delete(subscriber);

    if (entry.subscribers.size === 0 && !entry.destroyed) {
      entry.lingeringSinceMs = Date.now();
      entry.lingerTimer = setTimeout(() => {
        if (!entry.destroyed && entry.subscribers.size === 0) {
          destroyEntry(entry);
        }
      }, POOL_LINGER_MS);
      evictExcessLingeringEntries();
    }
  };
}

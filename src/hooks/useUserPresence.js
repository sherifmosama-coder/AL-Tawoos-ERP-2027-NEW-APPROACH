import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { collection, doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { APP_ARCHITECTURE } from '../config/appArchitecture';
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_IDLE_MS,
  resolveTabLabels,
  buildOnlineTeammatesList,
} from '../utils/presenceUtils';

const SESSION_KEY_PREFIX = 'tawoos_presence_session_';

function getOrCreateSessionStartedMs(uid) {
  if (!uid || typeof window === 'undefined') return Date.now();
  try {
    const key = `${SESSION_KEY_PREFIX}${uid}`;
    const existing = Number(window.sessionStorage.getItem(key) || 0);
    if (Number.isFinite(existing) && existing > 0) {
      return existing;
    }
    const now = Date.now();
    window.sessionStorage.setItem(key, String(now));
    return now;
  } catch {
    return Date.now();
  }
}

function clearSessionStartedMs(uid) {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

/**
 * Tracks real-time presence of authenticated Firebase ERP users in `user_presence/{uid}`
 * and subscribes to active/idle teammates for HeaderPresencePill.
 */
export function useUserPresence({
  isAuthenticated = false,
  firebaseUser = null,
  authenticatedErpUser = null,
  activeTab = '',
  activeModule = '',
  isAr = true,
}) {
  const uid = isAuthenticated ? String(firebaseUser?.uid || '').trim() : '';
  const erpUserId = String(authenticatedErpUser?.id || '').trim();

  const [presenceDocs, setPresenceDocs] = useState([]);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());

  const lastInputMsRef = useRef(Date.now());
  const sessionStartRef = useRef(Date.now());
  const currentTabRef = useRef(activeTab);
  const currentModuleRef = useRef(activeModule);
  const userMetaRef = useRef({ authenticatedErpUser, firebaseUser, erpUserId });

  useEffect(() => {
    currentTabRef.current = activeTab;
    currentModuleRef.current = activeModule;
    userMetaRef.current = { authenticatedErpUser, firebaseUser, erpUserId };
  }, [activeTab, activeModule, authenticatedErpUser, firebaseUser, erpUserId]);

  const buildPayload = useCallback(
    (forcedStatus = null) => {
      const { authenticatedErpUser: erpUser, firebaseUser: fbUser, erpUserId: erpId } =
        userMetaRef.current;
      const now = Date.now();
      const tab = String(currentTabRef.current || '').slice(0, 120);
      const mod = String(currentModuleRef.current || '').slice(0, 120);
      const labels = resolveTabLabels(tab, mod, APP_ARCHITECTURE);

      let computedStatus = forcedStatus;
      if (!computedStatus) {
        const isHidden =
          typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const isIdle = now - lastInputMsRef.current >= PRESENCE_IDLE_MS;
        computedStatus = isHidden || isIdle ? 'idle' : 'active';
      }

      const rawName = String(erpUser?.name || fbUser?.displayName || fbUser?.email || erpId || 'User').slice(0, 140);
      const rawNameAr = String(erpUser?.nameAr || rawName).slice(0, 140);
      const rawPhoto = erpUser?.photoURL || erpUser?.avatar || fbUser?.photoURL || null;

      return {
        uid,
        erpUserId: String(erpId || '').slice(0, 140),
        name: rawName,
        nameAr: rawNameAr,
        role: String(erpUser?.role || 'standard').slice(0, 80),
        department: String(erpUser?.department || '').slice(0, 120),
        photoURL: typeof rawPhoto === 'string' ? rawPhoto.slice(0, 1800) : null,
        status: computedStatus,
        activeTab: tab,
        activeModule: mod,
        activeTabLabelAr: String(labels.ar || '').slice(0, 140),
        activeTabLabelEn: String(labels.en || '').slice(0, 140),
        sessionStartedMs: sessionStartRef.current,
        lastSeenMs: now,
        updatedAt: serverTimestamp(),
      };
    },
    [uid]
  );

  const writePresence = useCallback(
    async (forcedStatus = null) => {
      if (!uid) return;
      try {
        await setDoc(doc(db, 'user_presence', uid), buildPayload(forcedStatus), { merge: true });
      } catch (err) {
        // Presence failures must never interrupt ERP workflows
        console.debug('Presence update skipped:', err?.message);
      }
    },
    [uid, buildPayload]
  );

  const markOfflineNow = useCallback(async () => {
    if (!uid) return;
    try {
      await setDoc(doc(db, 'user_presence', uid), buildPayload('offline'), { merge: true });
    } catch (err) {
      console.debug('Presence sign-out offline update skipped:', err?.message);
    } finally {
      clearSessionStartedMs(uid);
    }
  }, [uid, buildPayload]);

  // 1. Subscribe to live `user_presence` collection & maintain 30s local clock tick
  useEffect(() => {
    if (!uid) {
      setPresenceDocs([]);
      return undefined;
    }

    const unsub = onSnapshot(
      collection(db, 'user_presence'),
      (snap) => {
        setPresenceDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setClockNowMs(Date.now());
      },
      (err) => {
        console.debug('Presence subscription note:', err?.message);
      }
    );

    const clockTimer = window.setInterval(() => {
      setClockNowMs(Date.now());
    }, 30 * 1000);

    return () => {
      unsub();
      window.clearInterval(clockTimer);
    };
  }, [uid]);

  // 2. Heartbeat, activity idle tracking, visibility, and unload offline best-effort
  useEffect(() => {
    if (!uid) return undefined;

    sessionStartRef.current = getOrCreateSessionStartedMs(uid);
    lastInputMsRef.current = Date.now();
    void writePresence('active');

    let throttleTimer = null;
    const recordActivity = () => {
      const wasIdle = Date.now() - lastInputMsRef.current >= PRESENCE_IDLE_MS;
      lastInputMsRef.current = Date.now();
      if (wasIdle) {
        void writePresence('active');
      } else if (!throttleTimer) {
        throttleTimer = window.setTimeout(() => {
          throttleTimer = null;
        }, 15 * 1000);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        lastInputMsRef.current = Date.now();
        void writePresence('active');
      } else {
        void writePresence('idle');
      }
    };

    const handlePageHide = () => {
      void writePresence('offline');
    };

    const heartbeatTimer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void writePresence();
      }
    }, PRESENCE_HEARTBEAT_MS);

    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    events.forEach((evt) => window.addEventListener(evt, recordActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      if (throttleTimer) window.clearTimeout(throttleTimer);
      window.clearInterval(heartbeatTimer);
      events.forEach((evt) => window.removeEventListener(evt, recordActivity));
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [uid, writePresence]);

  // 3. Immediate presence update on active module/tab navigation
  useEffect(() => {
    if (!uid) return;
    lastInputMsRef.current = Date.now();
    void writePresence('active');
  }, [uid, activeTab, activeModule, writePresence]);

  const onlineTeammates = useMemo(() => {
    if (!uid) return [];
    return buildOnlineTeammatesList(presenceDocs, {
      currentUid: uid,
      currentErpUserId: erpUserId,
      nowMs: clockNowMs,
      isAr,
    });
  }, [uid, presenceDocs, erpUserId, clockNowMs, isAr]);

  return { onlineTeammates, markOfflineNow };
}

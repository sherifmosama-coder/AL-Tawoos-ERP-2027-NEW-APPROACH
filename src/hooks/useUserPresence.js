import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { collection, doc, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { APP_ARCHITECTURE } from '../config/appArchitecture';
import {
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
 * Manual On-Demand Presence Hook for Al-Tawoos ERP
 * - Zero background heartbeats, zero automatic tab-switch writes, and zero continuous onSnapshot listeners.
 * - Updates self presence once on sign-in / sign-out, and queries `user_presence` on demand when the
 *   user clicks the Chevron down inside HeaderPresencePill.
 */
export function useUserPresence({
  isAuthenticated = false,
  firebaseUser = null,
  authenticatedErpUser = null,
  usersList = [],
  usersLoaded = false,
  activeTab = '',
  activeModule = '',
  isAr = true,
}) {
  const uid = isAuthenticated ? String(firebaseUser?.uid || '').trim() : '';
  const erpUserId = String(authenticatedErpUser?.id || '').trim();

  const profileSignature = useMemo(
    () =>
      [
        erpUserId,
        authenticatedErpUser?.name || '',
        authenticatedErpUser?.nameAr || '',
        authenticatedErpUser?.department || '',
        authenticatedErpUser?.role || '',
        authenticatedErpUser?.photoURL || authenticatedErpUser?.avatar || '',
      ].join('|'),
    [
      erpUserId,
      authenticatedErpUser?.name,
      authenticatedErpUser?.nameAr,
      authenticatedErpUser?.department,
      authenticatedErpUser?.role,
      authenticatedErpUser?.photoURL,
      authenticatedErpUser?.avatar,
    ]
  );

  const [presenceDocs, setPresenceDocs] = useState([]);
  const [presenceLoading, setPresenceLoading] = useState(false);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());

  const sessionStartRef = useRef(Date.now());
  const currentTabRef = useRef(activeTab);
  const currentModuleRef = useRef(activeModule);
  const userMetaRef = useRef({ authenticatedErpUser, firebaseUser, erpUserId });
  const lastWrittenProfileSigRef = useRef('');

  useEffect(() => {
    currentTabRef.current = activeTab;
    currentModuleRef.current = activeModule;
    userMetaRef.current = { authenticatedErpUser, firebaseUser, erpUserId };
  }, [activeTab, activeModule, authenticatedErpUser, firebaseUser, erpUserId]);

  const buildPayload = useCallback(
    (forcedStatus = 'active') => {
      const { authenticatedErpUser: erpUser, firebaseUser: fbUser, erpUserId: erpId } =
        userMetaRef.current;
      const now = Date.now();
      const tab = String(currentTabRef.current || '').slice(0, 120);
      const mod = String(currentModuleRef.current || '').slice(0, 120);
      const labels = resolveTabLabels(tab, mod, APP_ARCHITECTURE);

      const rawName = String(
        erpUser?.name || fbUser?.displayName || fbUser?.email || erpId || 'User'
      ).slice(0, 140);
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
        status: forcedStatus,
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
    async (forcedStatus = 'active') => {
      if (!uid) return;
      try {
        await setDoc(doc(db, 'user_presence', uid), buildPayload(forcedStatus), { merge: true });
      } catch (err) {
        console.debug('Presence update skipped:', err?.message);
      }
    },
    [uid, buildPayload]
  );

  const refreshPresenceNow = useCallback(async () => {
    if (!uid) return;
    setPresenceLoading(true);
    try {
      await writePresence('active');
      const snap = await getDocs(collection(db, 'user_presence'));
      setPresenceDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setClockNowMs(Date.now());
    } catch (err) {
      console.debug('On-demand presence refresh note:', err?.message);
    } finally {
      setPresenceLoading(false);
    }
  }, [uid, writePresence]);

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

  // Reset cached teammates on sign-out and write/re-sync self presence once live users record is loaded
  useEffect(() => {
    if (!uid) {
      setPresenceDocs([]);
      lastWrittenProfileSigRef.current = '';
      return;
    }
    sessionStartRef.current = getOrCreateSessionStartedMs(uid);
    if (!usersLoaded || !erpUserId) return;
    if (lastWrittenProfileSigRef.current === profileSignature) return;
    lastWrittenProfileSigRef.current = profileSignature;
    void writePresence('active');
  }, [uid, usersLoaded, erpUserId, profileSignature, writePresence]);

  const onlineTeammates = useMemo(() => {
    if (!uid) return [];
    return buildOnlineTeammatesList(presenceDocs, {
      currentUid: uid,
      currentErpUserId: erpUserId,
      usersList,
      nowMs: clockNowMs,
      isAr,
    });
  }, [presenceDocs, uid, erpUserId, usersList, clockNowMs, isAr]);

  return {
    onlineTeammates,
    presenceLoading,
    refreshPresenceNow,
    markOfflineNow,
  };
}

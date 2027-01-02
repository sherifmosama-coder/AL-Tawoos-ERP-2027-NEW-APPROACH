/**
 * Pure User Presence Helpers for Al-Tawoos ERP
 * Compatible with both browser hooks and Node.js verification tests.
 */

export const PRESENCE_HEARTBEAT_MS = 45 * 1000; // Legacy constant kept for test compatibility
export const PRESENCE_IDLE_MS = 10 * 60 * 1000;
export const PRESENCE_STALE_MS = 30 * 60 * 1000; // 30m check-in window when polled manually

const SPECIAL_TAB_LABELS = {
  landing: { ar: 'الشاشة الرئيسية', en: 'Home' },
  admin_panel: { ar: 'لوحة تحكم الإدارة', en: 'Admin Control Panel' },
  admin_control_panel: { ar: 'لوحة تحكم الإدارة', en: 'Admin Control Panel' },
  user_profile: { ar: 'الملف الشخصي', en: 'My Profile' },
  overview: { ar: 'الرئيسية', en: 'Dashboard' },
  home: { ar: 'الرئيسية', en: 'Home' },
};

export function resolveTabLabels(activeTab, activeModule, architecture = null) {
  const cleanTab = String(activeTab || '').trim();
  const cleanModule = String(activeModule || '').trim();

  if (cleanTab && SPECIAL_TAB_LABELS[cleanTab]) {
    return SPECIAL_TAB_LABELS[cleanTab];
  }

  const modules = architecture?.modules || {};
  const preferredMod = cleanModule && modules[cleanModule] ? modules[cleanModule] : null;
  if (preferredMod?.tabs?.[cleanTab]) {
    const t = preferredMod.tabs[cleanTab];
    return {
      ar: t.labelAr || cleanTab,
      en: t.labelEn || cleanTab,
    };
  }

  for (const mod of Object.values(modules)) {
    if (mod?.tabs?.[cleanTab]) {
      const t = mod.tabs[cleanTab];
      return {
        ar: t.labelAr || cleanTab,
        en: t.labelEn || cleanTab,
      };
    }
  }

  if (preferredMod) {
    return {
      ar: preferredMod.labelAr || cleanModule,
      en: preferredMod.labelEn || cleanModule,
    };
  }

  return {
    ar: cleanTab || 'الرئيسية',
    en: cleanTab || 'Main',
  };
}

export function formatSessionDuration(sessionStartedMs, nowMs = Date.now(), isAr = true) {
  const start = Number(sessionStartedMs || 0);
  if (!Number.isFinite(start) || start <= 0) {
    return isAr ? '<1 د' : '<1m';
  }
  const diffMs = Math.max(0, Number(nowMs) - start);
  const totalMins = Math.floor(diffMs / 60000);

  if (totalMins < 1) {
    return isAr ? '<1 د' : '<1m';
  }
  if (totalMins < 60) {
    return isAr ? `${totalMins} د` : `${totalMins}m`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (mins === 0) {
    return isAr ? `${hours} س` : `${hours}h`;
  }
  return isAr ? `${hours} س ${mins} د` : `${hours}h ${mins}m`;
}

export function evaluatePresenceRecord(docData, nowMs = Date.now()) {
  if (!docData || typeof docData !== 'object') return 'offline';
  const rawStatus = String(docData.status || 'offline').toLowerCase();
  if (rawStatus === 'offline') return 'offline';

  const lastSeenMs = Number(docData.lastSeenMs || 0);
  if (!Number.isFinite(lastSeenMs) || lastSeenMs <= 0) return 'offline';
  if (nowMs - lastSeenMs > PRESENCE_STALE_MS) return 'offline';

  return rawStatus === 'idle' ? 'idle' : 'active';
}

export function buildOnlineTeammatesList(
  presenceDocs = [],
  { currentUid = '', currentErpUserId = '', usersList = [], nowMs = Date.now(), isAr = true } = {}
) {
  const byKey = new Map();
  const usersById = new Map();

  (Array.isArray(usersList) ? usersList : []).forEach((u) => {
    const id = String(u?.id || '').trim();
    if (id) usersById.set(id, u);
  });

  (Array.isArray(presenceDocs) ? presenceDocs : []).forEach((docData) => {
    if (!docData) return;
    const uid = String(docData.uid || docData.id || '').trim();
    const erpUserId = String(docData.erpUserId || '').trim();
    if (!uid && !erpUserId) return;

    if (currentUid && uid === String(currentUid).trim()) return;
    if (currentErpUserId && erpUserId && erpUserId === String(currentErpUserId).trim()) return;

    const effectiveStatus = evaluatePresenceRecord(docData, nowMs);
    if (effectiveStatus === 'offline') return;

    const liveUser = erpUserId ? usersById.get(erpUserId) || null : null;
    if (liveUser && (liveUser.status === 'inactive' || liveUser.isActive === false)) return;

    const dedupeKey = erpUserId || uid;
    const prev = byKey.get(dedupeKey);
    const curLastSeen = Number(docData.lastSeenMs || 0);
    if (prev && Number(prev.lastSeenMs || 0) >= curLastSeen) return;

    const resolvedName = liveUser?.name || docData.name || '';
    const resolvedNameAr = liveUser?.nameAr || docData.nameAr || '';
    const resolvedDepartment = liveUser?.department || docData.department || '';
    const resolvedRole = liveUser?.role || docData.role || '';
    const resolvedAvatar = liveUser?.photoURL || liveUser?.avatar || docData.photoURL || null;

    const displayName = isAr
      ? resolvedNameAr || resolvedName || 'مستخدم'
      : resolvedName || resolvedNameAr || 'User';

    const roleLabel =
      resolvedDepartment ||
      (resolvedRole === 'general_admin'
        ? isAr
          ? 'الإدارة العامة'
          : 'General Admin'
        : isAr
          ? 'عضو فريق العمل'
          : 'Staff Member');

    const activityLabel = isAr
      ? docData.activeTabLabelAr || docData.activeTab || 'الرئيسية'
      : docData.activeTabLabelEn || docData.activeTab || 'Main';

    byKey.set(dedupeKey, {
      id: erpUserId || uid,
      uid,
      erpUserId,
      name: displayName,
      nameAr: resolvedNameAr || displayName,
      role: roleLabel,
      department: resolvedDepartment,
      avatar: resolvedAvatar,
      photoURL: resolvedAvatar,
      status: effectiveStatus,
      sessionDuration: formatSessionDuration(docData.sessionStartedMs, nowMs, isAr),
      currentActivity: activityLabel,
      activeTab: docData.activeTab || '',
      lastSeenMs: curLastSeen,
    });
  });

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'active' ? -1 : 1;
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

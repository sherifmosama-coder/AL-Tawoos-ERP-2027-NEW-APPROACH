import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import PeacockLoader from './PeacockLoader';
import HairlineEmptyState from './HairlineEmptyState';
import CopyableCode from './CopyableCode';
import FolderTabs from './FolderTabs';
import CustomEventBuilderModal, { CustomEventSyntaxGuide } from './CustomEventBuilderModal';
import {
  collection,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Smartphone,
  Laptop,
  CheckCircle2,
  AlertTriangle,
  Send,
  RefreshCw,
  Shield,
  Volume2,
  Vibrate,
  Sliders,
  Radio,
  Database,
  ClipboardCheck,
  Building2,
  Users,
  Save,
  X,
  Search,
  Unlink,
  Trash2,
  Terminal,
  Clock,
  Activity,
  Bell,
  Plus,
  BookOpen,
  Edit3,
  Play,
  Zap,
  Radar,
} from 'lucide-react';
import {
  WORKFLOW_MODULE_GROUPS,
  WORKFLOW_EVENT_CATALOG,
  resolveTargetUsers,
} from '../utils/routingEngine';
import {
  isFcmConfigured,
  getCurrentFcmToken,
  getFcmClientDiagnostics,
  requestFcmPushPermission,
  syncFcmUserDevice,
  revokeUserFcmToken,
  unlinkCurrentFcmDevice,
  sendFcmPushViaServer,
  runNotificationCleanupViaServer,
  FIREBASE_VAPID_KEY,
  detectClientDeviceType,
} from '../utils/fcmPushEngine';
import {
  playNotificationSound,
  createActionRequired,
  reconcilePendingActions,
  resolveModuleAndTab,
} from '../utils/notificationEngine';
import { useNotification } from '../context/NotificationContext';

const TEST_TARGET_TABS = [
  { id: 'landing', module: 'landing', labelAr: 'الرئيسية', labelEn: 'Home' },
  { id: 'orders', module: 'purchases', labelAr: 'أوامر الشراء (PO)', labelEn: 'Purchase Orders (PO)' },
  { id: 'receipts', module: 'purchases', labelAr: 'أذون الاستلام (GRN)', labelEn: 'Goods Receipts (GRN)' },
  { id: 'transfers', module: 'purchases', labelAr: 'التحويلات المخزنية (TRN)', labelEn: 'Stock Transfers (TRN)' },
  { id: 'fg_inward', module: 'production', labelAr: 'استلام المنتج التام', labelEn: 'FG Inward' },
  { id: 'work_orders', module: 'production', labelAr: 'أوامر التشغيل', labelEn: 'Work Orders' },
  { id: 'fg_balances', module: 'production', labelAr: 'أرصدة المنتج التام', labelEn: 'FG Balances' },
  { id: 'sales_orders', module: 'sales', labelAr: 'أوامر البيع', labelEn: 'Sales Orders' },
  { id: 'cash_safes', module: 'finance', labelAr: 'الخزينة النقدية', labelEn: 'Cash Safes' },
  { id: 'banks', module: 'finance', labelAr: 'الحسابات البنكية', labelEn: 'Bank Accounts' },
  { id: 'custodies', module: 'finance', labelAr: 'العهد والسلف', labelEn: 'Custodies & Advances' },
  { id: 'employees', module: 'master_data', labelAr: 'الموظفين', labelEn: 'Employees' },
  { id: 'admin_panel', module: 'landing', labelAr: 'لوحة الإدارة', labelEn: 'Admin Panel' },
];

const CORE_ROLES = [
  'general_admin',
  'finished_goods_custodian',
  'purchasing_manager',
  'warehouse_keeper',
  'storekeeper',
  'finance_manager',
  'sales_manager',
  'production_manager',
  'hr_manager',
];

function truncateToken(token) {
  const s = String(token || '');
  if (s.length <= 20) return s;
  return `${s.slice(0, 12)}…${s.slice(-6)}`;
}

function getUserFcmDevices(user) {
  if (!user) return [];
  const rawDevices = Array.isArray(user.fcmDevices) ? user.fcmDevices : [];
  const rawTokens = Array.isArray(user.fcmTokens) ? user.fcmTokens : [];
  const seen = new Set();
  const normalized = [];

  for (const dev of rawDevices) {
    if (!dev || !dev.token) continue;
    const tok = String(dev.token).trim();
    if (!tok || seen.has(tok)) continue;
    seen.add(tok);
    normalized.push({
      token: tok,
      deviceType: dev.deviceType || user.deviceType || 'Web',
      browser: dev.browser || '',
      lastActive: dev.lastActive || user.deviceLastActive || null,
    });
  }

  for (const tokRaw of rawTokens) {
    const tok = String(tokRaw || '').trim();
    if (!tok || seen.has(tok)) continue;
    seen.add(tok);
    normalized.push({
      token: tok,
      deviceType: user.deviceType || 'Web',
      browser: '',
      lastActive: user.deviceLastActive || null,
    });
  }

  return normalized;
}

function getLatestDeviceActive(user, devices) {
  const timestamps = [
    ...(devices || []).map((d) => d.lastActive).filter(Boolean),
    user?.deviceLastActive || null,
  ]
    .filter(Boolean)
    .map((val) => {
      const ms = new Date(val).getTime();
      return Number.isNaN(ms) ? 0 : ms;
    })
    .filter((ms) => ms > 0);
  if (timestamps.length === 0) return null;
  return new Date(Math.max(...timestamps));
}

function formatTimestampValue(val, isAr) {
  if (!val) return isAr ? 'لم يتم بعد' : 'Never';
  let dateObj = null;
  if (typeof val?.toDate === 'function') {
    dateObj = val.toDate();
  } else if (typeof val?.seconds === 'number') {
    dateObj = new Date(val.seconds * 1000);
  } else {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) dateObj = parsed;
  }
  if (!dateObj) return isAr ? 'لم يتم بعد' : 'Never';
  return dateObj.toLocaleString(isAr ? 'ar-EG' : 'en-GB', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function NotificationControlCenter({ currentUser, onOpenSsot = null }) {
  const { showAlert, showConfirm } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );

  // Active sub-tab
  const [activeTab, setActiveTab] = useState('devices'); // 'devices' | 'routing' | 'policies' | 'console'

  // Live Firestore collections & config
  const [usersList, setUsersList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [employeesList, setEmployeesList] = useState([]);
  const [permsConfig, setPermsConfig] = useState({ departmentOverrides: {}, userOverrides: {} });
  const [eventRoutingOverrides, setEventRoutingOverrides] = useState({});
  const [customEvents, setCustomEvents] = useState([]);
  const [isEventBuilderOpen, setIsEventBuilderOpen] = useState(false);
  const [editingCustomEvent, setEditingCustomEvent] = useState(null);
  const [builderAutoDryRun, setBuilderAutoDryRun] = useState(false);
  const [showRoutingGuide, setShowRoutingGuide] = useState(false);
  const [generalConfig, setGeneralConfig] = useState({
    soundEnabled: true,
    vibrationEnabled: true,
    pushGatewayActive: true,
    actionAutoExpireHours: 48,
    notificationRetentionDays: 30,
    lastCleanupAt: null,
    lastCleanupDeletedNotifications: null,
    lastCleanupMarkedOverdue: null,
  });

  // Live client diagnostics & current device state
  const [currentFcmToken, setCurrentFcmToken] = useState(null);
  const [diagnostics, setDiagnostics] = useState({
    supported: typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator,
    vapidConfigured: isFcmConfigured(),
    permission: typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
    swState: 'unregistered',
    swScriptUrl: '',
    deviceType: detectClientDeviceType(),
    isIosNonPwa: detectClientDeviceType() === 'iOS Safari',
  });
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [subscribeMessage, setSubscribeMessage] = useState(null);
  const [revokingKey, setRevokingKey] = useState('');

  // Devices table filters
  const [deviceSearch, setDeviceSearch] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('all'); // 'all' | 'connected' | 'unlinked'

  // Reconciliation & cleanup
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);
  const [isRunningCleanup, setIsRunningCleanup] = useState(false);
  const [cleanupResult, setCleanupResult] = useState(null);

  // Policies save
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [configSaveSuccess, setConfigSaveSuccess] = useState(false);

  // Routing Matrix state
  const [routingModuleFilter, setRoutingModuleFilter] = useState('dispatch');
  const [routingSearch, setRoutingSearch] = useState('');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [routingSaveSuccess, setRoutingSaveSuccess] = useState(false);

  // Test Console state
  const [isSending, setIsSending] = useState(false);
  const [lastResponse, setLastResponse] = useState(null);
  const [targetMode, setTargetMode] = useState('user'); // 'user' | 'role' | 'broadcast'
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState('general_admin');
  const [customTitleAr, setCustomTitleAr] = useState('إجراء واعتماد مطلوب | الطاووس ERP');
  const [customTitleEn, setCustomTitleEn] = useState('Action Required | Tawoos ERP');
  const [customMessageAr, setCustomMessageAr] = useState('مطلوب فحص واستلام باليتات منتج تام: TRN-2026-TEST');
  const [customMessageEn, setCustomMessageEn] = useState('FG Inward pallet receipt verification required: TRN-2026-TEST');
  const [customTargetTab, setCustomTargetTab] = useState('fg_inward');
  const [notificationPreset, setNotificationPreset] = useState('fg_inward');

  const refreshDiagnostics = useCallback(async () => {
    try {
      const info = await getFcmClientDiagnostics();
      setDiagnostics(info);
    } catch (_) {}
  }, []);

  useEffect(() => {
    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setUsersList(list);
      setSelectedUserId((prev) => {
        if (prev && list.some((u) => u.id === prev)) return prev;
        const withDevice = list.find((u) => getUserFcmDevices(u).length > 0);
        const currentInList = list.find((u) => u.id === currentUser?.id);
        return withDevice?.id || currentInList?.id || list[0]?.id || '';
      });
    });

    const unsubConfig = onSnapshot(doc(db, 'system_config', 'notifications_config'), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        setGeneralConfig((prev) => ({
          ...prev,
          soundEnabled: data.soundEnabled !== false,
          vibrationEnabled: data.vibrationEnabled !== false,
          pushGatewayActive: data.pushGatewayActive !== false,
          actionAutoExpireHours: Number(data.actionAutoExpireHours) || 48,
          notificationRetentionDays: Number(data.notificationRetentionDays) || 30,
          lastCleanupAt: data.lastCleanupAt || null,
          lastCleanupDeletedNotifications:
            data.lastCleanupDeletedNotifications ?? null,
          lastCleanupMarkedOverdue: data.lastCleanupMarkedOverdue ?? null,
        }));
        if (data.eventRoutingOverrides && typeof data.eventRoutingOverrides === 'object') {
          setEventRoutingOverrides(data.eventRoutingOverrides);
        }
        if (Array.isArray(data.customEvents)) {
          setCustomEvents(data.customEvents);
        } else {
          setCustomEvents([]);
        }
      }
    });

    const unsubDepts = onSnapshot(collection(db, 'departments'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
      setDepartmentsList(list);
    });

    const unsubEmps = onSnapshot(collection(db, 'employees'), (snap) => {
      setEmployeesList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubPerms = onSnapshot(doc(db, 'system_config', 'permissions'), (snap) => {
      if (snap.exists()) {
        setPermsConfig({
          departmentOverrides: snap.data().departmentOverrides || {},
          userOverrides: snap.data().userOverrides || {},
        });
      }
    });

    refreshDiagnostics();
    getCurrentFcmToken().then((token) => {
      if (token) setCurrentFcmToken(token);
      refreshDiagnostics();
    });

    return () => {
      unsubUsers();
      unsubConfig();
      unsubDepts();
      unsubEmps();
      unsubPerms();
    };
  }, [currentUser?.id, refreshDiagnostics]);

  // Derived metrics
  const totalRegisteredDevices = useMemo(
    () => usersList.reduce((acc, u) => acc + getUserFcmDevices(u).length, 0),
    [usersList]
  );

  const usersWithFcmCount = useMemo(
    () => usersList.filter((u) => getUserFcmDevices(u).length > 0).length,
    [usersList]
  );

  const filteredUsers = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    return usersList.filter((u) => {
      const count = getUserFcmDevices(u).length;
      if (deviceFilter === 'connected' && count === 0) return false;
      if (deviceFilter === 'unlinked' && count > 0) return false;
      if (!q) return true;
      const hay = `${u.name || ''} ${u.nameAr || ''} ${u.role || ''} ${u.email || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [usersList, deviceSearch, deviceFilter]);

  const availableRoles = useMemo(() => {
    const roleSet = new Set(CORE_ROLES);
    usersList.forEach((u) => {
      if (u?.role && String(u.role).trim()) roleSet.add(String(u.role).trim());
    });
    return Array.from(roleSet).sort((a, b) => a.localeCompare(b));
  }, [usersList]);

  const mergedEventCatalog = useMemo(
    () => [
      ...WORKFLOW_EVENT_CATALOG,
      ...customEvents.map((ce) => ({
        ...ce,
        isCustom: true,
        requiredPermission: ce.targetTab ? { tabId: ce.targetTab, actionKey: null } : null,
      })),
    ],
    [customEvents]
  );

  const filteredEvents = useMemo(() => {
    const q = routingSearch.trim().toLowerCase();
    return mergedEventCatalog.filter((ev) => {
      if (q) {
        const hay = `${ev.key} ${ev.labelAr || ''} ${ev.labelEn || ''} ${ev.module || ''} ${ev.collection || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return ev.module === routingModuleFilter;
    });
  }, [mergedEventCatalog, routingSearch, routingModuleFilter]);

  const fcmReady = isFcmConfigured();
  const gatewayActive = generalConfig.pushGatewayActive !== false;

  // Gateway combined status
  const gatewayBadge = !fcmReady
    ? { label: isAr ? 'مفتاح مفقود' : 'Missing Key', cls: 'bg-rose-100 text-rose-800 border-rose-200' }
    : !gatewayActive
    ? { label: isAr ? 'متوقف بالسياسة' : 'Paused', cls: 'bg-amber-100 text-amber-800 border-amber-200' }
    : { label: isAr ? 'نشط' : 'Active', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };

  const permissionBadge = useMemo(() => {
    switch (diagnostics.permission) {
      case 'granted':
        return { label: isAr ? 'مسموح' : 'Granted', cls: 'bg-emerald-100 text-emerald-800' };
      case 'denied':
        return { label: isAr ? 'محظور' : 'Denied', cls: 'bg-rose-100 text-rose-800' };
      case 'unsupported':
        return { label: isAr ? 'غير مدعوم' : 'Unsupported', cls: 'bg-slate-200 text-slate-600' };
      default:
        return { label: isAr ? 'معلق' : 'Pending', cls: 'bg-amber-100 text-amber-800' };
    }
  }, [diagnostics.permission, isAr]);

  const swStatusLabel = useMemo(() => {
    switch (diagnostics.swState) {
      case 'active':
        return { label: isAr ? 'نشط' : 'Active', cls: 'text-emerald-700' };
      case 'waiting':
        return { label: isAr ? 'بالانتظار' : 'Waiting', cls: 'text-amber-700' };
      case 'installing':
        return { label: isAr ? 'جاري التثبيت' : 'Installing', cls: 'text-blue-700' };
      case 'unsupported':
        return { label: isAr ? 'غير مدعوم' : 'Unsupported', cls: 'text-slate-500' };
      default:
        return { label: isAr ? 'غير مسجل' : 'Unregistered', cls: 'text-rose-600' };
    }
  }, [diagnostics.swState, isAr]);

  // Handlers: Current device Link / Refresh / Unlink
  const handleLinkCurrentDevice = async () => {
    setIsSubscribing(true);
    setSubscribeMessage(null);
    try {
      const permRes = await requestFcmPushPermission(currentUser);
      await refreshDiagnostics();

      if (permRes?.permission !== 'granted') {
        setSubscribeMessage({
          type: 'error',
          text: isAr
            ? 'تعذر الحصول على إذن الإشعارات. فعّل الإذن أو ثبّت التطبيق على الشاشة الرئيسية.'
            : 'Notification permission not granted. Allow in browser settings or install as PWA.',
        });
        return;
      }

      const syncRes = await syncFcmUserDevice(currentUser);
      const token = syncRes?.token || permRes?.token || null;
      if (token) {
        setCurrentFcmToken(token);
        await refreshDiagnostics();
        setSubscribeMessage({
          type: 'success',
          text: isAr
            ? `تم ربط الجهاز بنجاح (${syncRes?.devicesCount || 1})`
            : `Device linked (${syncRes?.devicesCount || 1})`,
        });
        playNotificationSound();
      } else {
        setSubscribeMessage({
          type: 'error',
          text: isAr
            ? 'تعذر توليد توكن FCM. تحقق من حالة Service Worker.'
            : 'Could not acquire FCM token. Check Service Worker status.',
        });
      }
    } catch (e) {
      setSubscribeMessage({ type: 'error', text: e.message });
    } finally {
      setIsSubscribing(false);
      setTimeout(() => setSubscribeMessage(null), 5000);
    }
  };

  const handleUnlinkCurrentDevice = async () => {
    const confirmed = await showConfirm({
      title: isAr ? 'فك ربط هذا الجهاز' : 'Unlink This Device',
      message: isAr
        ? 'سيتم حذف توكن FCM لهذا المتصفح وإيقاف استقبال الإشعارات عليه حتى إعادة الربط.'
        : 'This browser FCM token will be deleted and push alerts will stop here until re-linked.',
      confirmText: isAr ? 'فك الربط' : 'Unlink',
      variant: 'danger',
    });
    if (!confirmed) return;

    setIsUnlinking(true);
    setSubscribeMessage(null);
    try {
      await unlinkCurrentFcmDevice(currentUser);
      setCurrentFcmToken(null);
      await refreshDiagnostics();
      setSubscribeMessage({
        type: 'success',
        text: isAr ? 'تم فك ربط هذا الجهاز' : 'Device unlinked',
      });
    } catch (e) {
      setSubscribeMessage({ type: 'error', text: e.message });
    } finally {
      setIsUnlinking(false);
      setTimeout(() => setSubscribeMessage(null), 5000);
    }
  };

  const handleRevokeDevice = async (user, dev) => {
    const confirmed = await showConfirm({
      title: isAr ? 'إلغاء توكن الجهاز' : 'Revoke Device Token',
      message: isAr
        ? `إزالة الجهاز (${dev.deviceType}) من حساب ${user.nameAr || user.name}؟`
        : `Remove device (${dev.deviceType}) from ${user.name || user.id}?`,
      confirmText: isAr ? 'إزالة' : 'Revoke',
      variant: 'danger',
    });
    if (!confirmed) return;

    const key = `${user.id}:${dev.token}`;
    setRevokingKey(key);
    try {
      await revokeUserFcmToken(user.id, dev.token);
      if (dev.token === currentFcmToken) {
        setCurrentFcmToken(null);
        await refreshDiagnostics();
      }
      showAlert({
        message: isAr ? 'تمت إزالة الجهاز بنجاح' : 'Device token revoked',
        variant: 'success',
      });
    } catch (e) {
      showAlert({ message: e.message, variant: 'error' });
    } finally {
      setRevokingKey('');
    }
  };

  const handleRunReconciliation = async () => {
    setIsReconciling(true);
    setReconcileResult(null);
    try {
      await reconcilePendingActions();
      setReconcileResult({
        ok: true,
        text: isAr ? 'تمت تسوية الإجراءات المعلقة' : 'Pending actions reconciled',
      });
    } catch (e) {
      setReconcileResult({ ok: false, text: e.message });
    } finally {
      setIsReconciling(false);
      setTimeout(() => setReconcileResult(null), 5000);
    }
  };

  const handleRunCleanupNow = async () => {
    setIsRunningCleanup(true);
    setCleanupResult(null);
    try {
      const res = await runNotificationCleanupViaServer();
      setCleanupResult({
        ok: true,
        text: isAr
          ? `تم حذف ${res.deletedNotifications || 0} إشعار قديم، وتصنيف ${res.markedOverdue || 0} إجراء متأخر.`
          : `Deleted ${res.deletedNotifications || 0} expired alerts, marked ${res.markedOverdue || 0} actions overdue.`,
      });
    } catch (e) {
      setCleanupResult({ ok: false, text: e.message });
    } finally {
      setIsRunningCleanup(false);
      setTimeout(() => setCleanupResult(null), 7000);
    }
  };

  const handleSaveGeneralConfig = async () => {
    setIsSavingConfig(true);
    try {
      await setDoc(
        doc(db, 'system_config', 'notifications_config'),
        {
          soundEnabled: generalConfig.soundEnabled,
          vibrationEnabled: generalConfig.vibrationEnabled,
          pushGatewayActive: generalConfig.pushGatewayActive,
          actionAutoExpireHours: Number(generalConfig.actionAutoExpireHours) || 48,
          notificationRetentionDays: Number(generalConfig.notificationRetentionDays) || 30,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.id || 'admin',
        },
        { merge: true }
      );
      setConfigSaveSuccess(true);
      setTimeout(() => setConfigSaveSuccess(false), 3000);
    } catch (e) {
      showAlert({ message: `Error saving policies: ${e.message}`, variant: 'error' });
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Routing Matrix handlers
  const updateEventRule = (eventKey, patch) => {
    setEventRoutingOverrides((prev) => ({
      ...prev,
      [eventKey]: {
        ...(prev[eventKey] || {}),
        ...patch,
      },
    }));
  };

  const toggleEventDept = (eventKey, deptId) => {
    setEventRoutingOverrides((prev) => {
      const curr = prev[eventKey] || {};
      const list = Array.isArray(curr.departmentIds) ? curr.departmentIds : [];
      const nextList = list.includes(deptId) ? list.filter((id) => id !== deptId) : [...list, deptId];
      return {
        ...prev,
        [eventKey]: { ...curr, departmentIds: nextList },
      };
    });
  };

  const handleSaveRoutingMatrix = async () => {
    setIsSavingRouting(true);
    try {
      await setDoc(
        doc(db, 'system_config', 'notifications_config'),
        {
          eventRoutingOverrides,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'admin',
        },
        { mergeFields: ['eventRoutingOverrides', 'updatedAt', 'updatedBy'] }
      );
      setRoutingSaveSuccess(true);
      setTimeout(() => setRoutingSaveSuccess(false), 3000);
    } catch (e) {
      showAlert({ message: `Error saving routing rules: ${e.message}`, variant: 'error' });
    } finally {
      setIsSavingRouting(false);
    }
  };

  const handleSaveCustomEvent = async (normalizedEvent) => {
    const existsIdx = customEvents.findIndex((ev) => ev.key === normalizedEvent.key);
    const nextList = existsIdx >= 0
      ? customEvents.map((ev, i) => (i === existsIdx ? normalizedEvent : ev))
      : [...customEvents, normalizedEvent];
    await setDoc(
      doc(db, 'system_config', 'notifications_config'),
      {
        customEvents: nextList,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'admin',
      },
      { mergeFields: ['customEvents', 'updatedAt', 'updatedBy'] }
    );
    setRoutingModuleFilter(normalizedEvent.module || routingModuleFilter);
    showAlert({
      message: isAr ? `تم حفظ الحدث المخصص: ${normalizedEvent.labelAr}` : `Custom event saved: ${normalizedEvent.labelEn}`,
      variant: 'success',
    });
  };

  const handleSaveSmartWatcherParams = async (eventKey, watcherParams) => {
    const nextOverrides = {
      ...eventRoutingOverrides,
      [eventKey]: {
        ...(eventRoutingOverrides[eventKey] || {}),
        watcherParams,
      },
    };
    setEventRoutingOverrides(nextOverrides);
    await setDoc(
      doc(db, 'system_config', 'notifications_config'),
      {
        eventRoutingOverrides: nextOverrides,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'admin',
      },
      { mergeFields: ['eventRoutingOverrides', 'updatedAt', 'updatedBy'] }
    );
    showAlert({
      message: isAr ? 'تم حفظ إعدادات المراقب الذكي' : 'Smart Watcher settings saved',
      variant: 'success',
    });
  };

  const handleDeleteCustomEvent = async (ev) => {
    const confirmed = await showConfirm({
      title: isAr ? 'حذف الحدث المخصص' : 'Delete Custom Event',
      message: isAr
        ? `حذف الحدث "${ev.labelAr}" نهائياً من مصفوفة التوجيه؟`
        : `Remove custom event "${ev.labelEn}" from the routing matrix?`,
      confirmText: isAr ? 'حذف' : 'Delete',
      variant: 'danger',
    });
    if (!confirmed) return;
    const nextList = customEvents.filter((item) => item.key !== ev.key);
    await setDoc(
      doc(db, 'system_config', 'notifications_config'),
      {
        customEvents: nextList,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'admin',
      },
      { mergeFields: ['customEvents', 'updatedAt', 'updatedBy'] }
    );
    showAlert({
      message: isAr ? 'تم حذف الحدث المخصص' : 'Custom event deleted',
      variant: 'success',
    });
  };

  // Test Console handlers
  const handleSelectPreset = (preset) => {
    setNotificationPreset(preset);
    if (preset === 'fg_inward') {
      setCustomTitleAr('مطلوب فحص واستلام منتج تام');
      setCustomTitleEn('FG Inward Receipt Required');
      setCustomMessageAr('ترحيل باليتات منتج تام إلى المستودع برقم TRN-2026-TEST');
      setCustomMessageEn('Finished goods transfer TRN-2026-TEST waiting for receipt');
      setCustomTargetTab('fg_inward');
      setSelectedRole('finished_goods_custodian');
    } else if (preset === 'po_approval') {
      setCustomTitleAr('مطلوب اعتماد أمر شراء (PO)');
      setCustomTitleEn('PO Approval Required');
      setCustomMessageAr('أمر شراء جديد PO-2026-TEST بانتظار اعتمادك');
      setCustomMessageEn('New purchase order PO-2026-TEST awaiting approval');
      setCustomTargetTab('orders');
      setSelectedRole('purchasing_manager');
    } else if (preset === 'stock_transfer') {
      setCustomTitleAr('مطلوب اعتماد تحويل مخزني (TRN)');
      setCustomTitleEn('Stock Transfer Approval Required');
      setCustomMessageAr('طلب صرف خامات التشغيل TRN-2026-TEST');
      setCustomMessageEn('Production transfer TRN-2026-TEST waiting for issue');
      setCustomTargetTab('transfers');
      setSelectedRole('warehouse_keeper');
    }
  };

  const handleDispatchPush = async (overrideTarget = null) => {
    setIsSending(true);
    setLastResponse(null);

    const title = isAr ? customTitleAr : customTitleEn;
    const body = isAr ? customMessageAr : customMessageEn;
    const rawTab = overrideTarget?.targetTab || customTargetTab || 'landing';
    const rawModule = overrideTarget?.targetModule || TEST_TARGET_TABS.find((t) => t.id === rawTab)?.module || '';
    const resolved = resolveModuleAndTab(rawModule, rawTab);

    let targetUserIds = [];
    if (overrideTarget?.id) {
      targetUserIds = [overrideTarget.id];
    } else if (targetMode === 'user') {
      const u = usersList.find((item) => item.id === selectedUserId);
      if (u?.id) targetUserIds = [u.id];
    } else if (targetMode === 'role') {
      targetUserIds = usersList
        .filter((u) => u.role === selectedRole)
        .map((u) => u.id)
        .filter(Boolean);
    } else {
      targetUserIds = usersList
        .filter((u) => getUserFcmDevices(u).length > 0)
        .map((u) => u.id)
        .filter(Boolean);
    }

    if (targetUserIds.length === 0) {
      setLastResponse({
        timestamp: new Date().toLocaleTimeString(),
        result: { sentCount: 0, failedCount: 0, prunedCount: 0, skipped: true },
      });
      setIsSending(false);
      return;
    }

    try {
      const res = await sendFcmPushViaServer({
        targetUserIds,
        title,
        body,
        targetModule: resolved.module,
        targetTab: resolved.tab,
        highlightId: 'TEST-HIGHLIGHT',
        priority: 'high',
        actionType: notificationPreset,
      });
      setLastResponse({
        timestamp: new Date().toLocaleTimeString(),
        result: {
          sentCount: Number(res?.sentCount || 0),
          failedCount: Number(res?.failedCount || 0),
          prunedCount: Number(res?.prunedCount || 0),
          ...(res?.disabledByPolicy ? { disabledByPolicy: true } : {}),
          ...(res?.noTokens ? { noTokens: true } : {}),
          ...(res?.skipped ? { skipped: true } : {}),
          ...(res?.error ? { error: res.error } : {}),
        },
      });
      if (generalConfig.soundEnabled !== false) playNotificationSound();
    } catch (e) {
      setLastResponse({
        timestamp: new Date().toLocaleTimeString(),
        result: { sentCount: 0, failedCount: 0, prunedCount: 0, error: e.message },
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleDispatchInAppAction = async (targetUser) => {
    try {
      const docNum = `TRN-TEST-${Date.now().toString().slice(-4)}`;
      const actId = await createActionRequired({
        actionType: 'fg_inward_verification',
        docId: docNum,
        docNumber: docNum,
        title: isAr ? 'اختبار اعتماد مستند منتج تام' : 'Test FG Inward Verification',
        titleEn: 'Test FG Inward Verification',
        message: isAr ? 'إجراء تجريبي لاختبار التنبيه والقائمة المعلقة' : 'Test action for verifying pending badge and alerts',
        messageEn: 'Test action for verifying pending badge and alerts',
        targetTab: 'fg_inward',
        targetModule: 'production',
        targetUserId: targetUser.id,
        targetRoles: [targetUser.role || 'general_admin'],
        createdBy: currentUser?.id || 'admin',
        createdByName: currentUser?.name || 'Admin Tester',
      });
      showAlert({
        message: isAr ? `تم إنشاء إجراء تجريبي: ${actId}` : `Test action created: ${actId}`,
        variant: 'success',
      });
    } catch (e) {
      showAlert({ message: `Error creating action: ${e.message}`, variant: 'error' });
    }
  };

  const subTabs = useMemo(
    () => [
      {
        id: 'devices',
        label: isAr ? 'الأجهزة والحالة' : 'Devices & Health',
        icon: Smartphone,
        count: totalRegisteredDevices,
        title: isAr ? 'حالة بوابة FCM وسجل أجهزة المستخدمين' : 'FCM gateway diagnostics and registered user devices',
      },
      {
        id: 'routing',
        label: isAr ? 'توجيه الإشعارات (SSOT)' : 'Audience SSOT',
        icon: Building2,
        count: mergedEventCatalog.length,
        title: isAr ? 'تم نقله إلى قسم مستقل مقيّد للمدير العام فقط' : 'Moved to standalone General Admin SSOT section',
      },
      {
        id: 'policies',
        label: isAr ? 'السياسات' : 'Policies',
        icon: Sliders,
        title: isAr ? 'إعدادات الصوت والاهتزاز والمهل والتنظيف التلقائي' : 'Audio, vibration, overdue threshold, and retention cleanup',
      },
      {
        id: 'console',
        label: isAr ? 'اختبار الإرسال' : 'Test Console',
        icon: Terminal,
        title: isAr ? 'إرسال إشعارات تجريبية عبر Admin SDK ومراقبة النتيجة' : 'Dispatch test pushes via Admin SDK and inspect delivery logs',
      },
    ],
    [isAr, totalRegisteredDevices]
  );

  return (
    <div className="text-start animate-in fade-in duration-200">
      <FolderTabs
        tabs={subTabs}
        activeId={activeTab}
        onChange={setActiveTab}
        size="sm"
        ariaLabel={isAr ? 'أقسام مركز الإشعارات' : 'Notification Control Center tabs'}
      />

      <div className="bg-white border border-slate-200 rounded-b-2xl rounded-te-2xl p-4 sm:p-5 pb-24 md:pb-5 shadow-xs space-y-5">
        {/* ================================================================= */}
        {/* TAB 1: DEVICES & HEALTH                                           */}
        {/* ================================================================= */}
        {activeTab === 'devices' && (
          <div className="space-y-5">
            {/* 3 Diagnostic Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Card 1: FCM Gateway */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-100">
                      <Radio className="h-4.5 w-4.5" />
                    </div>
                    <h4
                      className="font-extrabold text-sm text-slate-900 truncate"
                      title={isAr ? 'إرسال عبر Firebase Admin SDK بدون أسرار في المتصفح' : 'Server-side Firebase Admin SDK with zero client secrets'}
                    >
                      {isAr ? 'بوابة FCM' : 'FCM Gateway'}
                    </h4>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 ${gatewayBadge.cls}`}>
                    {gatewayBadge.label}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs text-slate-600 pt-2.5 border-t border-slate-200/80">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-medium">{isAr ? 'Service Worker' : 'Service Worker'}</span>
                    <span className={`font-bold ${swStatusLabel.cls}`} title={diagnostics.swScriptUrl || '/firebase-messaging-sw.js'}>
                      {swStatusLabel.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-medium">{isAr ? 'مفتاح VAPID' : 'VAPID Key'}</span>
                    <span className={`font-mono text-[11px] font-bold ${fcmReady ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {fcmReady ? `${FIREBASE_VAPID_KEY.slice(0, 8)}…` : (isAr ? 'مفقود' : 'Missing')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-medium">{isAr ? 'المصادقة' : 'Dispatch Auth'}</span>
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                      <Shield className="h-3 w-3" />
                      <span>Admin SDK</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Card 2: This Device */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="p-2 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
                        {diagnostics.deviceType.includes('iOS') || diagnostics.deviceType.includes('Android') ? (
                          <Smartphone className="h-4.5 w-4.5" />
                        ) : (
                          <Laptop className="h-4.5 w-4.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-extrabold text-sm text-slate-900 truncate">
                          {isAr ? 'هذا الجهاز' : 'This Device'}
                        </h4>
                        <p className="text-[11px] text-slate-500 font-semibold truncate">{diagnostics.deviceType}</p>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${permissionBadge.cls}`}>
                      {permissionBadge.label}
                    </span>
                  </div>

                  {diagnostics.isIosNonPwa && (
                    <div className="mb-2.5 p-2 rounded-xl bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800 flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        {isAr
                          ? 'أضف التطبيق إلى الشاشة الرئيسية لتفعيل إشعارات iOS.'
                          : 'Add to Home Screen to enable iOS Web Push.'}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-xs pt-2.5 border-t border-slate-200/80">
                    <span className="text-slate-400 font-medium shrink-0">{isAr ? 'توكن FCM' : 'FCM Token'}</span>
                    {currentFcmToken ? (
                      <CopyableCode
                        code={currentFcmToken}
                        label={truncateToken(currentFcmToken)}
                        className="text-[11px] text-emerald-800 font-bold"
                      />
                    ) : (
                      <span className="font-bold text-amber-600 text-[11px]">
                        {isAr ? 'غير مرتبط' : 'Not Linked'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3 space-y-1.5">
                  {!currentFcmToken ? (
                    <button
                      type="button"
                      disabled={isSubscribing || diagnostics.permission === 'unsupported'}
                      onClick={handleLinkCurrentDevice}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                      title={isAr ? 'طلب إذن الإشعارات وربط هذا المتصفح بحسابك' : 'Request notification permission and register this browser'}
                    >
                      {isSubscribing ? <PeacockLoader size="xxs" inline variant="white" /> : <Bell className="h-3.5 w-3.5" />}
                      <span>{isSubscribing ? (isAr ? 'جاري الربط...' : 'Linking...') : (isAr ? 'ربط الجهاز' : 'Link Device')}</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handleDispatchPush({
                            id: currentUser?.id,
                            targetModule: 'landing',
                            targetTab: 'landing',
                          })
                        }
                        className="flex-1 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] transition cursor-pointer flex items-center justify-center gap-1"
                        title={isAr ? 'إرسال إشعار اختباري لهذا الحساب' : 'Send a test push to your account'}
                      >
                        <Smartphone className="h-3 w-3" />
                        <span>{isAr ? 'اختبار الرنين' : 'Test Ring'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSubscribing}
                        onClick={handleLinkCurrentDevice}
                        className="p-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg transition cursor-pointer disabled:opacity-50"
                        title={isAr ? 'تحديث توكن الجهاز' : 'Refresh device token'}
                      >
                        {isSubscribing ? <PeacockLoader size="xxs" inline /> : <RefreshCw className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        disabled={isUnlinking}
                        onClick={handleUnlinkCurrentDevice}
                        className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg transition cursor-pointer disabled:opacity-50"
                        title={isAr ? 'فك ربط هذا الجهاز' : 'Unlink this device'}
                      >
                        {isUnlinking ? <PeacockLoader size="xxs" inline /> : <Unlink className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  )}

                  {subscribeMessage && (
                    <p
                      className={`text-[10px] font-bold text-center ${
                        subscribeMessage.type === 'success' ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {subscribeMessage.text}
                    </p>
                  )}
                </div>
              </div>

              {/* Card 3: Registry Summary */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                      <Database className="h-4.5 w-4.5" />
                    </div>
                    <h4
                      className="font-extrabold text-sm text-slate-900"
                      title={isAr ? 'إجمالي الأجهزة المسجلة وحالة الإجراءات المعلقة' : 'Total registered FCM devices and pending action reconciliation'}
                    >
                      {isAr ? 'ملخص السجل' : 'Registry Summary'}
                    </h4>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                      <div className="text-lg font-black text-slate-900">{totalRegisteredDevices}</div>
                      <div className="text-[10px] text-slate-500 font-bold">{isAr ? 'أجهزة مسجلة' : 'Devices'}</div>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                      <div className="text-lg font-black text-emerald-700">
                        {usersWithFcmCount} / {usersList.length}
                      </div>
                      <div className="text-[10px] text-slate-500 font-bold">{isAr ? 'مستخدمون متصلون' : 'Users Linked'}</div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-200/80 space-y-1.5">
                  <button
                    type="button"
                    onClick={handleRunReconciliation}
                    disabled={isReconciling}
                    className="w-full py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title={isAr ? 'إغلاق الإجراءات المعلقة المرتبطة بمستندات مكتملة' : 'Resolve pending actions whose source documents are already complete'}
                  >
                    {isReconciling ? <PeacockLoader size="xxs" inline /> : <RefreshCw className="h-3.5 w-3.5" />}
                    <span>{isAr ? 'تسوية الإجراءات' : 'Reconcile Actions'}</span>
                  </button>
                  {reconcileResult && (
                    <p
                      className={`text-[10px] font-bold text-center ${
                        reconcileResult.ok ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {reconcileResult.text}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* User Devices Table */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <div className="p-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-emerald-600" />
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr ? 'إدارة أجهزة المستخدمين المسجلة وإلغاء التوكنات القديمة' : 'Manage registered user FCM tokens and revoke stale devices'}
                  >
                    {isAr ? 'أجهزة المستخدمين' : 'User Devices'}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-mono font-bold">
                    {filteredUsers.length}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Search */}
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={deviceSearch}
                      onChange={(e) => setDeviceSearch(e.target.value)}
                      placeholder={isAr ? 'بحث...' : 'Search...'}
                      className="ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium w-44 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                    />
                  </div>

                  {/* Filter Pills */}
                  <div className="flex items-center bg-slate-200/70 p-0.5 rounded-xl text-[11px] font-bold">
                    {[
                      { id: 'all', label: isAr ? 'الكل' : 'All' },
                      { id: 'connected', label: isAr ? 'متصل' : 'Connected' },
                      { id: 'unlinked', label: isAr ? 'غير مرتبط' : 'No Device' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setDeviceFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                          deviceFilter === f.id
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead className="bg-slate-100/70 text-slate-600 font-extrabold border-b border-slate-200">
                    <tr>
                      <th className="p-3 text-start">{isAr ? 'المستخدم' : 'User'}</th>
                      <th className="p-3 text-start">{isAr ? 'الأجهزة' : 'Devices'}</th>
                      <th className="p-3 text-start">{isAr ? 'التوكنات' : 'Tokens'}</th>
                      <th className="p-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                      <th className="p-3 text-start">{isAr ? 'آخر مزامنة' : 'Last Synced'}</th>
                      <th className="p-3 text-end">{isAr ? 'اختبار' : 'Test'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-4">
                          <HairlineEmptyState
                            compact
                            isAr={isAr}
                            title={isAr ? 'لا توجد نتائج مطابقة' : 'No matching users'}
                          />
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((user) => {
                        const devices = getUserFcmDevices(user);
                        const deviceCount = devices.length;
                        const latestActive = getLatestDeviceActive(user, devices);
                        const isCurrent = user.id === currentUser?.id;
                        const canRevoke = isGeneralAdmin || isCurrent;

                        return (
                          <tr key={user.id} className="hover:bg-slate-50/80 transition">
                            <td className="p-3">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 font-black flex items-center justify-center text-xs shrink-0">
                                  {(user.name || user.id).slice(0, 1).toUpperCase()}
                                </div>
                                <div>
                                  <p className="font-extrabold text-slate-900 flex items-center gap-1.5">
                                    <span>{isAr ? (user.nameAr || user.name) : user.name}</span>
                                    {isCurrent && (
                                      <span className="px-1.5 py-0.2 bg-emerald-600 text-white rounded text-[9px] font-black">
                                        {isAr ? 'أنت' : 'You'}
                                      </span>
                                    )}
                                  </p>
                                  <span className="text-[10px] text-slate-400 font-mono">{user.role || 'user'}</span>
                                </div>
                              </div>
                            </td>

                            <td className="p-3">
                              {deviceCount > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {devices.map((dev) => {
                                    const isMobile = /iOS|iPhone|iPad|Android/i.test(dev.deviceType || '');
                                    const revoking = revokingKey === `${user.id}:${dev.token}`;
                                    return (
                                      <span
                                        key={dev.token}
                                        title={dev.browser ? `${dev.deviceType} (${dev.browser})` : dev.deviceType}
                                        className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-lg text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-100"
                                      >
                                        {isMobile ? <Smartphone className="h-3 w-3 shrink-0" /> : <Laptop className="h-3 w-3 shrink-0" />}
                                        <span>{dev.deviceType || 'Web'}</span>
                                        {canRevoke && (
                                          <button
                                            type="button"
                                            disabled={revoking}
                                            onClick={() => handleRevokeDevice(user, dev)}
                                            title={isAr ? 'إلغاء توكن الجهاز' : 'Revoke device token'}
                                            className="ms-0.5 p-0.5 rounded hover:bg-rose-100 hover:text-rose-700 text-blue-400 transition cursor-pointer disabled:opacity-40"
                                          >
                                            <X className="h-2.5 w-2.5" />
                                          </button>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : (
                                <span className="text-slate-400 text-[11px]">{isAr ? 'بدون جهاز' : 'None'}</span>
                              )}
                            </td>

                            <td className="p-3">
                              {deviceCount > 0 ? (
                                <div className="flex flex-col gap-1">
                                  {devices.slice(0, 2).map((dev) => (
                                    <CopyableCode
                                      key={dev.token}
                                      code={dev.token}
                                      label={truncateToken(dev.token)}
                                      className="text-[11px] text-slate-600"
                                    />
                                  ))}
                                  {deviceCount > 2 && (
                                    <span className="text-[10px] text-slate-400 font-bold">
                                      +{deviceCount - 2} {isAr ? 'أخرى' : 'more'}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>

                            <td className="p-3 text-center">
                              {deviceCount > 0 ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>{isAr ? 'نشط' : 'Active'}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">
                                  <span>{isAr ? 'غير مرتبط' : 'Unlinked'}</span>
                                </span>
                              )}
                            </td>

                            <td className="p-3 text-[11px] text-slate-400 whitespace-nowrap">
                              {latestActive
                                ? latestActive.toLocaleDateString(isAr ? 'ar-EG' : 'en-GB', {
                                    month: 'short',
                                    day: 'numeric',
                                  }) +
                                  ' ' +
                                  latestActive.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                : '—'}
                            </td>

                            <td className="p-3 text-end">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSending || deviceCount === 0}
                                  onClick={() => handleDispatchPush(user)}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white rounded-lg font-bold text-[10px] transition cursor-pointer border border-emerald-200 hover:border-transparent flex items-center gap-1 disabled:opacity-40"
                                  title={isAr ? 'إرسال إشعار فوري تجريبي' : 'Send test push notification'}
                                >
                                  <Send className="h-3 w-3" />
                                  <span>{isAr ? 'إشعار' : 'Push'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDispatchInAppAction(user)}
                                  className="px-2 py-1 bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-white rounded-lg font-bold text-[10px] transition cursor-pointer border border-amber-200 hover:border-transparent flex items-center gap-1"
                                  title={isAr ? 'إرسال مهمة تجريبية للقائمة المعلقة' : 'Create test pending action'}
                                >
                                  <ClipboardCheck className="h-3 w-3" />
                                  <span>{isAr ? 'مهمة' : 'Action'}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: ROUTING MATRIX -> MOVED TO STANDALONE GENERAL ADMIN SSOT   */}
        {/* ================================================================= */}
        {activeTab === 'routing' && (
          <div className="p-8 text-center space-y-4 bg-teal-50/40 border border-teal-200 rounded-2xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-teal-100 border border-teal-200 flex items-center justify-center text-teal-700">
              <Shield className="h-6 w-6" />
            </div>
            <div className="space-y-1 max-w-lg mx-auto">
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                {isAr
                  ? 'تم نقل مصفوفة التوجيه إلى قسم مستقل (SSOT)'
                  : 'Audience Routing Moved to Standalone SSOT Section'}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isAr
                  ? 'لضمان مصدر وحيد للحقيقة، أصبحت إعدادات توجيه كافة الإشعارات والمهام واختيار المستخدمين المستهدفين في قسم مستقل مقيّد للمدير العام فقط.'
                  : 'To guarantee a Single Source of Truth, all event routing and per-user targeting rules now live in a dedicated General Admin-only section.'}
              </p>
            </div>
            {isGeneralAdmin ? (
              <button
                type="button"
                onClick={() => {
                  if (typeof onOpenSsot === 'function') {
                    onOpenSsot();
                  } else {
                    window.location.hash = '#admin_panel?subTab=notification_ssot';
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black transition cursor-pointer shadow-xs"
              >
                <Shield className="h-4 w-4" />
                <span>{isAr ? 'فتح سجل توجيه الإشعارات (SSOT)' : 'Open Audience SSOT Section'}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-500">
                <Shield className="h-3.5 w-3.5" />
                <span>{isAr ? 'متاح للمدير العام فقط' : 'General Admin Only'}</span>
              </span>
            )}
          </div>
        )}

        {/* Legacy hidden block disabled after SSOT extraction */}
        {false && activeTab === 'routing' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={routingSearch}
                    onChange={(e) => setRoutingSearch(e.target.value)}
                    placeholder={isAr ? 'بحث في الأحداث...' : 'Search events...'}
                    className="ps-8 pe-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium w-52 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRoutingGuide((v) => !v)}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    showRoutingGuide
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{isAr ? 'دليل الصيغ' : 'Syntax Guide'}</span>
                </button>
                {isGeneralAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCustomEvent(null);
                      setBuilderAutoDryRun(false);
                      setIsEventBuilderOpen(true);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isAr ? 'إضافة حدث' : 'Add Event'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingRouting}
                  onClick={handleSaveRoutingMatrix}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  title={isAr ? 'حفظ تغييرات مصفوفة التوجيه' : 'Save routing matrix overrides'}
                >
                  {routingSaveSuccess ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                  <span>
                    {isSavingRouting
                      ? (isAr ? 'جاري الحفظ...' : 'Saving...')
                      : routingSaveSuccess
                      ? (isAr ? 'تم الحفظ' : 'Saved')
                      : (isAr ? 'حفظ القواعد' : 'Save Rules')}
                  </span>
                </button>
              </div>
            </div>

            {showRoutingGuide && (
              <CustomEventSyntaxGuide
                isAr={isAr}
                onPickRecipe={
                  isGeneralAdmin
                    ? (preset) => {
                        setEditingCustomEvent({ ...preset, key: '' });
                        setBuilderAutoDryRun(false);
                        setIsEventBuilderOpen(true);
                      }
                    : null
                }
              />
            )}

            {/* Module Filter Pills */}
            {!routingSearch.trim() && (
              <div className="flex flex-wrap items-center gap-1.5">
                {WORKFLOW_MODULE_GROUPS.map((grp) => {
                  const active = routingModuleFilter === grp.id;
                  const count = mergedEventCatalog.filter((ev) => ev.module === grp.id).length;
                  return (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() => setRoutingModuleFilter(grp.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer inline-flex items-center gap-1.5 ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      <span>{isAr ? grp.labelAr : grp.labelEn}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] ${
                          active ? 'bg-white/20 text-white' : 'bg-white text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Event Rows */}
            <div className="space-y-2.5">
              {filteredEvents.length === 0 ? (
                <HairlineEmptyState
                  compact
                  isAr={isAr}
                  title={isAr ? 'لا توجد أحداث مطابقة' : 'No matching workflow events'}
                />
              ) : (
                filteredEvents.map((ev) => {
                  const rule = eventRoutingOverrides[ev.key] || {};
                  const isEnabled = rule.enabled !== false;
                  const mode = rule.mode || 'auto_permission';
                  const includeGM =
                    rule.includeGeneralAdmins !== undefined
                      ? Boolean(rule.includeGeneralAdmins)
                      : Boolean(ev.defaultIncludeGeneralAdmins);
                  const selectedDepts = Array.isArray(rule.departmentIds) ? rule.departmentIds : [];

                  const preview = resolveTargetUsers({
                    eventKey: ev.key,
                    users: usersList,
                    employees: employeesList,
                    departments: departmentsList,
                    departmentOverrides: permsConfig.departmentOverrides,
                    userOverrides: permsConfig.userOverrides,
                    eventRoutingOverrides,
                    customEvents,
                  });

                  return (
                    <div
                      key={ev.key}
                      className={`p-3.5 rounded-2xl border transition space-y-2.5 ${
                        isEnabled ? 'bg-slate-50/70 border-slate-200' : 'bg-slate-100/60 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                              ev.kind === 'action_required'
                                ? 'bg-amber-100 text-amber-900 border-amber-300'
                                : 'bg-sky-100 text-sky-900 border-sky-300'
                            }`}
                          >
                            {ev.kind === 'action_required'
                              ? (isAr ? 'مهمة' : 'Action')
                              : (isAr ? 'إشعار' : 'Notification')}
                          </span>
                          {ev.isSmartWatcher && !ev.isCustom && (
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-black border bg-indigo-100 text-indigo-800 border-indigo-200 inline-flex items-center gap-1">
                              <Radar className="h-3 w-3" />
                              <span>{isAr ? 'مراقب ذكي' : 'Smart Watcher'}</span>
                            </span>
                          )}
                          {ev.isCustom && (
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-black border bg-violet-100 text-violet-800 border-violet-200">
                              {isAr ? 'مخصص' : 'Custom'}
                            </span>
                          )}
                          <span className="text-xs font-black text-slate-900">
                            {isAr ? ev.labelAr : ev.labelEn}
                          </span>
                          {ev.isSmartWatcher ? (
                            (() => {
                              const wp = rule.watcherParams || ev.watcherParams || ev.defaultParams || {};
                              const hStr = `${String(wp.scheduleHour ?? 9).padStart(2, '0')}:00`;
                              const label =
                                ev.watcherType === 'bank_insufficient_funds'
                                  ? `${wp.lookaheadDays ?? 7}d waterfall + Instant • ${hStr}`
                                  : ev.watcherType === 'stock_approaching_minimum'
                                  ? `${wp.scope || 'all'} • +${wp.approachBufferPct ?? 15}% • ${hStr}`
                                  : ev.watcherType?.includes('overdue')
                                  ? `>=${wp.overdueDays ?? 1}d overdue • ${hStr}`
                                  : `${wp.lookaheadDays ?? 5}d ahead • ${hStr}`;
                              return (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[10px] font-mono text-indigo-700">
                                  {ev.instantOnBankTx ? <Zap className="h-3 w-3 text-emerald-500" /> : <Clock className="h-3 w-3 text-indigo-500" />}
                                  <span>{label}</span>
                                </span>
                              );
                            })()
                          ) : ev.isCustom ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-mono text-slate-600">
                              {ev.triggerType === 'scheduled_condition' ? (
                                <>
                                  <Clock className="h-3 w-3 text-amber-500" />
                                  <span>{`Daily ${String(ev.scheduleHour ?? 9).padStart(2, '0')}:00 • ${ev.collection}`}</span>
                                </>
                              ) : (
                                <>
                                  <Zap className="h-3 w-3 text-emerald-500" />
                                  <span>{`Instant • ${ev.collection}`}</span>
                                </>
                              )}
                            </span>
                          ) : (
                            ev.requiredPermission && (
                              <span className="font-mono text-[10px] text-slate-400">
                                {ev.requiredPermission.tabId}.{ev.requiredPermission.actionKey}
                              </span>
                            )
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {(ev.isCustom || ev.isSmartWatcher) && isGeneralAdmin && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomEvent({
                                    ...ev,
                                    isBuiltInSmartWatcher: Boolean(ev.isSmartWatcher && !ev.isCustom),
                                  });
                                  setBuilderAutoDryRun(true);
                                  setIsEventBuilderOpen(true);
                                }}
                                title={isAr ? 'معاينة واختبار' : 'Dry run / Test'}
                                className="p-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200 cursor-pointer"
                              >
                                <Play className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomEvent({
                                    ...ev,
                                    isBuiltInSmartWatcher: Boolean(ev.isSmartWatcher && !ev.isCustom),
                                  });
                                  setBuilderAutoDryRun(false);
                                  setIsEventBuilderOpen(true);
                                }}
                                title={isAr ? 'تعديل الإعدادات' : 'Configure parameters'}
                                className="px-2 py-0.5 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 cursor-pointer inline-flex items-center gap-1 text-[10px] font-bold"
                              >
                                <Edit3 className="w-3 h-3" />
                                {!ev.isCustom && <span>{isAr ? 'إعداد' : 'Configure'}</span>}
                              </button>
                              {ev.isCustom && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomEvent(ev)}
                                  title={isAr ? 'حذف الحدث' : 'Delete event'}
                                  className="p-1 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                          <span
                            title={
                              preview.resolvedUsers.length > 0
                                ? preview.resolvedUsers.map((u) => (isAr ? u.nameAr : u.name)).join(' • ')
                                : (isAr ? 'لا يوجد مستلمون حالياً' : 'No resolved recipients')
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-black border ${
                              preview.resolvedUsers.length > 0
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            <Users className="w-3 h-3" />
                            <span>
                              {preview.resolvedUsers.length} {isAr ? 'مستلم' : 'recipients'}
                            </span>
                          </span>

                          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={(e) => updateEventRule(ev.key, { enabled: e.target.checked })}
                              className="rounded border-slate-300 text-indigo-600"
                            />
                            <span>{isAr ? 'مفعّل' : 'Active'}</span>
                          </label>
                        </div>
                      </div>

                      {isEnabled && (
                        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200/70">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={mode}
                              onChange={(e) => updateEventRule(ev.key, { mode: e.target.value })}
                              className="px-2.5 py-1 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-slate-800"
                            >
                              <option value="auto_permission">
                                {isAr ? 'تلقائي (3-Layer)' : 'Auto (3-Layer)'}
                              </option>
                              <option value="custom">
                                {isAr ? 'أقسام مخصصة' : 'Custom Dept'}
                              </option>
                            </select>

                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={includeGM}
                                onChange={(e) => updateEventRule(ev.key, { includeGeneralAdmins: e.target.checked })}
                                className="rounded border-slate-300 text-indigo-600"
                              />
                              <span>{isAr ? 'المدير العام' : 'General Admins'}</span>
                            </label>
                          </div>

                          {mode === 'custom' && (
                            <div className="flex flex-wrap items-center gap-1">
                              {departmentsList.map((d) => {
                                const picked = selectedDepts.includes(d.id);
                                return (
                                  <button
                                    key={d.id}
                                    type="button"
                                    onClick={() => toggleEventDept(ev.key, d.id)}
                                    className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold transition cursor-pointer ${
                                      picked
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    {isAr ? d.nameAr : d.nameEn || d.nameAr}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: POLICIES & MAINTENANCE                                     */}
        {/* ================================================================= */}
        {activeTab === 'policies' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="h-4.5 w-4.5 text-indigo-600" />
                <h3
                  className="font-extrabold text-sm text-slate-900"
                  title={isAr
                    ? 'جميع السياسات هنا مفعّلة فعلياً على المتصفح والخادم عبر مجدول يومي'
                    : 'All policy controls here are actively enforced in client alerts, FCM dispatch, and daily maintenance'}
                >
                  {isAr ? 'سياسات التنبيهات والاحتفاظ' : 'Alert & Retention Policies'}
                </h3>
              </div>

              <button
                type="button"
                onClick={handleSaveGeneralConfig}
                disabled={isSavingConfig}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                {isSavingConfig ? <PeacockLoader size="xxs" inline variant="white" /> : configSaveSuccess ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                <span>
                  {configSaveSuccess
                    ? (isAr ? 'تم الحفظ' : 'Saved')
                    : (isAr ? 'حفظ السياسات' : 'Save Policies')}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {/* Push Gateway */}
              <div
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between"
                title={isAr ? 'تفعيل أو إيقاف إرسال إشعارات الخلفية عبر FCM من الخادم' : 'Master server-side switch checked by sendFcmPushToUsers'}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-white text-indigo-600 rounded-lg border border-slate-200">
                    <Radio className="h-4 w-4" />
                  </div>
                  <p className="font-bold text-slate-900">{isAr ? 'بوابة FCM' : 'Push Gateway'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setGeneralConfig((p) => ({ ...p, pushGatewayActive: !p.pushGatewayActive }))}
                  className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                    generalConfig.pushGatewayActive ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                      generalConfig.pushGatewayActive ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Audio Chime */}
              <div
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between"
                title={isAr ? 'تشغيل نغمة صوتية عند وصول إشعار أو مهمة جديدة' : 'Play synthesized chime when new alerts arrive'}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-white text-indigo-600 rounded-lg border border-slate-200">
                    <Volume2 className="h-4 w-4" />
                  </div>
                  <p className="font-bold text-slate-900">{isAr ? 'التنبيه الصوتي' : 'Audio Chime'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setGeneralConfig((p) => ({ ...p, soundEnabled: !p.soundEnabled }))}
                  className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                    generalConfig.soundEnabled ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                      generalConfig.soundEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Mobile Vibration */}
              <div
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between"
                title={isAr ? 'تفعيل الاهتزاز على الهواتف الداعمة عند وصول إشعار' : 'Trigger haptic vibration on supported mobile devices'}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-white text-indigo-600 rounded-lg border border-slate-200">
                    <Vibrate className="h-4 w-4" />
                  </div>
                  <p className="font-bold text-slate-900">{isAr ? 'الاهتزاز' : 'Mobile Vibration'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setGeneralConfig((p) => ({ ...p, vibrationEnabled: !p.vibrationEnabled }))}
                  className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                    generalConfig.vibrationEnabled ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                      generalConfig.vibrationEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Overdue Threshold */}
              <div
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2"
                title={isAr
                  ? 'عدد الساعات قبل تمييز الإجراء المعلق كمتأخر في الشريط العلوي وبواسطة المجدول اليومي'
                  : 'Hours before pending actions are flagged Overdue in the header and daily job'}
              >
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                  <p className="font-bold text-slate-900">{isAr ? 'حد التأخير' : 'Overdue Threshold'}</p>
                </div>
                <select
                  value={generalConfig.actionAutoExpireHours}
                  onChange={(e) => setGeneralConfig((p) => ({ ...p, actionAutoExpireHours: Number(e.target.value) }))}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                >
                  <option value={12}>12 {isAr ? 'ساعة' : 'h'}</option>
                  <option value={24}>24 {isAr ? 'ساعة' : 'h'}</option>
                  <option value={48}>48 {isAr ? 'ساعة' : 'h'}</option>
                  <option value={72}>72 {isAr ? 'ساعة' : 'h'}</option>
                  <option value={168}>7 {isAr ? 'أيام' : 'd'}</option>
                </select>
              </div>

              {/* Retention Period */}
              <div
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2 sm:col-span-2 lg:col-span-1"
                title={isAr
                  ? 'عدد الأيام للاحتفاظ بسجل الإشعارات قبل حذفها تلقائياً يومياً الساعة 03:00'
                  : 'Days to keep system_notifications before daily automatic deletion at 03:00 Cairo'}
              >
                <div className="flex items-center gap-2">
                  <Trash2 className="h-4 w-4 text-rose-500 shrink-0" />
                  <p className="font-bold text-slate-900">{isAr ? 'مدة الاحتفاظ' : 'Retention Period'}</p>
                </div>
                <select
                  value={generalConfig.notificationRetentionDays}
                  onChange={(e) => setGeneralConfig((p) => ({ ...p, notificationRetentionDays: Number(e.target.value) }))}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                >
                  <option value={15}>15 {isAr ? 'يوم' : 'd'}</option>
                  <option value={30}>30 {isAr ? 'يوم' : 'd'}</option>
                  <option value={60}>60 {isAr ? 'يوم' : 'd'}</option>
                  <option value={90}>90 {isAr ? 'يوم' : 'd'}</option>
                </select>
              </div>
            </div>

            {/* Scheduled Maintenance Status Strip */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-white border border-slate-200 rounded-xl text-slate-700">
                  <Activity className="h-4.5 w-4.5" />
                </div>
                <div className="space-y-1 text-xs">
                  <h4
                    className="font-extrabold text-slate-900"
                    title={isAr ? 'يعمل يومياً الساعة 03:00 صباحاً بتوقيت القاهرة' : 'Runs automatically every day at 03:00 Africa/Cairo'}
                  >
                    {isAr ? 'الصيانة المجدولة' : 'Scheduled Maintenance'}
                  </h4>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-medium">
                    <span>
                      {isAr ? 'آخر تشغيل:' : 'Last run:'}{' '}
                      <strong className="text-slate-900">
                        {formatTimestampValue(generalConfig.lastCleanupAt, isAr)}
                      </strong>
                    </span>
                    <span>
                      {isAr ? 'محذوفات:' : 'Deleted alerts:'}{' '}
                      <strong className="font-mono text-slate-900">
                        {generalConfig.lastCleanupDeletedNotifications ?? '—'}
                      </strong>
                    </span>
                    <span>
                      {isAr ? 'متأخرة:' : 'Marked overdue:'}{' '}
                      <strong className="font-mono text-amber-700">
                        {generalConfig.lastCleanupMarkedOverdue ?? '—'}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1.5">
                <button
                  type="button"
                  disabled={!isGeneralAdmin || isRunningCleanup}
                  onClick={handleRunCleanupNow}
                  title={!isGeneralAdmin
                    ? (isAr ? 'متاح للمدير العام فقط' : 'General Admin only')
                    : (isAr ? 'تشغيل التنظيف وتحديد المهام المتأخرة الآن' : 'Delete expired alerts and mark overdue actions now')}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isRunningCleanup ? <PeacockLoader size="xxs" inline variant="white" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  <span>{isAr ? 'تشغيل التنظيف الآن' : 'Run Cleanup Now'}</span>
                </button>
                {cleanupResult && (
                  <p className={`text-[10px] font-bold ${cleanupResult.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {cleanupResult.text}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 4: TEST CONSOLE                                               */}
        {/* ================================================================= */}
        {activeTab === 'console' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3
                  className="font-extrabold text-sm text-slate-900 flex items-center gap-2"
                  title={isAr
                    ? 'إرسال إشعار FCM تجريبي عبر Admin SDK للتحقق من وصوله ورابط الفتح المباشر'
                    : 'Compose and send a live FCM push via Admin SDK with canonical deep-links'}
                >
                  <Send className="h-4.5 w-4.5 text-emerald-600" />
                  <span>{isAr ? 'مُرسل الاختبار' : 'Test Dispatcher'}</span>
                </h3>

                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-bold">
                  {[
                    { id: 'fg_inward', label: isAr ? 'منتج تام' : 'FG Inward' },
                    { id: 'po_approval', label: isAr ? 'أمر شراء' : 'PO' },
                    { id: 'stock_transfer', label: isAr ? 'تحويل' : 'Transfer' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPreset(p.id)}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        notificationPreset === p.id
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3.5 text-xs">
                {/* Target Mode */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    {isAr ? 'الجمهور المستهدف' : 'Target Audience'}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'user', icon: Smartphone, label: isAr ? 'مستخدم' : 'User' },
                      { id: 'role', icon: Shield, label: isAr ? 'دور' : 'Role' },
                      { id: 'broadcast', icon: Radio, label: isAr ? 'الجميع' : 'Broadcast' },
                    ].map((opt) => {
                      const Icon = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTargetMode(opt.id)}
                          className={`p-2 rounded-xl border font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                            targetMode === opt.id
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* User selector */}
                {targetMode === 'user' && (
                  <div className="space-y-2">
                    <select
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
                    >
                      {usersList.map((u) => {
                        const cnt = getUserFcmDevices(u).length;
                        return (
                          <option key={u.id} value={u.id}>
                            {isAr ? (u.nameAr || u.name || u.id) : (u.name || u.id)} ({u.role || 'user'}) — {cnt} {isAr ? 'جهاز' : 'dev'}
                          </option>
                        );
                      })}
                    </select>
                    {(() => {
                      const u = usersList.find((item) => item.id === selectedUserId);
                      if (!u) return null;
                      const devs = getUserFcmDevices(u);
                      if (devs.length > 0) {
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-bold">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              <span>{devs.length} {isAr ? 'جهاز جاهز' : 'ready device(s)'}</span>
                            </span>
                            <CopyableCode
                              code={devs[0].token}
                              label={truncateToken(devs[0].token)}
                              className="text-[10px] text-emerald-700"
                            />
                          </div>
                        );
                      }
                      return (
                        <div className="flex items-center gap-1.5 p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 font-medium">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                          <span>{isAr ? 'لا يوجد توكن مسجل لهذا المستخدم' : 'No registered FCM token for this user'}</span>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Role selector (dynamic from usersList + core roles) */}
                {targetMode === 'role' && (
                  <select
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800 font-mono"
                  >
                    {availableRoles.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                )}

                {/* Titles */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العنوان (عربي)' : 'Title (AR)'}</label>
                    <input
                      type="text"
                      value={customTitleAr}
                      onChange={(e) => setCustomTitleAr(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العنوان (إنجليزي)' : 'Title (EN)'}</label>
                    <input
                      type="text"
                      value={customTitleEn}
                      onChange={(e) => setCustomTitleEn(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 text-xs font-bold font-sans"
                    />
                  </div>
                </div>

                {/* Messages */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الرسالة (عربي)' : 'Body (AR)'}</label>
                    <textarea
                      rows={2}
                      value={customMessageAr}
                      onChange={(e) => setCustomMessageAr(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 text-xs font-medium"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الرسالة (إنجليزي)' : 'Body (EN)'}</label>
                    <textarea
                      rows={2}
                      value={customMessageEn}
                      onChange={(e) => setCustomMessageEn(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 text-xs font-medium font-sans"
                    />
                  </div>
                </div>

                {/* Target Tab (canonical deep-link) */}
                <div>
                  <label
                    className="block font-bold text-slate-700 mb-1"
                    title={isAr ? 'يولّد رابط فتح مباشر بصيغة /#tab?module=...' : 'Generates canonical /#tab?module=...&highlight=... deep-link via server'}
                  >
                    {isAr ? 'تبويب الفتح المباشر' : 'Deep-Link Tab'}
                  </label>
                  <select
                    value={customTargetTab}
                    onChange={(e) => setCustomTargetTab(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
                  >
                    {TEST_TARGET_TABS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {isAr ? `${t.labelAr} (${t.id})` : `${t.labelEn} (${t.id})`}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleDispatchPush()}
                  disabled={isSending}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-xs shadow-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSending ? <PeacockLoader size="xxs" inline variant="white" /> : <Send className="h-4 w-4" />}
                  <span>{isSending ? (isAr ? 'جاري الإرسال...' : 'Dispatching...') : (isAr ? 'إرسال اختبار FCM' : 'Send Test Push')}</span>
                </button>
              </div>
            </div>

            {/* Live Console Output */}
            <div className="bg-slate-900 text-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between border border-slate-800 font-mono text-xs">
              <div>
                <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
                  <span className="font-bold text-emerald-400 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>FCM Live Console</span>
                  </span>
                  <span className="text-[10px] text-slate-500 font-sans">
                    {lastResponse?.timestamp || 'Idle'}
                  </span>
                </div>

                {lastResponse ? (
                  <div className="space-y-3 p-2.5 bg-slate-950/80 rounded-xl border border-slate-800/80">
                    <p className="text-[11px] font-bold text-slate-300">
                      Status:{' '}
                      {lastResponse.result?.error
                        ? 'Error'
                        : lastResponse.result?.disabledByPolicy
                        ? 'Paused by Policy'
                        : lastResponse.result?.skipped || lastResponse.result?.noTokens
                        ? 'Skipped (No Tokens)'
                        : 'Dispatched'}
                    </p>
                    <div className="grid grid-cols-3 gap-1.5 text-center font-sans">
                      <div className="bg-emerald-950/60 border border-emerald-800/60 rounded-lg py-1.5 px-1">
                        <div className="text-sm font-black text-emerald-400 font-mono">
                          {lastResponse.result?.sentCount ?? 0}
                        </div>
                        <div className="text-[9px] text-emerald-200/80 font-bold">sent</div>
                      </div>
                      <div className="bg-rose-950/60 border border-rose-800/60 rounded-lg py-1.5 px-1">
                        <div className="text-sm font-black text-rose-400 font-mono">
                          {lastResponse.result?.failedCount ?? 0}
                        </div>
                        <div className="text-[9px] text-rose-200/80 font-bold">failed</div>
                      </div>
                      <div className="bg-amber-950/60 border border-amber-800/60 rounded-lg py-1.5 px-1">
                        <div className="text-sm font-black text-amber-400 font-mono">
                          {lastResponse.result?.prunedCount ?? 0}
                        </div>
                        <div className="text-[9px] text-amber-200/80 font-bold">pruned</div>
                      </div>
                    </div>
                    <pre className="text-[10px] text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(lastResponse.result, null, 2)}
                    </pre>
                  </div>
                ) : (
                  <div className="py-14 text-center text-slate-500 space-y-2">
                    <Radio className="h-7 w-7 mx-auto text-slate-700" />
                    <p className="text-xs font-sans">
                      {isAr ? 'بانتظار إرسال اختبار...' : 'Waiting for test dispatch...'}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 text-[10px] text-slate-500 font-sans leading-relaxed">
                {isAr
                  ? 'يتم الإرسال عبر Admin SDK مع حذف تلقائي للتوكنات المنتهية الصلاحية.'
                  : 'Dispatched via Admin SDK. Dead or unregistered tokens are pruned automatically.'}
              </div>
            </div>
          </div>
        )}
      </div>

      <CustomEventBuilderModal
        isOpen={isEventBuilderOpen}
        onClose={() => {
          setIsEventBuilderOpen(false);
          setEditingCustomEvent(null);
          setBuilderAutoDryRun(false);
        }}
        onSave={handleSaveCustomEvent}
        onSaveSmartWatcherParams={handleSaveSmartWatcherParams}
        initialEvent={editingCustomEvent}
        routingOverride={editingCustomEvent?.key ? eventRoutingOverrides[editingCustomEvent.key] || {} : {}}
        isAr={isAr}
        autoRunDryRun={builderAutoDryRun}
      />
    </div>
  );
}

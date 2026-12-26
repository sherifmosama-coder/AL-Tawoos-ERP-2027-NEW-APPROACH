import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import PeacockLoader from './PeacockLoader';
import CopyableCode from './CopyableCode';
import {
  collection,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import {
  Bell,
  BellRing,
  Smartphone,
  Laptop,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Send,
  Sparkles,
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
  Save
} from 'lucide-react';
import {
  WORKFLOW_MODULE_GROUPS,
  WORKFLOW_EVENT_CATALOG,
  resolveTargetUsers,
} from '../utils/routingEngine';
import {
  isFcmConfigured,
  getCurrentFcmToken,
  requestFcmPushPermission,
  syncFcmUserDevice,
  sendFcmPushViaServer,
  FIREBASE_VAPID_KEY,
  detectClientDeviceType,
} from '../utils/fcmPushEngine';
import {
  playNotificationSound,
  createActionRequired,
  reconcilePendingActions
} from '../utils/notificationEngine';
import { useNotification } from '../context/NotificationContext';

const TAB_TO_MODULE = {
  fg_inward: 'production',
  orders: 'purchasing',
  receipts: 'purchasing',
  transfers: 'inventory',
  work_orders: 'production',
  landing: 'landing',
};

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

export default function NotificationControlCenter({ currentUser }) {
  const { showAlert } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const [usersList, setUsersList] = useState([]);
  const [currentFcmToken, setCurrentFcmToken] = useState(null);
  const [devicePermission, setDevicePermission] = useState(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [subscribeMessage, setSubscribeMessage] = useState(null);
  const [isSyncingDevice, setIsSyncingDevice] = useState(false);
  const [deviceSyncResult, setDeviceSyncResult] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [lastResponse, setLastResponse] = useState(null);
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);

  // Custom Push Form State
  const [targetMode, setTargetMode] = useState('user'); // 'user' | 'role' | 'broadcast'
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState('general_admin');
  const [customTitleAr, setCustomTitleAr] = useState('إجراء واعتماد مطلوب | الطاووس ERP');
  const [customTitleEn, setCustomTitleEn] = useState('Action & Approval Required | Tawoos ERP');
  const [customMessageAr, setCustomMessageAr] = useState('مطلوب فحص واستلام باليتات منتج تام بمستودع المنتج التام: TRN-2026-TEST');
  const [customMessageEn, setCustomMessageEn] = useState('FG Inward pallet receipt verification required: TRN-2026-TEST');
  const [customTargetTab, setCustomTargetTab] = useState('fg_inward');
  const [notificationPreset, setNotificationPreset] = useState('fg_inward');

  // General Notification Policy & App Settings State
  const [generalConfig, setGeneralConfig] = useState({
    soundEnabled: true,
    vibrationEnabled: true,
    pushGatewayActive: true,
    actionAutoExpireHours: 48,
    notificationRetentionDays: 30
  });
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [configSaveSuccess, setConfigSaveSuccess] = useState(false);

  // Smart Workflow Event Routing Matrix State (Phase 2A)
  const [departmentsList, setDepartmentsList] = useState([]);
  const [employeesList, setEmployeesList] = useState([]);
  const [permsConfig, setPermsConfig] = useState({ departmentOverrides: {}, userOverrides: {} });
  const [eventRoutingOverrides, setEventRoutingOverrides] = useState({});
  const [routingModuleFilter, setRoutingModuleFilter] = useState('dispatch');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [routingSaveSuccess, setRoutingSaveSuccess] = useState(false);

  // 1. Live Firestore Users Subscription Listener
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'users'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setUsersList(list);
      setSelectedUserId((prev) => {
        if (prev && list.some((u) => u.id === prev)) return prev;
        const withDevice = list.find((u) => getUserFcmDevices(u).length > 0);
        const currentInList = list.find((u) => u.id === currentUser?.id);
        return withDevice?.id || currentInList?.id || list[0]?.id || '';
      });
    });

    // Detect current device FCM token status
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setDevicePermission(Notification.permission);
    }
    getCurrentFcmToken().then((token) => {
      if (token) {
        setCurrentFcmToken(token);
        setDevicePermission('granted');
      }
    });

    // 2. Subscribe to general system notification configuration + routing overrides
    const unsubConfig = onSnapshot(doc(db, 'system_config', 'notifications_config'), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        setGeneralConfig((prev) => ({ ...prev, ...data }));
        if (data.eventRoutingOverrides && typeof data.eventRoutingOverrides === 'object') {
          setEventRoutingOverrides(data.eventRoutingOverrides);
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

    return () => {
      unsub();
      unsubConfig();
      unsubDepts();
      unsubEmps();
      unsubPerms();
    };
  }, []);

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
      showAlert({ message: `Error saving event routing matrix: ${e.message}`, variant: 'error' });
    } finally {
      setIsSavingRouting(false);
    }
  };

  const handleSaveGeneralConfig = async () => {
    setIsSavingConfig(true);
    try {
      await setDoc(
        doc(db, 'system_config', 'notifications_config'),
        {
          ...generalConfig,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.id || 'admin'
        },
        { merge: true }
      );
      setConfigSaveSuccess(true);
      setTimeout(() => setConfigSaveSuccess(false), 3000);
    } catch (e) {
      showAlert({ message: `Error saving configuration: ${e.message}`, variant: 'error' });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const currentDeviceName = useMemo(() => detectClientDeviceType(), []);

  const totalRegisteredDevices = useMemo(
    () => usersList.reduce((acc, u) => acc + getUserFcmDevices(u).length, 0),
    [usersList]
  );

  const usersWithFcmCount = useMemo(
    () => usersList.filter((u) => getUserFcmDevices(u).length > 0).length,
    [usersList]
  );

  const fcmReady = isFcmConfigured();

  // Preset Selection Handler
  const handleSelectPreset = (preset) => {
    setNotificationPreset(preset);
    if (preset === 'fg_inward') {
      setCustomTitleAr('مطلوب فحص واستلام منتج تام');
      setCustomTitleEn('FG Inward Pallets Receipt Required');
      setCustomMessageAr('ترحيل بالتات منتج تام إلى مستودع المنتجات التامة برقم TRN-2026-TEST');
      setCustomMessageEn('Finished Goods pallet transfer TRN-2026-TEST waiting for custodian receipt');
      setCustomTargetTab('fg_inward');
      setSelectedRole('finished_goods_custodian');
    } else if (preset === 'po_approval') {
      setCustomTitleAr('مطلوب اعتماد أمر شراء (PO)');
      setCustomTitleEn('Purchase Order Approval Required');
      setCustomMessageAr('أمر شراء جديد PO-2026-TEST بقيمة 45,000 ج.م بانتظار اعتمادك');
      setCustomMessageEn('New purchase order PO-2026-TEST waiting for executive approval');
      setCustomTargetTab('orders');
      setSelectedRole('purchasing_manager');
    } else if (preset === 'stock_transfer') {
      setCustomTitleAr('مطلوب اعتماد تحويل مخزني (TRN)');
      setCustomTitleEn('Stock Transfer Approval Required');
      setCustomMessageAr('طلب صرف وتغذية صالة الإنتاج بخامات التشغيل TRN-2026-TEST');
      setCustomMessageEn('Floor materials feeding transfer TRN-2026-TEST waiting for storekeeper issue');
      setCustomTargetTab('transfers');
      setSelectedRole('warehouse_keeper');
    } else if (preset === 'system_info') {
      setCustomTitleAr('إشعار عام من إدارة النظام');
      setCustomTitleEn('System Announcement from Admin');
      setCustomMessageAr('تم تحديث منظومة الإشعارات والربط الفوري مع أجهزة الهاتف بنجاح ✓');
      setCustomMessageEn('Live mobile notifications engine updated and verified successfully ✓');
      setCustomTargetTab('landing');
      setTargetMode('broadcast');
    }
  };

  // Dispatch Test Push via FCM Cloud Function (Admin SDK)
  const handleDispatchPush = async (overrideTarget = null) => {
    setIsSending(true);
    setLastResponse(null);

    const title = isAr ? customTitleAr : customTitleEn;
    const body = isAr ? customMessageAr : customMessageEn;
    const targetTab = overrideTarget?.targetTab || customTargetTab || 'landing';
    const targetModule = overrideTarget?.targetModule || TAB_TO_MODULE[targetTab] || 'landing';

    let targetUserIds = [];
    if (overrideTarget?.id) {
      targetUserIds = [overrideTarget.id];
    } else if (targetMode === 'user') {
      const targetUser = usersList.find((u) => u.id === selectedUserId);
      if (targetUser?.id) targetUserIds = [targetUser.id];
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
        targetModule,
        targetTab,
        priority: 'high',
        url: `/#tab=${targetTab}&highlight=TEST-HIGHLIGHT`,
        actionType: notificationPreset,
      });
      setLastResponse({
        timestamp: new Date().toLocaleTimeString(),
        result: {
          sentCount: Number(res?.sentCount || 0),
          failedCount: Number(res?.failedCount || 0),
          prunedCount: Number(res?.prunedCount || 0),
          ...(res?.skipped ? { skipped: true } : {}),
          ...(res?.error ? { error: res.error } : {}),
        },
      });

      // Play chime locally for tester
      playNotificationSound();
    } catch (e) {
      setLastResponse({
        timestamp: new Date().toLocaleTimeString(),
        result: { sentCount: 0, failedCount: 0, prunedCount: 0, error: e.message },
      });
    } finally {
      setIsSending(false);
    }
  };

  // Dispatch In-App Action Required
  const handleDispatchInAppAction = async (targetUser) => {
    try {
      const actId = await createActionRequired({
        actionType: 'fg_inward_verification',
        docId: `TRN-TEST-${Date.now().toString().slice(-4)}`,
        docNumber: `TRN-TEST-${Date.now().toString().slice(-4)}`,
        title: isAr ? 'اختبار اعتماد مستند منتج تام' : 'Test FG Inward Pallet Verification',
        titleEn: 'Test FG Inward Pallet Verification',
        message: isAr ? 'إجراء تجريبي لاختبار التنبيه والرنين والظهور في القائمة المعلقة' : 'Test action for verifying mobile push & pending badge',
        messageEn: 'Test action for verifying mobile push & pending badge',
        targetTab: 'fg_inward',
        targetModule: 'production',
        targetUserId: targetUser.id,
        targetRoles: [targetUser.role || 'general_admin'],
        createdBy: currentUser?.id || 'admin',
        createdByName: currentUser?.name || 'Admin Tester'
      });
      showAlert({ message: isAr ? `✓ تم إنشاء الإجراء في قائمة المهام بنجاح: ${actId}` : `Action created successfully: ${actId}`, variant: 'success' });
    } catch (e) {
      showAlert({ message: `Error creating action: ${e.message}`, variant: 'error' });
    }
  };

  // Sync / Link Current Device with FCM
  const handleLinkCurrentDevice = async () => {
    setIsSubscribing(true);
    setSubscribeMessage(null);
    try {
      const permRes = await requestFcmPushPermission(currentUser);
      if (permRes?.permission) setDevicePermission(permRes.permission);

      if (permRes?.permission !== 'granted') {
        setSubscribeMessage({
          type: 'error',
          text: isAr
            ? 'تعذر الحصول على إذن الإشعارات. تأكد من السماح بالإشعارات أو إضافة التطبيق للشاشة الرئيسية على الآيفون.'
            : 'Push permission not granted. Allow notifications or install the PWA on iPhone.',
        });
        return;
      }

      const syncRes = await syncFcmUserDevice(currentUser);
      const token = syncRes?.token || permRes?.token || null;
      if (token) {
        setCurrentFcmToken(token);
        setDevicePermission('granted');
        setSubscribeMessage({
          type: 'success',
          text: isAr
            ? `✓ تم ربط وتسجيل هذا الجهاز بنجاح! (${syncRes?.devicesCount || 1} جهاز)`
            : `✓ Device linked successfully! (${syncRes?.devicesCount || 1} device)`,
        });
        playNotificationSound();
      } else {
        setSubscribeMessage({
          type: 'error',
          text: isAr
            ? 'تعذر الحصول على توكن FCM. تأكد من تفعيل Service Worker وإذن الإشعارات.'
            : 'Could not acquire FCM token. Verify Service Worker and browser permission.',
        });
      }
    } catch (e) {
      setSubscribeMessage({ type: 'error', text: e.message });
    } finally {
      setIsSubscribing(false);
      setTimeout(() => setSubscribeMessage(null), 5000);
    }
  };

  // Sync / Refresh Current Device Token via FCM
  const handleSyncCurrentDevice = async () => {
    setIsSyncingDevice(true);
    setDeviceSyncResult(null);
    try {
      const permRes = await requestFcmPushPermission(currentUser);
      if (permRes?.permission) setDevicePermission(permRes.permission);

      if (permRes?.permission !== 'granted') {
        setDeviceSyncResult(
          isAr
            ? 'لم يتم منح إذن الإشعارات على هذا المتصفح'
            : 'Notification permission not granted on this browser'
        );
        return;
      }

      const syncRes = await syncFcmUserDevice(currentUser);
      const token = syncRes?.token || permRes?.token || null;
      if (token) {
        setCurrentFcmToken(token);
        setDeviceSyncResult(
          isAr
            ? `تمت مزامنة الجهاز بنجاح (${syncRes?.devicesCount || 1} جهاز مرتبط) ✓`
            : `Device synced successfully (${syncRes?.devicesCount || 1} linked device) ✓`
        );
      } else {
        setDeviceSyncResult(isAr ? 'تعذر تحديث توكن FCM لهذا الجهاز' : 'Could not refresh FCM token');
      }
    } catch (e) {
      setDeviceSyncResult(`Error: ${e.message}`);
    } finally {
      setIsSyncingDevice(false);
      setTimeout(() => setDeviceSyncResult(null), 5000);
    }
  };

  // Run Self-Healing Reconciliation
  const handleRunReconciliation = async () => {
    setIsReconciling(true);
    try {
      await reconcilePendingActions();
      setReconcileResult(isAr ? 'تم فحص وتسوية كافة الإجراءات المعلقة بنجاح ✓' : 'All pending actions audited & reconciled ✓');
    } catch (e) {
      setReconcileResult(`Error: ${e.message}`);
    } finally {
      setIsReconciling(false);
      setTimeout(() => setReconcileResult(null), 4000);
    }
  };

  return (
    <div className="space-y-6 text-start animate-in fade-in duration-200">
      {/* 1. Header Hero & Diagnostic Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Firebase Cloud Messaging (FCM) Engine */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                <Radio className="h-5 w-5" />
              </div>
              <div>
                <h4
                  className="font-extrabold text-sm text-slate-900"
                  title={isAr ? 'Firebase Admin SDK من الخادم بدون أي مفاتيح سرية بالعميل' : 'Server-side Firebase Admin SDK with zero exposed client secrets'}
                >
                  {isAr ? 'Firebase Cloud Messaging (FCM)' : 'Firebase Cloud Messaging (FCM)'}
                </h4>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                fcmReady
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {fcmReady ? (isAr ? 'متصل وجاهز' : 'Connected') : (isAr ? 'مفقود' : 'Not Configured')}
            </span>
          </div>

          <div className="space-y-1.5 text-xs text-slate-600 mt-3 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-medium">{isAr ? 'مفتاح VAPID العام:' : 'Public VAPID Key:'}</span>
              <span className={`font-bold ${fcmReady ? 'text-emerald-700' : 'text-rose-600'}`}>
                {fcmReady
                  ? (isAr ? `مفعّل (${FIREBASE_VAPID_KEY.slice(0, 8)}…)` : `Active (${FIREBASE_VAPID_KEY.slice(0, 8)}…)`)
                  : (isAr ? 'غير مهيأ' : 'Missing')}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-medium">{isAr ? 'أمان الإرسال:' : 'Dispatch Auth:'}</span>
              <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                <Shield className="h-3 w-3" />
                <span>{isAr ? 'Admin SDK (بدون أسرار بالعميل)' : 'Admin SDK (Zero Secrets)'}</span>
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-medium">{isAr ? 'دعم الأجهزة:' : 'Device Mode:'}</span>
              <span className="text-slate-700 font-bold">
                {isAr ? 'متعدد الأجهزة (حتى 5 لكل مستخدم)' : 'Multi-Device Ready (5 / user)'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Current Device Status */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs relative">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                {currentDeviceName.includes('iPhone') || currentDeviceName.includes('Android') ? (
                  <Smartphone className="h-5 w-5" />
                ) : (
                  <Laptop className="h-5 w-5" />
                )}
              </div>
              <div>
                <h4 className="font-extrabold text-sm text-slate-900">
                  {isAr ? 'جهازك الحالي المتصل' : 'Current Active Device'}
                </h4>
                <p className="text-[11px] text-slate-500 font-semibold">{currentDeviceName}</p>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                devicePermission === 'granted' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {devicePermission === 'granted' ? (isAr ? 'مسموح' : 'Granted') : (isAr ? 'غير مفعل' : 'Pending')}
            </span>
          </div>

          <div className="space-y-2 text-xs text-slate-600 mt-3 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-medium">{isAr ? 'إذن المتصفح:' : 'Browser Permission:'}</span>
              <span className={`font-bold ${devicePermission === 'granted' ? 'text-emerald-700' : 'text-amber-600'}`}>
                {devicePermission}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 font-medium shrink-0">{isAr ? 'توكن FCM:' : 'FCM Token:'}</span>
              {currentFcmToken ? (
                <CopyableCode
                  code={currentFcmToken}
                  label={truncateToken(currentFcmToken)}
                  className="text-[11px] text-emerald-800 font-bold"
                />
              ) : (
                <span className="font-bold text-amber-600 text-[11px]">
                  {isAr ? 'لم يولد بعد' : 'Not Registered'}
                </span>
              )}
            </div>

            {/* Subscription Action Button */}
            <div className="pt-1.5 space-y-1.5">
              {!currentFcmToken ? (
                <button
                  type="button"
                  disabled={isSubscribing}
                  onClick={handleLinkCurrentDevice}
                  className="w-full py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-xl font-black text-xs transition cursor-pointer shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {isSubscribing ? <PeacockLoader size="xxs" inline variant="white" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>
                    {isSubscribing
                      ? (isAr ? 'جاري التوليد والربط...' : 'Generating & Linking...')
                      : (isAr ? '🔗 ربط هذا الجهاز وتوليد توكن FCM' : 'Sync / Link Current Device')}
                  </span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      handleDispatchPush({
                        id: currentUser?.id,
                        targetModule: 'landing',
                        targetTab: 'landing',
                      });
                    }}
                    className="flex-1 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] transition cursor-pointer flex items-center justify-center gap-1"
                  >
                    <Smartphone className="h-3 w-3" />
                    <span>{isAr ? 'اختبار الرنين هنا 🔔' : 'Test Ring Here 🔔'}</span>
                  </button>
                  <button
                    type="button"
                    title={isAr ? 'مزامنة / إعادة ربط الجهاز الحالي' : 'Sync / Link Current Device'}
                    disabled={isSubscribing}
                    onClick={handleLinkCurrentDevice}
                    className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    {isSubscribing ? <PeacockLoader size="xxs" inline /> : <RefreshCw className="h-3.5 w-3.5" />}
                  </button>
                </div>
              )}

              {subscribeMessage && (
                <p
                  className={`text-[10px] font-bold text-center mt-1 animate-in fade-in ${
                    subscribeMessage.type === 'success' ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {subscribeMessage.text}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Card 3: System Device Stats & Action Self-Healing */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-purple-50 text-purple-600 rounded-xl">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="font-extrabold text-sm text-slate-900">
                    {isAr ? 'إحصائيات الأجهزة والتسوية' : 'Device Registry & Health'}
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    {isAr ? 'مزامنة المستخدمين وتنظيف المعلقات' : 'Live User Sync & Reconciliation'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 mt-3 text-center">
              <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                <span className="text-lg font-black text-slate-800">
                  {totalRegisteredDevices}
                </span>
                <p className="text-[10px] text-slate-400 font-bold">{isAr ? 'أجهزة مسجلة (FCM)' : 'Registered Devices'}</p>
              </div>
              <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                <span className="text-lg font-black text-emerald-700">
                  {usersWithFcmCount} / {usersList.length}
                </span>
                <p className="text-[10px] text-slate-400 font-bold">{isAr ? 'حسابات متصلة' : 'Connected Users'}</p>
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2 border-t border-slate-100 space-y-2">
            <button
              type="button"
              onClick={handleSyncCurrentDevice}
              disabled={isSyncingDevice}
              className="w-full py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncingDevice ? <PeacockLoader size="xxs" inline variant="emerald" /> : <RefreshCw className="h-3.5 w-3.5 text-emerald-600" />}
              <span>{isSyncingDevice ? (isAr ? 'جاري المزامنة...' : 'Syncing...') : (isAr ? 'مزامنة / ربط الجهاز الحالي (FCM)' : 'Sync / Link Current Device')}</span>
            </button>
            <button
              type="button"
              onClick={handleRunReconciliation}
              disabled={isReconciling}
              className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isReconciling ? <PeacockLoader size="xxs" inline /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>{isAr ? 'تسوية المعلقات المكتملة تلقائياً' : 'Reconcile Stuck Actions'}</span>
            </button>
            {deviceSyncResult && (
              <p className="text-[10px] text-emerald-700 font-bold text-center mt-1 animate-in fade-in">
                {deviceSyncResult}
              </p>
            )}
            {reconcileResult && (
              <p className="text-[10px] text-emerald-600 font-bold text-center mt-1 animate-in fade-in">
                {reconcileResult}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* 2. User Accounts & Device Push Registry Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3
              className="font-extrabold text-sm text-slate-900 flex items-center gap-2"
              title={isAr
                ? 'قائمة المستخدمين والأجهزة المسجلة لاستقبال إشعارات الهاتف والرنين أثناء قفل الشاشة'
                : 'Registered user devices capable of receiving off-screen push notifications'}
            >
              <Smartphone className="h-4.5 w-4.5 text-emerald-600" />
              <span>{isAr ? 'سجل أجهزة المستخدمين (Device Tokens)' : 'User Device Tokens'}</span>
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSyncCurrentDevice}
              disabled={isSyncingDevice}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isSyncingDevice ? <PeacockLoader size="xxs" inline variant="white" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>{isSyncingDevice ? (isAr ? 'جاري الربط...' : 'Linking...') : (isAr ? '🔄 مزامنة / ربط الجهاز الحالي' : '🔄 Sync / Link Current Device')}</span>
            </button>
            <span className="px-3 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-black">
              {usersWithFcmCount} / {usersList.length} {isAr ? 'حسابات متصلة' : 'Connected'} • {totalRegisteredDevices} {isAr ? 'جهاز' : 'Devices'}
            </span>
          </div>
        </div>
        {deviceSyncResult && (
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-100 text-xs font-bold text-emerald-800 flex items-center gap-2 animate-in fade-in">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{deviceSyncResult}</span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-slate-100/70 text-slate-600 font-extrabold border-b border-slate-200">
              <tr>
                <th className="p-3 text-start">{isAr ? 'المستخدم / الدور' : 'User / Role'}</th>
                <th className="p-3 text-start">{isAr ? 'الأجهزة المسجلة' : 'Devices'}</th>
                <th className="p-3 text-start">{isAr ? 'توكنات FCM' : 'FCM Tokens'}</th>
                <th className="p-3 text-center">{isAr ? 'حالة الإشعارات' : 'Push Status'}</th>
                <th className="p-3 text-start">{isAr ? 'آخر نشاط' : 'Last Synced'}</th>
                <th className="p-3 text-end">{isAr ? 'إجراءات الفحص والتجربة' : 'Direct Test Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usersList.map((user) => {
                const devices = getUserFcmDevices(user);
                const deviceCount = devices.length;
                const latestActive = getLatestDeviceActive(user, devices);
                const isCurrent = user.id === currentUser?.id;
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
                              <span className="px-1.5 py-0.2 bg-emerald-500 text-white rounded text-[10px] font-black">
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
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800">
                            {deviceCount}
                          </span>
                          {devices.map((dev) => {
                            const isMobile = /iOS|iPhone|iPad|Android/i.test(dev.deviceType || '');
                            return (
                              <span
                                key={dev.token}
                                title={dev.browser ? `${dev.deviceType} (${dev.browser})` : dev.deviceType}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-100"
                              >
                                {isMobile ? <Smartphone className="h-3 w-3" /> : <Laptop className="h-3 w-3" />}
                                <span>{dev.deviceType || 'Web'}</span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">{isAr ? 'لم يسجل جهازاً بعد' : 'No device registered'}</span>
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
                              +{deviceCount - 2} {isAr ? 'جهاز إضافي' : 'more'}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>

                    <td className="p-3 text-center">
                      {deviceCount > 0 || user.pushEnabled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{isAr ? 'مفعل ✓' : 'Active'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">
                          <span>{isAr ? 'غير مفعل' : 'Inactive'}</span>
                        </span>
                      )}
                    </td>

                    <td className="p-3 text-[11px] text-slate-400">
                      {latestActive
                        ? latestActive.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : '—'}
                    </td>

                    <td className="p-3 text-end">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDispatchPush(user)}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white rounded-lg font-bold text-[10px] transition cursor-pointer border border-emerald-200 hover:border-transparent flex items-center gap-1"
                          title={isAr ? 'إرسال إشعار فوري للجهاز' : 'Send Push to this device'}
                        >
                          <Smartphone className="h-3 w-3" />
                          <span>{isAr ? 'إشعار فوري 📲' : 'Push'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDispatchInAppAction(user)}
                          className="px-2.5 py-1 bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-white rounded-lg font-bold text-[10px] transition cursor-pointer border border-amber-200 hover:border-transparent flex items-center gap-1"
                          title={isAr ? 'إرسال مهمة في القائمة المعلقة' : 'Send in-app action'}
                        >
                          <ClipboardCheck className="h-3 w-3" />
                          <span>{isAr ? 'إجراء معلق 📋' : 'Action'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. General Notification Policies & App Settings */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
              <Sliders className="h-5 w-5" />
            </div>
            <div>
              <h3
                className="font-extrabold text-base text-slate-900"
                title={isAr
                  ? 'تهيئة الرنين الحركي والصوتي وسياسات انتهاء صلاحية المهام المعلقة على مستوى النظام'
                  : 'Configure system-wide sound chimes, mobile haptic vibration, and action expiration thresholds'}
              >
                {isAr ? 'سياسات الإشعارات والتنبيهات' : 'Notification Policies'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveGeneralConfig}
            disabled={isSavingConfig}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSavingConfig ? <PeacockLoader size="xxs" inline variant="white" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{configSaveSuccess ? (isAr ? 'تم الحفظ بنجاح ✓' : 'Saved ✓') : (isAr ? 'حفظ إعدادات المنظومة' : 'Save Policies')}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          {/* Sound Toggle */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-white text-indigo-600 rounded-lg shadow-2xs border border-slate-100">
                <Volume2 className="h-4 w-4" />
              </div>
              <div title={isAr ? 'نغمة ثنائية النغمات Web Audio' : 'Dual-harmonic synthesized chime'}>
                <p className="font-bold text-slate-900">{isAr ? 'رنين التنبيه الصوتي' : 'Audio Chime'}</p>
              </div>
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

          {/* Vibration Toggle */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-white text-indigo-600 rounded-lg shadow-2xs border border-slate-100">
                <Vibrate className="h-4 w-4" />
              </div>
              <div title={isAr ? 'رد فعل حركي Haptic للأجهزة المحمولة' : 'Haptic feedback on mobile devices'}>
                <p className="font-bold text-slate-900">{isAr ? 'الاهتزاز الحركي للهواتف' : 'Mobile Vibration'}</p>
              </div>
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

          {/* Web Push Gateway */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-white text-indigo-600 rounded-lg shadow-2xs border border-slate-100">
                <Radio className="h-4 w-4" />
              </div>
              <div>
                <p className="font-bold text-slate-900">{isAr ? 'بوابة إشعارات الويب' : 'Web Push Gateway'}</p>
                <p className="text-[10px] text-slate-500">{isAr ? 'إرسال الإشعارات أثناء قفل الشاشة' : 'Push alerts to off-screen phones'}</p>
              </div>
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

          {/* Action Expiry */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <div>
              <p className="font-bold text-slate-900">{isAr ? 'صلاحية الإجراءات المعلقة' : 'Action Auto-Expire'}</p>
              <p className="text-[10px] text-slate-500">{isAr ? 'المدة قبل تصنيف المهمة كمتعطلة' : 'Hours before marking overdue'}</p>
            </div>
            <select
              value={generalConfig.actionAutoExpireHours}
              onChange={(e) => setGeneralConfig((p) => ({ ...p, actionAutoExpireHours: Number(e.target.value) }))}
              className="p-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
            >
              <option value={24}>24 {isAr ? 'ساعة' : 'Hours'}</option>
              <option value={48}>48 {isAr ? 'ساعة' : 'Hours'}</option>
              <option value={72}>72 {isAr ? 'ساعة' : 'Hours'}</option>
              <option value={168}>7 {isAr ? 'أيام' : 'Days'}</option>
            </select>
          </div>

          {/* Retention */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between sm:col-span-2 lg:col-span-1">
            <div>
              <p className="font-bold text-slate-900">{isAr ? 'أرشفة سجل الإشعارات' : 'Notification Retention'}</p>
              <p className="text-[10px] text-slate-500">{isAr ? 'المدة الزمنية للاحتفاظ بالإشعارات القديمة' : 'Days to keep past alerts'}</p>
            </div>
            <select
              value={generalConfig.notificationRetentionDays}
              onChange={(e) => setGeneralConfig((p) => ({ ...p, notificationRetentionDays: Number(e.target.value) }))}
              className="p-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
            >
              <option value={15}>15 {isAr ? 'يوم' : 'Days'}</option>
              <option value={30}>30 {isAr ? 'يوم' : 'Days'}</option>
              <option value={60}>60 {isAr ? 'يوم' : 'Days'}</option>
              <option value={90}>90 {isAr ? 'يوم' : 'Days'}</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. Universal Interactive Push Dispatcher / Tester */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                <Send className="h-5 w-5 text-emerald-600" />
                <span>{isAr ? 'أداة الإرسال والاختبار المباشر للإشعارات' : 'Universal Push Dispatcher & Tester'}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'قم بتركيب أي إشعار مخصص واختبر وصوله ورنينه على الهاتف المقفل أو المتصفح مباشرة'
                  : 'Compose and dispatch customized push alerts to verify mobile off-screen arrival'}
              </p>
            </div>

            {/* Presets */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-bold">
              <button
                type="button"
                onClick={() => handleSelectPreset('fg_inward')}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  notificationPreset === 'fg_inward' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {isAr ? 'منتج تام (FG)' : 'FG Inward'}
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset('po_approval')}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  notificationPreset === 'po_approval' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {isAr ? 'مشتريات (PO)' : 'PO Approval'}
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset('stock_transfer')}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  notificationPreset === 'stock_transfer' ? 'bg-white text-amber-700 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {isAr ? 'تحويل مخزن (TRN)' : 'Transfer'}
              </button>
            </div>
          </div>

          {/* Form Fields */}
          <div className="space-y-4 text-xs">
            {/* Target Mode */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">
                {isAr ? '١. وجهة الإرسال (Target Audience):' : '1. Target Audience:'}
              </label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setTargetMode('user')}
                  className={`p-2.5 rounded-xl border font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    targetMode === 'user'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Smartphone className="h-4 w-4" />
                  <span>{isAr ? 'مستخدم محدد' : 'Specific User'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTargetMode('role')}
                  className={`p-2.5 rounded-xl border font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    targetMode === 'role'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Shield className="h-4 w-4" />
                  <span>{isAr ? 'حسب الدور' : 'By Role'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTargetMode('broadcast')}
                  className={`p-2.5 rounded-xl border font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    targetMode === 'broadcast'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Radio className="h-4 w-4" />
                  <span>{isAr ? 'بث للجميع' : 'Broadcast All'}</span>
                </button>
              </div>
            </div>

            {/* Target Selectors */}
            {targetMode === 'user' && (
              <div className="space-y-2">
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'اختر المستخدم المستهدف:' : 'Select Target User:'}
                </label>
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
                >
                  {usersList.map((u) => {
                    const devices = getUserFcmDevices(u);
                    return (
                      <option key={u.id} value={u.id}>
                        {isAr ? (u.nameAr || u.name || u.id) : (u.name || u.id)} ({u.role || 'user'}) — {devices.length > 0 ? `${devices.length} ${isAr ? 'جهاز' : 'device(s)'} (FCM Ready)` : (isAr ? 'بدون أجهزة' : 'No Device Registered')}
                      </option>
                    );
                  })}
                </select>

                {(() => {
                  const targetUser = usersList.find((u) => u.id === selectedUserId);
                  if (!targetUser) return null;
                  const devices = getUserFcmDevices(targetUser);
                  if (devices.length > 0) {
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-bold">
                        <span className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          <span>
                            {isAr ? 'جاهز للاستقبال عبر FCM:' : 'Target Ready (FCM):'}{' '}
                            {devices.length} {isAr ? 'جهاز' : 'device(s)'}
                          </span>
                        </span>
                        <CopyableCode
                          code={devices[0].token}
                          label={truncateToken(devices[0].token)}
                          className="text-[10px] text-emerald-700"
                        />
                      </div>
                    );
                  } else {
                    return (
                      <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 font-medium">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span>{isAr ? 'هذا المستخدم لم يسجل جهازاً بعد. قم بتسجيل الدخول بهذا الحساب على الهاتف واضغط "ربط هذا الجهاز".' : 'This user has no registered FCM device token yet. Log in on their phone to link.'}</span>
                      </div>
                    );
                  }
                })()}
              </div>
            )}

            {targetMode === 'role' && (
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'اختر الدور المستهدف:' : 'Select Target Role:'}
                </label>
                <select
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
                >
                  <option value="general_admin">general_admin (المسؤول العام)</option>
                  <option value="finished_goods_custodian">finished_goods_custodian (أمين المنتج التام)</option>
                  <option value="purchasing_manager">purchasing_manager (مدير المشتريات)</option>
                  <option value="warehouse_keeper">warehouse_keeper (أمين المستودع)</option>
                  <option value="storekeeper">storekeeper (مسؤول المخزن)</option>
                </select>
              </div>
            )}

            {/* Titles */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'عنوان الإشعار (عربي):' : 'Title (Arabic):'}
                </label>
                <input
                  type="text"
                  value={customTitleAr}
                  onChange={(e) => setCustomTitleAr(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'عنوان الإشعار (إنجليزي):' : 'Title (English):'}
                </label>
                <input
                  type="text"
                  value={customTitleEn}
                  onChange={(e) => setCustomTitleEn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-bold font-sans"
                />
              </div>
            </div>

            {/* Messages */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'نص الرسالة (عربي):' : 'Message (Arabic):'}
                </label>
                <textarea
                  rows={2}
                  value={customMessageAr}
                  onChange={(e) => setCustomMessageAr(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-medium"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'نص الرسالة (إنجليزي):' : 'Message (English):'}
                </label>
                <textarea
                  rows={2}
                  value={customMessageEn}
                  onChange={(e) => setCustomMessageEn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-medium font-sans"
                />
              </div>
            </div>

            {/* Target Tab */}
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isAr ? 'التبويب المستهدف عند الضغط على الإشعار:' : 'Deep-Link Routing Tab:'}
              </label>
              <select
                value={customTargetTab}
                onChange={(e) => setCustomTargetTab(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
              >
                <option value="fg_inward">fg_inward (استلام المنتج التام)</option>
                <option value="orders">orders (أوامر الشراء PO)</option>
                <option value="receipts">receipts (أذون استلام الخامات GRN)</option>
                <option value="transfers">transfers (تحويلات المخازن TRN)</option>
                <option value="work_orders">work_orders (أوامر التشغيل والإنتاج)</option>
                <option value="landing">landing (الشاشة الرئيسية)</option>
              </select>
            </div>

            {/* Submit Button */}
            <button
              type="button"
              onClick={() => handleDispatchPush()}
              disabled={isSending}
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl font-extrabold text-sm shadow-md shadow-emerald-700/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-4.5 w-4.5" />
              <span>{isSending ? (isAr ? 'جارِ الإرسال...' : 'Dispatching...') : (isAr ? '🚀 إرسال الإشعار وتجربة الرنين الفوري' : '🚀 Dispatch Live Push & Test Off-Screen')}</span>
            </button>
          </div>
        </div>

        {/* Console / Diagnostics Output */}
        <div className="bg-slate-900 text-slate-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between border border-slate-800 font-mono text-xs">
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <span className="font-bold text-emerald-400 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span>FCM Live Console</span>
              </span>
              <span className="text-[10px] text-slate-500 font-sans">
                {lastResponse?.timestamp || 'Idle'}
              </span>
            </div>

            {lastResponse ? (
              <div className="space-y-3 overflow-y-auto max-h-[380px] p-2.5 bg-slate-950/80 rounded-xl border border-slate-800/80">
                <p className="text-[11px] font-bold text-slate-300">
                  Status:{' '}
                  {lastResponse.result?.error
                    ? '🔴 Error'
                    : lastResponse.result?.skipped
                    ? '🟡 Skipped (No Targets)'
                    : '🟢 Dispatched via Admin SDK'}
                </p>
                <div className="grid grid-cols-3 gap-1.5 text-center font-sans">
                  <div className="bg-emerald-950/60 border border-emerald-800/60 rounded-lg py-1.5 px-1">
                    <div className="text-sm font-black text-emerald-400 font-mono">
                      {lastResponse.result?.sentCount ?? 0}
                    </div>
                    <div className="text-[9px] text-emerald-200/80 font-bold">sentCount</div>
                  </div>
                  <div className="bg-rose-950/60 border border-rose-800/60 rounded-lg py-1.5 px-1">
                    <div className="text-sm font-black text-rose-400 font-mono">
                      {lastResponse.result?.failedCount ?? 0}
                    </div>
                    <div className="text-[9px] text-rose-200/80 font-bold">failedCount</div>
                  </div>
                  <div className="bg-amber-950/60 border border-amber-800/60 rounded-lg py-1.5 px-1">
                    <div className="text-sm font-black text-amber-400 font-mono">
                      {lastResponse.result?.prunedCount ?? 0}
                    </div>
                    <div className="text-[9px] text-amber-200/80 font-bold">prunedCount</div>
                  </div>
                </div>
                <pre className="text-[10px] text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(lastResponse.result, null, 2)}
                </pre>
              </div>
            ) : (
              <div className="py-16 text-center text-slate-500 space-y-2">
                <Radio className="h-8 w-8 mx-auto text-slate-700" />
                <p className="text-xs">{isAr ? 'بانتظار إرسال تنبيه...' : 'Waiting for test dispatch...'}</p>
                <p className="text-[10px] text-slate-600">
                  {isAr ? 'سيظهر هنا الرد المباشر الصادر من Firebase Cloud Messaging' : 'Real-time FCM Admin SDK response logs will appear here'}
                </p>
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800 text-[10px] text-slate-500 font-sans leading-relaxed">
            <p className="font-bold text-slate-400 mb-0.5">💡 iPhone Off-Screen Test Note:</p>
            <p>
              Lock your iPhone screen immediately after clicking dispatch. Firebase Cloud Messaging (FCM) pushes via Web Push / APNs using server-side Admin SDK and auto-prunes stale tokens.
            </p>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* WORKFLOW EVENT ROUTING MATRIX (5 OPERATIONAL MODULES — PHASE 2A)      */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h3
                className="text-base font-black text-slate-900"
                title={isAr
                  ? 'توجيه تلقائي للمستخدمين النشطين أصحاب الصلاحية أو تخصيص لأقسام محددة مع تحكم مستقل في تضمين المدير العام لكل حدث.'
                  : 'Auto-route to active system users holding the required 3-layer permission, or override per department with per-event General Admin toggles.'}
              >
                {isAr ? 'مصفوفة توجيه الإشعارات' : 'Notification Routing Matrix'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            disabled={isSavingRouting}
            onClick={handleSaveRoutingMatrix}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
          >
            {routingSaveSuccess ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            <span>
              {isSavingRouting
                ? (isAr ? 'جاري الحفظ...' : 'Saving...')
                : routingSaveSuccess
                ? (isAr ? 'تم حفظ مصفوفة التوجيه ✓' : 'Routing Saved ✓')
                : (isAr ? 'حفظ قواعد التوجيه' : 'Save Routing Rules')}
            </span>
          </button>
        </div>

        {/* 5 Module Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {WORKFLOW_MODULE_GROUPS.map((grp) => {
            const active = routingModuleFilter === grp.id;
            const count = WORKFLOW_EVENT_CATALOG.filter((ev) => ev.module === grp.id).length;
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
                <span className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] ${active ? 'bg-white/20 text-white' : 'bg-white text-slate-500'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Events List */}
        <div className="space-y-2.5">
          {WORKFLOW_EVENT_CATALOG.filter((ev) => ev.module === routingModuleFilter).map((ev) => {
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
            });

            return (
              <div
                key={ev.key}
                className={`p-3.5 rounded-2xl border transition space-y-2.5 ${
                  isEnabled ? 'bg-slate-50/70 border-slate-200' : 'bg-slate-100/60 border-slate-200 opacity-60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                          ev.kind === 'action_required'
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-sky-100 text-sky-900 border-sky-300'
                        }`}
                      >
                        {ev.kind === 'action_required'
                          ? (isAr ? 'مهمة مطلوبة (Task)' : 'Action Required')
                          : (isAr ? 'إشعار (Notification)' : 'Notification')}
                      </span>
                      <span className="text-xs font-black text-slate-900">
                        {isAr ? ev.labelAr : ev.labelEn}
                      </span>
                      {ev.requiredPermission && (
                        <span className="font-mono text-[10px] text-slate-400">
                          ({ev.requiredPermission.tabId}.{ev.requiredPermission.actionKey})
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live Resolved Audience Preview */}
                  <div className="flex flex-wrap items-center gap-2">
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
                        {preview.resolvedUsers.length}{' '}
                        {isAr ? 'مستلم نشط' : 'active recipients'}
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
                      {/* Routing Mode Switch */}
                      <select
                        value={mode}
                        onChange={(e) => updateEventRule(ev.key, { mode: e.target.value })}
                        className="px-2.5 py-1 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-slate-800"
                      >
                        <option value="auto_permission">
                          {isAr ? 'تلقائي حسب الصلاحية (3-Layer)' : 'Auto by 3-Layer Permission'}
                        </option>
                        <option value="custom">
                          {isAr ? 'توجيه مخصص لأقسام محددة' : 'Custom Department Override'}
                        </option>
                      </select>

                      {/* Per-Event Include General Admins Toggle */}
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeGM}
                          onChange={(e) => updateEventRule(ev.key, { includeGeneralAdmins: e.target.checked })}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>{isAr ? 'تضمين المدير العام' : 'Include General Admins'}</span>
                      </label>
                    </div>

                    {/* Department Selector Pills (for Custom Override or additional dept scoping) */}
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
          })}
        </div>
      </div>
    </div>
  );
}

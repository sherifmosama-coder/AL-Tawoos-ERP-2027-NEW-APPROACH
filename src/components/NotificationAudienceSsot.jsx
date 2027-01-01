import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import {
  collection,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  Search,
  Save,
  RotateCcw,
  Users,
  UserPlus,
  Building2,
  Bell,
  ClipboardCheck,
  Radar,
  Clock,
  Zap,
  Plus,
  BookOpen,
  Play,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  X,
  ChevronDown,
  ChevronUp,
  Layers,
  SlidersHorizontal,
} from 'lucide-react';
import HairlineEmptyState from './HairlineEmptyState';
import CustomEventBuilderModal, { CustomEventSyntaxGuide } from './CustomEventBuilderModal';
import {
  WORKFLOW_MODULE_GROUPS,
  WORKFLOW_EVENT_CATALOG,
  buildActiveSystemUsers,
  resolveTargetUsers,
  getEventAliases,
  getEventTriggerDescription,
  getEffectiveEventKind,
  getRecordScopeMeta,
  isStrictlyRecordScopedEvent,
  isEventRuleCustomized,
} from '../utils/routingEngine';
import { invalidateNotificationsSsotCache } from '../utils/notificationEngine';
import { useNotification } from '../context/NotificationContext';

function MultiUserPicker({
  selectedIds = [],
  activeUsers = [],
  departmentsList = [],
  onChange,
  isAr,
  label,
  accentClass = 'bg-indigo-600 text-white border-indigo-600',
}) {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState('');
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const deptById = useMemo(
    () => Object.fromEntries(departmentsList.map((d) => [d.id, d])),
    [departmentsList]
  );

  const userById = useMemo(
    () => Object.fromEntries(activeUsers.map((u) => [u.id, u])),
    [activeUsers]
  );

  const filteredUsers = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return activeUsers;
    return activeUsers.filter((u) => {
      const hay = `${u.name || ''} ${u.nameAr || ''} ${u.role || ''} ${u.email || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeUsers, queryText]);

  const toggleUser = (uid) => {
    if (selectedIds.includes(uid)) {
      onChange(selectedIds.filter((id) => id !== uid));
    } else {
      onChange([...selectedIds, uid]);
    }
  };

  return (
    <div ref={wrapRef} className="relative space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-dashed border-slate-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/60 text-[11px] font-bold text-slate-700 transition cursor-pointer"
        >
          <UserPlus className="h-3.5 w-3.5 text-indigo-600" />
          <span>{label || (isAr ? 'اختر مستخدمين' : 'Pick users')}</span>
          <span className="px-1.5 py-0.2 rounded-md bg-slate-100 text-slate-600 font-mono text-[10px]">
            {selectedIds.length}
          </span>
        </button>

        {selectedIds.map((uid) => {
          const u = userById[uid];
          const displayName = u ? (isAr ? u.nameAr || u.name : u.name || u.nameAr) : uid;
          return (
            <span
              key={uid}
              className={`inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-lg border text-[10px] font-bold ${accentClass}`}
            >
              <span>{displayName}</span>
              <button
                type="button"
                onClick={() => toggleUser(uid)}
                className="p-0.5 rounded hover:bg-black/15 cursor-pointer"
                title={isAr ? 'إزالة المستخدم' : 'Remove user'}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          );
        })}
      </div>

      {open && (
        <div className="absolute z-40 mt-1 w-72 max-w-[90vw] bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 bg-slate-50/80">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder={isAr ? 'ابحث باسم المستخدم أو الدور...' : 'Search user or role...'}
                className="w-full ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            {filteredUsers.length === 0 ? (
              <p className="p-3 text-center text-[11px] text-slate-400 font-bold">
                {isAr ? 'لا يوجد مستخدمون مطابقون' : 'No matching active users'}
              </p>
            ) : (
              filteredUsers.map((u) => {
                const picked = selectedIds.includes(u.id);
                const firstDept = u.departmentIds?.[0] ? deptById[u.departmentIds[0]] : null;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => toggleUser(u.id)}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-start text-xs transition cursor-pointer ${
                      picked ? 'bg-indigo-50/80 text-indigo-950' : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-bold truncate flex items-center gap-1.5">
                        <span>{isAr ? u.nameAr || u.name : u.name || u.nameAr}</span>
                        {u.isGeneralAdmin && (
                          <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-800 text-[9px] font-black">
                            GM
                          </span>
                        )}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono truncate">
                        {u.role || 'standard'}
                        {firstDept ? ` • ${isAr ? firstDept.nameAr : firstDept.nameEn || firstDept.nameAr}` : ''}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={picked}
                      readOnly
                      className="rounded border-slate-300 text-indigo-600 pointer-events-none shrink-0"
                    />
                  </button>
                );
              })
            )}
          </div>

          <div className="p-2 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-[10px] font-bold">
            <span className="text-slate-500">
              {selectedIds.length} {isAr ? 'محدد' : 'selected'}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white cursor-pointer"
            >
              {isAr ? 'تم' : 'Done'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function NotificationAudienceSsot({ currentUser }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { showAlert, showConfirm } = useNotification();

  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );

  // Live Firestore state
  const [usersList, setUsersList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [employeesList, setEmployeesList] = useState([]);
  const [permsConfig, setPermsConfig] = useState({ departmentOverrides: {}, userOverrides: {} });
  const [savedOverrides, setSavedOverrides] = useState({});
  const [draftOverrides, setDraftOverrides] = useState({});
  const [customEvents, setCustomEvents] = useState([]);
  const [dirtyKeys, setDirtyKeys] = useState(new Set());

  // UI filters
  const [selectedModule, setSelectedModule] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'default' | 'customized' | 'disabled' | 'action_required' | 'notification' | 'watcher'
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedPreviewKey, setExpandedPreviewKey] = useState('');
  const [showGuide, setShowGuide] = useState(false);

  // Save & custom event builder state
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isEventBuilderOpen, setIsEventBuilderOpen] = useState(false);
  const [editingCustomEvent, setEditingCustomEvent] = useState(null);
  const [builderAutoDryRun, setBuilderAutoDryRun] = useState(false);

  useEffect(() => {
    if (!isGeneralAdmin) return;

    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      setUsersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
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
    const unsubConfig = onSnapshot(doc(db, 'system_config', 'notifications_config'), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        const overrides =
          data.eventRoutingOverrides && typeof data.eventRoutingOverrides === 'object'
            ? data.eventRoutingOverrides
            : {};
        setSavedOverrides(overrides);
        setDraftOverrides((prev) => (dirtyKeys.size > 0 ? prev : overrides));
        setCustomEvents(Array.isArray(data.customEvents) ? data.customEvents : []);
      }
    });

    return () => {
      unsubUsers();
      unsubDepts();
      unsubEmps();
      unsubPerms();
      unsubConfig();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGeneralAdmin]);

  const activeUsers = useMemo(
    () => buildActiveSystemUsers({ users: usersList, employees: employeesList, departments: departmentsList }),
    [usersList, employeesList, departmentsList]
  );

  const mergedCatalog = useMemo(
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

  const stats = useMemo(() => {
    let defaultCount = 0;
    let recordScopedCount = 0;
    let customizedCount = 0;
    let disabledCount = 0;
    mergedCatalog.forEach((ev) => {
      const rule = draftOverrides[ev.key];
      if (rule?.enabled === false) {
        disabledCount += 1;
      } else if (isEventRuleCustomized(rule, ev)) {
        customizedCount += 1;
      } else if (isStrictlyRecordScopedEvent(ev.key)) {
        recordScopedCount += 1;
      } else {
        defaultCount += 1;
      }
    });
    return {
      total: mergedCatalog.length,
      defaultCount,
      recordScopedCount,
      customizedCount,
      disabledCount,
    };
  }, [mergedCatalog, draftOverrides]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedCatalog.filter((ev) => {
      if (selectedModule !== 'all' && !q && ev.module !== selectedModule) return false;
      const rule = draftOverrides[ev.key];
      const isDisabled = rule?.enabled === false;
      const isCustomRule = isEventRuleCustomized(rule, ev);
      const isRecordScoped = isStrictlyRecordScopedEvent(ev.key);
      if (statusFilter === 'default' && (isCustomRule || isDisabled || isRecordScoped)) return false;
      if (statusFilter === 'record_scoped' && !isRecordScoped) return false;
      if (statusFilter === 'customized' && (!isCustomRule || isDisabled)) return false;
      if (statusFilter === 'disabled' && !isDisabled) return false;
      if (statusFilter === 'action_required' && getEffectiveEventKind(ev, rule) !== 'action_required') return false;
      if (statusFilter === 'notification' && getEffectiveEventKind(ev, rule) !== 'notification') return false;
      if (statusFilter === 'watcher' && !ev.isSmartWatcher && !ev.isCustom) return false;
      if (!q) return true;
      const aliases = getEventAliases(ev.key).join(' ');
      const hay = `${ev.key} ${aliases} ${ev.labelAr || ''} ${ev.labelEn || ''} ${ev.module || ''} ${ev.requiredPermission?.tabId || ''} ${ev.requiredPermission?.actionKey || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [mergedCatalog, selectedModule, statusFilter, searchQuery, draftOverrides]);

  const groupedEvents = useMemo(() => {
    const groups = [];
    for (const mod of WORKFLOW_MODULE_GROUPS) {
      const items = filteredEvents.filter((ev) => ev.module === mod.id);
      if (items.length > 0) {
        groups.push({ ...mod, items });
      }
    }
    const knownMods = new Set(WORKFLOW_MODULE_GROUPS.map((m) => m.id));
    const others = filteredEvents.filter((ev) => !knownMods.has(ev.module));
    if (others.length > 0) {
      groups.push({ id: 'other', labelAr: 'أحداث أخرى', labelEn: 'Other Events', items: others });
    }
    return groups;
  }, [filteredEvents]);

  const markDirty = useCallback((eventKey) => {
    setDirtyKeys((prev) => {
      const next = new Set(prev);
      next.add(eventKey);
      return next;
    });
    setSaveSuccess(false);
  }, []);

  const updateRule = useCallback(
    (eventKey, patch) => {
      setDraftOverrides((prev) => ({
        ...prev,
        [eventKey]: {
          ...(prev[eventKey] || {}),
          ...patch,
        },
      }));
      markDirty(eventKey);
    },
    [markDirty]
  );

  const resetRuleToDefault = useCallback(
    (ev) => {
      setDraftOverrides((prev) => {
        const next = { ...prev };
        const existingWatcherParams = prev[ev.key]?.watcherParams;
        if (existingWatcherParams) {
          next[ev.key] = { watcherParams: existingWatcherParams };
        } else {
          delete next[ev.key];
        }
        return next;
      });
      markDirty(ev.key);
    },
    [markDirty]
  );

  const setAudienceMode = useCallback(
    (ev, uiMode) => {
      const existing = draftOverrides[ev.key] || {};
      if (uiMode === 'default_3layer') {
        const watcherPart = existing.watcherParams ? { watcherParams: existing.watcherParams } : {};
        setDraftOverrides((prev) => ({
          ...prev,
          [ev.key]: {
            ...watcherPart,
            enabled: true,
            mode: 'auto_permission',
            includeGeneralAdmins: Boolean(ev.defaultIncludeGeneralAdmins),
            departmentIds: [],
            ccUserIds: [],
            userIds: [],
            excludedUserIds: [],
            kindOverride: null,
          },
        }));
        markDirty(ev.key);
      } else if (uiMode === 'three_layer_plus') {
        updateRule(ev.key, {
          enabled: true,
          mode: 'auto_permission',
          userIds: [],
          ccUserIds: Array.isArray(existing.ccUserIds) ? existing.ccUserIds : [],
          departmentIds: Array.isArray(existing.departmentIds) ? existing.departmentIds : [],
        });
      } else if (uiMode === 'custom_only') {
        updateRule(ev.key, {
          enabled: true,
          mode: 'custom',
          userIds: Array.isArray(existing.userIds) ? existing.userIds : [],
          ccUserIds: [],
          departmentIds: Array.isArray(existing.departmentIds) ? existing.departmentIds : [],
        });
      }
    },
    [draftOverrides, markDirty, updateRule]
  );

  const toggleDept = useCallback(
    (eventKey, deptId) => {
      const current = Array.isArray(draftOverrides[eventKey]?.departmentIds)
        ? draftOverrides[eventKey].departmentIds
        : [];
      const next = current.includes(deptId)
        ? current.filter((d) => d !== deptId)
        : [...current, deptId];
      updateRule(eventKey, { departmentIds: next });
    },
    [draftOverrides, updateRule]
  );

  const excludeUserFromEvent = useCallback(
    (eventKey, userId) => {
      const existing = draftOverrides[eventKey] || {};
      const currentExcluded = Array.isArray(existing.excludedUserIds) ? existing.excludedUserIds : [];
      if (currentExcluded.includes(userId)) return;
      const nextExcluded = [...currentExcluded, userId];
      const nextUserIds = Array.isArray(existing.userIds) ? existing.userIds.filter((id) => id !== userId) : existing.userIds;
      const nextCcUserIds = Array.isArray(existing.ccUserIds) ? existing.ccUserIds.filter((id) => id !== userId) : existing.ccUserIds;
      updateRule(eventKey, {
        excludedUserIds: nextExcluded,
        ...(nextUserIds !== undefined ? { userIds: nextUserIds } : {}),
        ...(nextCcUserIds !== undefined ? { ccUserIds: nextCcUserIds } : {}),
      });
    },
    [draftOverrides, updateRule]
  );

  const restoreExcludedUser = useCallback(
    (eventKey, userId) => {
      const currentExcluded = Array.isArray(draftOverrides[eventKey]?.excludedUserIds)
        ? draftOverrides[eventKey].excludedUserIds
        : [];
      updateRule(eventKey, {
        excludedUserIds: currentExcluded.filter((id) => id !== userId),
      });
    },
    [draftOverrides, updateRule]
  );

  const handleSave = async () => {
    if (!isGeneralAdmin) return;
    setIsSaving(true);
    try {
      // Strip pure-default empty entries so Firestore stays compact
      const cleaned = {};
      Object.entries(draftOverrides).forEach(([k, v]) => {
        if (!v || typeof v !== 'object') return;
        const catalogEv = mergedCatalog.find((e) => e.key === k) || null;
        if (isEventRuleCustomized(v, catalogEv) || v.watcherParams) {
          cleaned[k] = v;
        }
      });

      await setDoc(
        doc(db, 'system_config', 'notifications_config'),
        {
          eventRoutingOverrides: cleaned,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'general_admin',
        },
        { mergeFields: ['eventRoutingOverrides', 'updatedAt', 'updatedBy'] }
      );
      invalidateNotificationsSsotCache();
      window.dispatchEvent(new CustomEvent('app_notifications_ssot_updated'));
      setSavedOverrides(cleaned);
      setDraftOverrides(cleaned);
      setDirtyKeys(new Set());
      setSaveSuccess(true);
      showAlert({
        message: isAr
          ? 'تم حفظ مصفوفة توجيه الإشعارات (SSOT) وتفعيلها على جميع وحدات النظام.'
          : 'Notification & Action Audience SSOT saved and active across all modules.',
        variant: 'success',
      });
    } catch (err) {
      console.error('[SSOT] Error saving routing overrides:', err);
      showAlert({
        message: isAr ? `فشل الحفظ: ${err.message}` : `Save failed: ${err.message}`,
        variant: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDiscard = () => {
    setDraftOverrides(savedOverrides);
    setDirtyKeys(new Set());
    setSaveSuccess(false);
  };

  const handleSaveCustomEvent = async (normalizedEvent) => {
    if (!isGeneralAdmin) return;
    const existsIdx = customEvents.findIndex((item) => item.key === normalizedEvent.key);
    const nextList =
      existsIdx >= 0
        ? customEvents.map((item, idx) => (idx === existsIdx ? normalizedEvent : item))
        : [...customEvents, normalizedEvent];
    await setDoc(
      doc(db, 'system_config', 'notifications_config'),
      {
        customEvents: nextList,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'general_admin',
      },
      { mergeFields: ['customEvents', 'updatedAt', 'updatedBy'] }
    );
    invalidateNotificationsSsotCache();
    window.dispatchEvent(new CustomEvent('app_notifications_ssot_updated'));
    showAlert({
      message: isAr ? `تم حفظ الحدث المخصص: ${normalizedEvent.labelAr}` : `Custom event saved: ${normalizedEvent.labelEn}`,
      variant: 'success',
    });
  };

  const handleSaveSmartWatcherParams = async (eventKey, watcherParams) => {
    if (!isGeneralAdmin) return;
    const nextOverrides = {
      ...draftOverrides,
      [eventKey]: {
        ...(draftOverrides[eventKey] || {}),
        watcherParams,
      },
    };
    setDraftOverrides(nextOverrides);
    await setDoc(
      doc(db, 'system_config', 'notifications_config'),
      {
        eventRoutingOverrides: nextOverrides,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'general_admin',
      },
      { mergeFields: ['eventRoutingOverrides', 'updatedAt', 'updatedBy'] }
    );
    invalidateNotificationsSsotCache();
    window.dispatchEvent(new CustomEvent('app_notifications_ssot_updated'));
    showAlert({
      message: isAr ? 'تم حفظ إعدادات المراقب الذكي' : 'Smart Watcher settings saved',
      variant: 'success',
    });
  };

  const handleDeleteCustomEvent = async (ev) => {
    if (!isGeneralAdmin) return;
    const confirmed = await showConfirm({
      title: isAr ? 'حذف الحدث المخصص' : 'Delete Custom Event',
      message: isAr
        ? `حذف الحدث "${ev.labelAr}" نهائياً من السجل الموحّد (SSOT)؟`
        : `Remove custom event "${ev.labelEn}" permanently from the SSOT registry?`,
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
        updatedBy: currentUser?.nameAr || currentUser?.name || currentUser?.id || 'general_admin',
      },
      { mergeFields: ['customEvents', 'updatedAt', 'updatedBy'] }
    );
    invalidateNotificationsSsotCache();
    showAlert({
      message: isAr ? 'تم حذف الحدث المخصص' : 'Custom event deleted',
      variant: 'success',
    });
  };

  // Hard lock for non-General Admin
  if (!isGeneralAdmin) {
    return (
      <div className="p-10 bg-white border border-rose-200 rounded-2xl text-center space-y-3 shadow-xs">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center">
          <Lock className="h-7 w-7 text-rose-600" />
        </div>
        <h3 className="text-base font-black text-slate-900">
          {isAr ? 'قسم مقيّد للمدير العام فقط' : 'Restricted to General Admin Only'}
        </h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          {isAr
            ? 'سجل توجيه الإشعارات والمهام الموحّد (SSOT) متاح للعرض والتعديل للمدير العام فقط لحماية قنوات الاعتماد والتنبيه.'
            : 'The Notification & Action Audience SSOT registry is strictly locked to General Admin to protect approval and alert routing.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-start animate-in fade-in duration-200 pb-24">
      {/* Header Banner */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 border border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-teal-500/20 border border-teal-400/30 text-teal-300 shrink-0">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-black tracking-tight">
                  {isAr ? 'سجل وتوجيه الإشعارات والمهام (SSOT)' : 'Notification & Action Audience (SSOT)'}
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30 text-[10px] font-black">
                  <Lock className="h-3 w-3" />
                  <span>{isAr ? 'المدير العام فقط' : 'General Admin Only'}</span>
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-300 mt-1 max-w-3xl leading-relaxed">
                {isAr
                  ? 'المصدر الوحيد للحقيقة لجميع الإشعارات والمهام المطلوبة عبر كل الوحدات. يبدأ كل حدث افتراضياً بصلاحيات الـ 3 طبقات (مميزة باللون الفيروزي) مع إمكانية تعديل المستهدفين أو إضافة مستخدمين محددين أو تعطيل الحدث.'
                  : 'Single Source of Truth for every notification and action task across all modules. Each event defaults to 3-Layer Permissions (highlighted in teal) and can be customized with specific users, departments, or disabled.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                showGuide
                  ? 'bg-white text-slate-900 border-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{isAr ? 'دليل الصيغ' : 'Syntax Guide'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingCustomEvent(null);
                setBuilderAutoDryRun(false);
                setIsEventBuilderOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'إضافة حدث مخصص' : 'Add Custom Event'}</span>
            </button>
            <button
              type="button"
              disabled={isSaving || dirtyKeys.size === 0}
              onClick={handleSave}
              className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45"
            >
              {saveSuccess ? <CheckCircle2 className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              <span>
                {isSaving
                  ? isAr ? 'جاري الحفظ...' : 'Saving...'
                  : dirtyKeys.size > 0
                  ? `${isAr ? 'حفظ التغييرات' : 'Save Changes'} (${dirtyKeys.size})`
                  : isAr ? 'محفوظ' : 'Saved'}
              </span>
            </button>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-800">
          <div className="bg-slate-800/70 rounded-xl px-3 py-2 border border-slate-700/70 flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-300">{isAr ? 'إجمالي الأحداث' : 'Total Events'}</span>
            <span className="text-base font-black font-mono text-white">{stats.total}</span>
          </div>
          <div className="bg-teal-950/60 rounded-xl px-3 py-2 border border-teal-500/30 flex items-center justify-between">
            <span className="text-[11px] font-bold text-teal-200 inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" />
              <span>{isAr ? 'افتراضي 3 طبقات' : '3-Layer'}</span>
            </span>
            <span className="text-base font-black font-mono text-teal-300">{stats.defaultCount}</span>
          </div>
          <div className="bg-purple-950/60 rounded-xl px-3 py-2 border border-purple-400/30 flex items-center justify-between">
            <span className="text-[11px] font-bold text-purple-200 inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              <span>{isAr ? 'مرتبط بالسجل' : 'Record-Scoped'}</span>
            </span>
            <span className="text-base font-black font-mono text-purple-300">{stats.recordScopedCount}</span>
          </div>
          <div className="bg-indigo-950/60 rounded-xl px-3 py-2 border border-indigo-400/30 flex items-center justify-between">
            <span className="text-[11px] font-bold text-indigo-200 inline-flex items-center gap-1">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{isAr ? 'مخصّص' : 'Customized'}</span>
            </span>
            <span className="text-base font-black font-mono text-indigo-300">{stats.customizedCount}</span>
          </div>
          <div className="bg-rose-950/50 rounded-xl px-3 py-2 border border-rose-400/30 flex items-center justify-between">
            <span className="text-[11px] font-bold text-rose-200">{isAr ? 'معطّل' : 'Disabled'}</span>
            <span className="text-base font-black font-mono text-rose-300">{stats.disabledCount}</span>
          </div>
        </div>
      </div>

      {showGuide && (
        <CustomEventSyntaxGuide
          isAr={isAr}
          onPickRecipe={(preset) => {
            setEditingCustomEvent({ ...preset, key: '' });
            setBuilderAutoDryRun(false);
            setIsEventBuilderOpen(true);
          }}
        />
      )}

      {/* Search + Status Filters + Module Selector */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'ابحث باسم الحدث أو المفتاح أو الصلاحية...' : 'Search event name, key, alias, or permission...'}
              className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            {[
              { id: 'all', label: isAr ? 'الكل' : 'All' },
              { id: 'default', label: isAr ? '3 طبقات' : '3-Layer' },
              { id: 'record_scoped', label: isAr ? 'مرتبط بالسجل' : 'Record-Scoped' },
              { id: 'customized', label: isAr ? 'مخصّص' : 'Customized' },
              { id: 'disabled', label: isAr ? 'معطّل' : 'Disabled' },
              { id: 'action_required', label: isAr ? 'مهام' : 'Actions' },
              { id: 'notification', label: isAr ? 'إشعارات' : 'Notifications' },
              { id: 'watcher', label: isAr ? 'مراقب ذكي' : 'Watchers' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-2.5 py-1.5 rounded-xl border transition cursor-pointer ${
                  statusFilter === pill.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {/* Module Pills */}
        {!searchQuery.trim() && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setSelectedModule('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer inline-flex items-center gap-1.5 ${
                selectedModule === 'all'
                  ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              <span>{isAr ? 'كل الوحدات' : 'All Modules'}</span>
              <span
                className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] ${
                  selectedModule === 'all' ? 'bg-white/20 text-white' : 'bg-white text-slate-500'
                }`}
              >
                {mergedCatalog.length}
              </span>
            </button>

            {WORKFLOW_MODULE_GROUPS.map((grp) => {
              const count = mergedCatalog.filter((ev) => ev.module === grp.id).length;
              const active = selectedModule === grp.id;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => setSelectedModule(grp.id)}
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
      </div>

      {/* Grouped Events List */}
      {groupedEvents.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6">
          <HairlineEmptyState
            compact
            isAr={isAr}
            title={isAr ? 'لا توجد أحداث مطابقة للفلاتر' : 'No events match your current filters'}
          />
        </div>
      ) : (
        <div className="space-y-5">
          {groupedEvents.map((grp) => (
            <section
              key={grp.id}
              className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs"
            >
              <div className="px-4 py-2.5 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-slate-600" />
                  <h3 className="text-xs sm:text-sm font-black text-slate-900">
                    {isAr ? grp.labelAr : grp.labelEn}
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 font-mono text-[10px] font-bold text-slate-600">
                  {grp.items.length}
                </span>
              </div>

              <div className="p-3 space-y-2.5">
                {grp.items.map((ev) => {
                  const rule = draftOverrides[ev.key] || {};
                  const isEnabled = rule.enabled !== false;
                  const customized = isEventRuleCustomized(rule, ev);
                  const mode = rule.mode || 'auto_permission';
                  const ruleDepts = Array.isArray(rule.departmentIds) ? rule.departmentIds : [];
                  const ruleCcUsers = Array.isArray(rule.ccUserIds) ? rule.ccUserIds : [];
                  const ruleUsers = Array.isArray(rule.userIds) ? rule.userIds : [];
                  const ruleExcludedUsers = Array.isArray(rule.excludedUserIds) ? rule.excludedUserIds : [];
                  const triggerText = getEventTriggerDescription(ev, isAr);
                  const effectiveKind = getEffectiveEventKind(ev, rule);
                  const isKindOverridden = effectiveKind !== ev.kind;
                  const canToggleKind = !ev.isSmartWatcher && !ev.isCustom;
                  const recordScopeMeta = getRecordScopeMeta(ev.key);
                  const isRecordScoped = Boolean(recordScopeMeta && !recordScopeMeta.hintOnly);
                  const hasExtras = ruleDepts.length > 0 || ruleCcUsers.length > 0;
                  const uiMode =
                    mode === 'custom'
                      ? 'custom_only'
                      : hasExtras
                      ? 'three_layer_plus'
                      : 'default_3layer';
                  const includeGM =
                    rule.includeGeneralAdmins !== undefined
                      ? Boolean(rule.includeGeneralAdmins)
                      : Boolean(ev.defaultIncludeGeneralAdmins);

                  const preview = isRecordScoped && uiMode !== 'custom_only'
                    ? { resolvedUsers: [], enabled: isEnabled }
                    : resolveTargetUsers({
                        eventKey: ev.key,
                        users: usersList,
                        employees: employeesList,
                        departments: departmentsList,
                        departmentOverrides: permsConfig.departmentOverrides,
                        userOverrides: permsConfig.userOverrides,
                        eventRoutingOverrides: draftOverrides,
                        customEvents,
                      });
                  const extraCcUsersCount = isRecordScoped && uiMode !== 'custom_only'
                    ? ruleCcUsers.length + (includeGM ? activeUsers.filter((u) => u.isGeneralAdmin).length : 0)
                    : 0;
                  const aliases = getEventAliases(ev.key);
                  const isPreviewExpanded = expandedPreviewKey === ev.key;

                  const cardTone = !isEnabled
                    ? 'border-s-4 border-s-rose-400 border-slate-200 bg-slate-100/75 opacity-75'
                    : customized
                    ? 'border-s-4 border-s-indigo-500 border-indigo-200 bg-indigo-50/25'
                    : isRecordScoped
                    ? 'border-s-4 border-s-purple-500 border-purple-200/80 bg-purple-50/20'
                    : 'border-s-4 border-s-teal-500 border-teal-200/80 bg-teal-50/20';

                  return (
                    <div
                      key={ev.key}
                      className={`p-3.5 rounded-xl border transition space-y-2.5 ${cardTone}`}
                    >
                      {/* Row Header */}
                      <div className="flex flex-wrap items-start justify-between gap-2.5">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {/* Kind Switcher (Action ⇄ Notification) for live workflow events */}
                            {canToggleKind ? (
                              <div
                                className={`inline-flex items-center p-0.5 rounded-lg border text-[10px] font-black ${
                                  isKindOverridden
                                    ? 'bg-white border-indigo-300 ring-1 ring-indigo-200'
                                    : 'bg-white border-slate-200'
                                }`}
                                title={
                                  isAr
                                    ? 'بدّل بين مهمة مطلوبة (Action) وإشعار فقط (Notification)'
                                    : 'Switch between Action Required and Notification only'
                                }
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRule(ev.key, {
                                      kindOverride: ev.kind === 'action_required' ? null : 'action_required',
                                    })
                                  }
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition cursor-pointer ${
                                    effectiveKind === 'action_required'
                                      ? 'bg-amber-100 text-amber-900 shadow-2xs'
                                      : 'text-slate-400 hover:text-slate-700'
                                  }`}
                                >
                                  <ClipboardCheck className="h-3 w-3" />
                                  <span>{isAr ? 'مهمة' : 'Action'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRule(ev.key, {
                                      kindOverride: ev.kind === 'notification' ? null : 'notification',
                                    })
                                  }
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition cursor-pointer ${
                                    effectiveKind === 'notification'
                                      ? 'bg-sky-100 text-sky-900 shadow-2xs'
                                      : 'text-slate-400 hover:text-slate-700'
                                  }`}
                                >
                                  <Bell className="h-3 w-3" />
                                  <span>{isAr ? 'إشعار' : 'Notif'}</span>
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                                  effectiveKind === 'action_required'
                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                    : 'bg-sky-100 text-sky-900 border-sky-300'
                                }`}
                                title={
                                  ev.isSmartWatcher
                                    ? (isAr ? 'يُدار عبر المراقب الذكي' : 'Managed by Smart Watcher')
                                    : (isAr ? 'عدّل النوع من نافذة الحدث المخصص' : 'Edit kind inside custom event builder')
                                }
                              >
                                {effectiveKind === 'action_required' ? (
                                  <ClipboardCheck className="h-3 w-3" />
                                ) : (
                                  <Bell className="h-3 w-3" />
                                )}
                                <span>
                                  {effectiveKind === 'action_required'
                                    ? isAr ? 'مهمة مطلوبة' : 'Action'
                                    : isAr ? 'إشعار' : 'Notification'}
                                </span>
                              </span>
                            )}
                            {isKindOverridden && (
                              <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded-md">
                                {isAr
                                  ? `الأصل: ${ev.kind === 'action_required' ? 'مهمة' : 'إشعار'}`
                                  : `default: ${ev.kind === 'action_required' ? 'Action' : 'Notif'}`}
                              </span>
                            )}

                            {/* 3-Layer Default vs Record-Scoped vs Customized vs Disabled Badge */}
                            {!isEnabled ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                                <ShieldAlert className="h-3 w-3" />
                                <span>{isAr ? 'معطّل' : 'Disabled'}</span>
                              </span>
                            ) : customized ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300">
                                <SlidersHorizontal className="h-3 w-3" />
                                <span>{isAr ? 'مخصّص' : 'Customized'}</span>
                              </span>
                            ) : isRecordScoped ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-300">
                                <Users className="h-3 w-3" />
                                <span>{isAr ? 'مرتبط بالسجل' : 'Record-Scoped'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-teal-100 text-teal-900 border border-teal-300">
                                <Layers className="h-3 w-3" />
                                <span>{isAr ? 'افتراضي: 3 طبقات' : '3-Layer Default'}</span>
                              </span>
                            )}

                            {ev.isSmartWatcher && !ev.isCustom && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-violet-100 text-violet-800 border border-violet-200">
                                <Radar className="h-3 w-3" />
                                <span>{isAr ? 'مراقب ذكي' : 'Smart Watcher'}</span>
                              </span>
                            )}
                            {ev.isCustom && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-200">
                                {ev.triggerType === 'scheduled_condition' ? (
                                  <Clock className="h-3 w-3" />
                                ) : (
                                  <Zap className="h-3 w-3" />
                                )}
                                <span>{isAr ? 'حدث مخصص' : 'Custom'}</span>
                              </span>
                            )}

                            {dirtyKeys.has(ev.key) && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500 text-white text-[9px] font-black">
                                {isAr ? 'غير محفوظ' : 'Unsaved'}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-xs sm:text-sm font-black text-slate-900">
                              {isAr ? ev.labelAr : ev.labelEn}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">{ev.key}</span>
                          </div>

                          {triggerText && (
                            <p className="text-[11px] text-slate-600 leading-snug">
                              {triggerText}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 text-[10px]">
                            {ev.requiredPermission?.tabId && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white border border-teal-200 font-mono text-teal-800">
                                <Layers className="h-2.5 w-2.5" />
                                <span>
                                  {ev.requiredPermission.tabId}
                                  {ev.requiredPermission.actionKey ? `.${ev.requiredPermission.actionKey}` : ''}
                                </span>
                              </span>
                            )}
                            {recordScopeMeta && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-bold ${
                                  recordScopeMeta.hintOnly
                                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                                    : 'bg-purple-50 border-purple-200 text-purple-800'
                                }`}
                                title={isAr ? recordScopeMeta.detailAr : recordScopeMeta.detailEn}
                              >
                                <Users className="h-2.5 w-2.5" />
                                <span>
                                  {isAr ? recordScopeMeta.shortAr : recordScopeMeta.shortEn}
                                </span>
                              </span>
                            )}
                            {aliases.length > 0 && (
                              <span className="font-mono text-slate-400">
                                {isAr ? 'أسماء بديلة:' : 'aliases:'} {aliases.join(', ')}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Right-side actions */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {(ev.isCustom || ev.isSmartWatcher) && (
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
                                className="p-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200 cursor-pointer"
                              >
                                <Play className="h-3 w-3" />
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
                                title={isAr ? 'إعداد المعلمات' : 'Configure parameters'}
                                className="px-2 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 cursor-pointer inline-flex items-center gap-1 text-[10px] font-bold"
                              >
                                <Edit3 className="h-3 w-3" />
                                {!ev.isCustom && <span>{isAr ? 'إعداد' : 'Config'}</span>}
                              </button>
                              {ev.isCustom && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomEvent(ev)}
                                  title={isAr ? 'حذف الحدث' : 'Delete custom event'}
                                  className="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          )}

                          {/* Live Audience Preview Toggle */}
                          <button
                            type="button"
                            onClick={() => setExpandedPreviewKey(isPreviewExpanded ? '' : ev.key)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-black border cursor-pointer transition ${
                              !isEnabled
                                ? 'bg-slate-200 text-slate-500 border-slate-300'
                                : isRecordScoped && uiMode !== 'custom_only'
                                ? 'bg-purple-50 hover:bg-purple-100 text-purple-900 border-purple-200'
                                : preview.resolvedUsers.length > 0
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                            }`}
                            title={isAr ? 'عرض المستخدمين المستلمين حالياً' : 'Show live resolved recipients'}
                          >
                            {!isRecordScoped && preview.resolvedUsers.length === 0 && isEnabled ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <Users className="h-3 w-3" />
                            )}
                            <span>
                              {!isEnabled
                                ? (isAr ? '0 مستلم' : '0 users')
                                : isRecordScoped && uiMode !== 'custom_only'
                                ? `${isAr ? 'تلقائي' : 'Dynamic'}: ${isAr ? recordScopeMeta.shortAr : recordScopeMeta.shortEn}${
                                    extraCcUsersCount > 0 ? ` +${extraCcUsersCount}` : ''
                                  }${ruleDepts.length > 0 ? ` +${ruleDepts.length}${isAr ? ' قسم' : 'd'}` : ''}`
                                : `${preview.resolvedUsers.length} ${isAr ? 'مستلم' : 'users'}${
                                    ruleExcludedUsers.length > 0 ? ` (-${ruleExcludedUsers.length})` : ''
                                  }`}
                            </span>
                            {isPreviewExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                          </button>

                          {customized && (
                            <button
                              type="button"
                              onClick={() => resetRuleToDefault(ev)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold transition cursor-pointer"
                              title={isAr ? 'إعادة إلى افتراضي الـ 3 طبقات' : 'Reset to 3-Layer Default'}
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>{isAr ? 'استعادة' : 'Reset'}</span>
                            </button>
                          )}

                          {/* Master Enable Toggle */}
                          <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={(e) => updateRule(ev.key, { enabled: e.target.checked })}
                              className="rounded border-slate-300 text-teal-600"
                            />
                            <span>{isAr ? 'مفعّل' : 'Active'}</span>
                          </label>
                        </div>
                      </div>

                      {/* Editing Controls */}
                      {isEnabled && (
                        <div className="pt-2.5 border-t border-slate-200/70 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="inline-flex items-center bg-white border border-slate-200 p-0.5 rounded-xl text-[11px] font-bold">
                              {[
                                {
                                  id: 'default_3layer',
                                  label: isRecordScoped
                                    ? (isAr ? 'صاحب السجل فقط' : 'Record Owner Only')
                                    : (isAr ? '3 طبقات (افتراضي)' : '3-Layer Default'),
                                },
                                {
                                  id: 'three_layer_plus',
                                  label: isRecordScoped
                                    ? (isAr ? 'صاحب السجل + CC' : 'Owner + Extra CC')
                                    : (isAr ? '3 طبقات + إضافي' : '3-Layer + Extra'),
                                },
                                { id: 'custom_only', label: isAr ? 'مستخدمون / أقسام فقط' : 'Custom Only' },
                              ].map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setAudienceMode(ev, opt.id)}
                                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                                    uiMode === opt.id
                                      ? opt.id === 'default_3layer'
                                        ? 'bg-teal-600 text-white shadow-2xs'
                                        : 'bg-indigo-600 text-white shadow-2xs'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>

                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={includeGM}
                                onChange={(e) => updateRule(ev.key, { includeGeneralAdmins: e.target.checked })}
                                className="rounded border-slate-300 text-indigo-600"
                              />
                              <span>{isAr ? 'تضمين المدير العام' : 'Include General Admins'}</span>
                            </label>
                          </div>

                          {/* Extra Users/Depts (3-Layer + Extra) or Exclusive Users/Depts (Custom Only) */}
                          {(uiMode === 'three_layer_plus' || uiMode === 'custom_only') && (
                            <div className="p-2.5 rounded-xl bg-white/90 border border-slate-200 space-y-2.5">
                              <div className="space-y-1">
                                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wide">
                                  {uiMode === 'custom_only'
                                    ? isAr ? 'المستخدمون المستهدفون حصرياً' : 'Target Users (Exclusive)'
                                    : isAr ? 'مستخدمون إضافيون (CC فوق الـ 3 طبقات)' : 'Extra Users (CC on top of 3-Layer)'}
                                </p>
                                <MultiUserPicker
                                  selectedIds={uiMode === 'custom_only' ? ruleUsers : ruleCcUsers}
                                  activeUsers={activeUsers}
                                  departmentsList={departmentsList}
                                  isAr={isAr}
                                  label={
                                    uiMode === 'custom_only'
                                      ? isAr ? 'تحديد المستخدمين' : 'Select Target Users'
                                      : isAr ? 'إضافة مستخدمين' : 'Add Extra Users'
                                  }
                                  accentClass={
                                    uiMode === 'custom_only'
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'bg-teal-600 text-white border-teal-600'
                                  }
                                  onChange={(ids) =>
                                    updateRule(
                                      ev.key,
                                      uiMode === 'custom_only' ? { userIds: ids } : { ccUserIds: ids }
                                    )
                                  }
                                />
                              </div>

                              <div className="space-y-1">
                                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wide">
                                  {uiMode === 'custom_only'
                                    ? isAr ? 'الأقسام المستهدفة' : 'Target Departments'
                                    : isAr ? 'أقسام إضافية' : 'Extra Departments'}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {departmentsList.map((d) => {
                                    const picked = ruleDepts.includes(d.id);
                                    return (
                                      <button
                                        key={d.id}
                                        type="button"
                                        onClick={() => toggleDept(ev.key, d.id)}
                                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold transition cursor-pointer ${
                                          picked
                                            ? 'bg-slate-900 text-white border-slate-900'
                                            : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                                        }`}
                                      >
                                        {isAr ? d.nameAr : d.nameEn || d.nameAr}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Live Resolved Recipients Drawer (with 1-click remove / restore for any default user) */}
                      {isPreviewExpanded && (
                        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
                          {isRecordScoped && uiMode !== 'custom_only' ? (
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-bold text-purple-900">
                                {isAr ? recordScopeMeta.detailAr : recordScopeMeta.detailEn}
                              </p>
                              {(ruleCcUsers.length > 0 || ruleDepts.length > 0 || includeGM) && (
                                <p className="text-[10px] font-bold text-slate-600">
                                  {isAr ? 'إضافات CC مفعّلة:' : 'Active CC extras:'}{' '}
                                  {[
                                    includeGM ? (isAr ? 'المدير العام' : 'General Admins') : '',
                                    ruleCcUsers.length > 0 ? `${ruleCcUsers.length} ${isAr ? 'مستخدم' : 'user(s)'}` : '',
                                    ruleDepts.length > 0 ? `${ruleDepts.length} ${isAr ? 'قسم' : 'dept(s)'}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' • ')}
                                </p>
                              )}
                            </div>
                          ) : (
                            <>
                              {recordScopeMeta?.hintOnly && (
                                <p className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                                  {isAr ? recordScopeMeta.detailAr : recordScopeMeta.detailEn}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-black text-slate-500">
                                <span>
                                  {isAr
                                    ? 'المستلمون الفعليون الآن (اضغط × لاستبعاد أي مستخدم افتراضي):'
                                    : 'Live Resolved Recipients (click × to remove any default user):'}
                                </span>
                                <span className="font-mono text-slate-700">{preview.resolvedUsers.length}</span>
                              </div>
                              {!isEnabled ? (
                                <p className="text-[11px] font-bold text-rose-600">
                                  {isAr ? 'الحدث معطّل — لن يتم إرسال أي إشعار أو مهمة.' : 'Event disabled — no alerts or tasks will be dispatched.'}
                                </p>
                              ) : preview.resolvedUsers.length === 0 ? (
                                <p className="text-[11px] font-bold text-rose-600">
                                  {isAr
                                    ? 'تحذير: لا يوجد أي مستلم مطابق حالياً! اختر مستخدمين أو استعد المستبعدين أو فعّل المدير العام.'
                                    : 'Warning: No active users match this rule right now! Select users, restore excluded users, or enable General Admins.'}
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {preview.resolvedUsers.map((u) => (
                                    <span
                                      key={u.id}
                                      className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 text-[10px] font-bold"
                                    >
                                      <span>{isAr ? u.nameAr || u.name : u.name || u.nameAr}</span>
                                      {u.isGeneralAdmin && (
                                        <span className="text-[9px] text-amber-700 font-black">GM</span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => excludeUserFromEvent(ev.key, u.id)}
                                        className="p-0.5 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                                        title={isAr ? 'إزالة هذا المستخدم من هذا الحدث' : 'Remove this user from this event'}
                                      >
                                        <X className="h-2.5 w-2.5" />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </>
                          )}

                          {ruleExcludedUsers.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 space-y-1">
                              <p className="text-[10px] font-black text-rose-600">
                                {isAr
                                  ? `مستخدمون مستبعدون (${ruleExcludedUsers.length}) — اضغط للاستعادة:`
                                  : `Excluded Users (${ruleExcludedUsers.length}) — click to restore:`}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {ruleExcludedUsers.map((uid) => {
                                  const u = activeUsers.find((item) => item.id === uid) || usersList.find((item) => item.id === uid);
                                  const label = u ? (isAr ? u.nameAr || u.name : u.name || u.nameAr) : uid;
                                  return (
                                    <button
                                      key={uid}
                                      type="button"
                                      onClick={() => restoreExcludedUser(ev.key, uid)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-emerald-50 text-rose-700 hover:text-emerald-800 border border-rose-200 hover:border-emerald-300 text-[10px] font-bold transition cursor-pointer"
                                      title={isAr ? 'استعادة المستخدم' : 'Restore user'}
                                    >
                                      <span className="line-through">{label}</span>
                                      <RotateCcw className="h-2.5 w-2.5" />
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Sticky Unsaved Changes Bar */}
      {dirtyKeys.size > 0 && (
        <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:end-6 z-50 bg-slate-900 text-white border border-slate-700 rounded-2xl px-4 py-3 shadow-2xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>
              {isAr
                ? `لديك ${dirtyKeys.size} تعديل غير محفوظ في مصفوفة التوجيه`
                : `${dirtyKeys.size} unsaved routing change(s)`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscard}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
            >
              {isAr ? 'تراجع' : 'Discard'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSave}
              className="px-4 py-1.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-45"
            >
              {isSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ القواعد' : 'Save SSOT Rules'}
            </button>
          </div>
        </div>
      )}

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
        routingOverride={editingCustomEvent?.key ? draftOverrides[editingCustomEvent.key] || {} : {}}
        isAr={isAr}
        autoRunDryRun={builderAutoDryRun}
      />
    </div>
  );
}

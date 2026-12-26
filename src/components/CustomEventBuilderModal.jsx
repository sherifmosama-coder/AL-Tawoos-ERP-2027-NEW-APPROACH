import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  Zap,
  Clock,
  BookOpen,
  Play,
  Send,
  Save,
  CheckCircle2,
  XCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Radar,
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import { WORKFLOW_MODULE_GROUPS } from '../utils/routingEngine';
import {
  CUSTOM_EVENT_ENTITIES,
  CUSTOM_EVENT_OPERATIONS,
  CUSTOM_EVENT_OPERATORS,
  CUSTOM_EVENT_RECIPES,
  getEntityMeta,
  normalizeCustomEvent,
  slugifyEventKey,
} from '../utils/customEventsCore';
import {
  SMART_WATCHER_DEFINITIONS,
  getSmartWatcherDef,
  normalizeSmartWatcherParams,
} from '../utils/smartWatchersCore';
import { testCustomEventViaServer } from '../utils/fcmPushEngine';

const WEEKDAYS = [
  { id: 0, ar: 'أحد', en: 'Sun' },
  { id: 1, ar: 'إثن', en: 'Mon' },
  { id: 2, ar: 'ثلا', en: 'Tue' },
  { id: 3, ar: 'أرب', en: 'Wed' },
  { id: 4, ar: 'خمي', en: 'Thu' },
  { id: 5, ar: 'جمع', en: 'Fri' },
  { id: 6, ar: 'سبت', en: 'Sat' },
];

const PLACEHOLDER_CHIPS = [
  '{{docNumber}}',
  '{{actorName}}',
  '{{summary}}',
  '{{status}}',
  '{{amount}}',
  '{{matchCount}}',
  '{{matchedDocs}}',
];

function buildInitialState(initialEvent, routingOverride = {}) {
  if (initialEvent?.isSmartWatcher || initialEvent?.triggerType === 'smart_watcher') {
    const def = getSmartWatcherDef(initialEvent.watcherType || initialEvent.key) || SMART_WATCHER_DEFINITIONS[0];
    const params = normalizeSmartWatcherParams(
      def.watcherType,
      routingOverride?.watcherParams || initialEvent.watcherParams || def.defaultParams
    );
    return {
      isBuiltInSmartWatcher: Boolean(initialEvent.isBuiltInSmartWatcher || (initialEvent.isSmartWatcher && !initialEvent.isCustom)),
      key: initialEvent.key || def.key,
      labelAr: initialEvent.labelAr || def.labelAr,
      labelEn: initialEvent.labelEn || def.labelEn,
      module: initialEvent.module || def.module,
      kind: initialEvent.kind || def.kind,
      triggerType: 'smart_watcher',
      watcherType: def.watcherType,
      watcherParams: params,
      collection: 'purchase_orders',
      operation: 'any',
      operationKeyword: '',
      matchMode: 'ALL',
      conditions: [],
      scheduleHour: params.scheduleHour ?? 9,
      scheduleDays: params.scheduleDays || [0, 1, 2, 3, 4],
      deliveryMode: params.deliveryMode || 'summary',
      targetModule: def.targetModule,
      targetTab: def.targetTab,
      titleTemplateAr: initialEvent.titleTemplateAr || def.labelAr,
      titleTemplateEn: initialEvent.titleTemplateEn || def.labelEn,
      messageTemplateAr: initialEvent.messageTemplateAr || '',
      messageTemplateEn: initialEvent.messageTemplateEn || '',
      defaultIncludeGeneralAdmins:
        initialEvent.defaultIncludeGeneralAdmins !== undefined
          ? initialEvent.defaultIncludeGeneralAdmins
          : def.defaultIncludeGeneralAdmins,
      enabled: initialEvent.enabled !== false,
    };
  }

  if (initialEvent) {
    return {
      isBuiltInSmartWatcher: false,
      key: initialEvent.key || '',
      labelAr: initialEvent.labelAr || '',
      labelEn: initialEvent.labelEn || '',
      module: initialEvent.module || 'purchases',
      kind: initialEvent.kind || 'notification',
      triggerType: initialEvent.triggerType || 'record_activity',
      watcherType: 'supplier_payment_due_soon',
      watcherParams: normalizeSmartWatcherParams('supplier_payment_due_soon'),
      collection: initialEvent.collection || 'purchase_orders',
      operation: initialEvent.operation || 'any',
      operationKeyword: initialEvent.operationKeyword || '',
      matchMode: initialEvent.matchMode || 'ALL',
      conditions:
        Array.isArray(initialEvent.conditions) && initialEvent.conditions.length > 0
          ? initialEvent.conditions.map((c) => ({
              field: c.field || '',
              operator: c.operator || 'eq',
              value: c.value !== undefined && c.value !== null ? String(c.value) : '',
            }))
          : [{ field: 'status', operator: 'eq', value: '' }],
      scheduleHour: Number.isFinite(Number(initialEvent.scheduleHour)) ? Number(initialEvent.scheduleHour) : 9,
      scheduleDays:
        Array.isArray(initialEvent.scheduleDays) && initialEvent.scheduleDays.length > 0
          ? initialEvent.scheduleDays
          : [0, 1, 2, 3, 4],
      deliveryMode: initialEvent.deliveryMode || 'summary',
      targetModule: initialEvent.targetModule || initialEvent.module || 'purchases',
      targetTab: initialEvent.targetTab || 'orders',
      titleTemplateAr: initialEvent.titleTemplateAr || '',
      titleTemplateEn: initialEvent.titleTemplateEn || '',
      messageTemplateAr: initialEvent.messageTemplateAr || '',
      messageTemplateEn: initialEvent.messageTemplateEn || '',
      defaultIncludeGeneralAdmins: initialEvent.defaultIncludeGeneralAdmins !== false,
      enabled: initialEvent.enabled !== false,
    };
  }

  // Default for "+ Add Event": Smart ERP Watcher mode
  const defaultDef = SMART_WATCHER_DEFINITIONS[0];
  return {
    isBuiltInSmartWatcher: false,
    key: '',
    labelAr: defaultDef.labelAr,
    labelEn: defaultDef.labelEn,
    module: defaultDef.module,
    kind: defaultDef.kind,
    triggerType: 'smart_watcher',
    watcherType: defaultDef.watcherType,
    watcherParams: { ...defaultDef.defaultParams },
    collection: 'bank_transactions',
    operation: 'any',
    operationKeyword: '',
    matchMode: 'ALL',
    conditions: [{ field: 'amount', operator: 'gte', value: '' }],
    scheduleHour: defaultDef.defaultParams.scheduleHour,
    scheduleDays: [...defaultDef.defaultParams.scheduleDays],
    deliveryMode: 'summary',
    targetModule: defaultDef.targetModule,
    targetTab: defaultDef.targetTab,
    titleTemplateAr: '',
    titleTemplateEn: '',
    messageTemplateAr: '{{actorName}}: {{docNumber}} ({{summary}})',
    messageTemplateEn: '{{actorName}}: {{docNumber}} ({{summary}})',
    defaultIncludeGeneralAdmins: true,
    enabled: true,
  };
}

export function CustomEventSyntaxGuide({ isAr, onPickRecipe = null }) {
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div className="flex items-center gap-2 font-black text-slate-900">
          <BookOpen className="h-4 w-4 text-indigo-600" />
          <span>{isAr ? 'دليل المراقبين الذكيين وصيغ الشروط' : 'Smart Watchers & Condition Syntax Guide'}</span>
        </div>
      </div>

      {/* Mode Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <div className="p-2.5 rounded-xl bg-white border border-indigo-200 space-y-1">
          <div className="font-extrabold text-indigo-700 flex items-center gap-1.5">
            <Radar className="h-3.5 w-3.5" />
            <span>{isAr ? 'مراقب ERP ذكي (موصى به)' : 'Smart ERP Watcher (Recommended)'}</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {isAr
              ? 'حسابات حقيقية متعددة الجداول: مستحقات الموردين والعملاء، عجز السيولة البنكية للشيكات/الأقساط، ونقص المخزون والمنتج التام.'
              : 'Real cross-document calculators: unpaid supplier/client dues, bank waterfall shortfalls for cheques/installments, and raw/FG low stock.'}
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
          <div className="font-extrabold text-emerald-700 flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5" />
            <span>{isAr ? 'نشاط سجل فوري (1–2 ثانية)' : 'Instant Record Activity'}</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {isAr
              ? 'يعمل فور حفظ أي تعديل عبر audit_logs. يدعم changed و changed_to للمقارنة بين قبل وبعد.'
              : 'Fires immediately from new audit_logs entries. Supports changed and changed_to.'}
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
          <div className="font-extrabold text-amber-700 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            <span>{isAr ? 'شرط يومي مخصص' : 'Daily Raw Condition'}</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {isAr
              ? 'يفحص مجموعة محددة يومياً بتوقيت القاهرة حسب شروط الحقول المتاحة.'
              : 'Scans a single Firestore collection daily at the selected Cairo hour.'}
          </p>
        </div>
      </div>

      {/* Recipes */}
      <div className="space-y-1.5">
        <p className="font-bold text-slate-700">{isAr ? 'قوالب سريعة للأحداث الخام:' : 'Raw Event Recipes:'}</p>
        <div className="flex flex-wrap gap-1.5">
          {CUSTOM_EVENT_RECIPES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onPickRecipe && onPickRecipe(r.preset)}
              disabled={!onPickRecipe}
              className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-50 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer disabled:cursor-default disabled:opacity-80"
            >
              <Sparkles className="h-3 w-3" />
              <span>{isAr ? r.labelAr : r.labelEn}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Operators table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
        <table className="w-full text-[11px] text-start">
          <thead className="bg-slate-100 text-slate-700 font-extrabold">
            <tr>
              <th className="p-2 text-start">{isAr ? 'المعامل' : 'Operator'}</th>
              <th className="p-2 text-start">{isAr ? 'الرمز' : 'ID'}</th>
              <th className="p-2 text-start">{isAr ? 'الشرح والمثال' : 'Syntax & Example'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {CUSTOM_EVENT_OPERATORS.map((op) => (
              <tr key={op.id}>
                <td className="p-2 font-bold text-slate-800 whitespace-nowrap">{isAr ? op.labelAr : op.labelEn}</td>
                <td className="p-2 font-mono text-[10px] text-indigo-700 whitespace-nowrap">{op.id}</td>
                <td className="p-2 text-slate-600">{isAr ? op.hintAr : op.hintEn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function CustomEventBuilderModal({
  isOpen,
  onClose,
  onSave,
  onSaveSmartWatcherParams = null,
  initialEvent = null,
  routingOverride = {},
  isAr = false,
  autoRunDryRun = false,
}) {
  const [form, setForm] = useState(() => buildInitialState(initialEvent, routingOverride));
  const [showGuide, setShowGuide] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const nextState = buildInitialState(initialEvent, routingOverride);
    setForm(nextState);
    setTestResult(null);
    setTestError('');
    if (autoRunDryRun && initialEvent) {
      handleRunTest('dry_run', nextState);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialEvent?.key, autoRunDryRun]);

  const entityMeta = useMemo(() => getEntityMeta(form.collection) || CUSTOM_EVENT_ENTITIES[0], [form.collection]);
  const watcherDef = useMemo(() => getSmartWatcherDef(form.watcherType) || SMART_WATCHER_DEFINITIONS[0], [form.watcherType]);
  const isEditing = Boolean(initialEvent?.key);
  const isSmartBuiltIn = Boolean(form.isBuiltInSmartWatcher);

  const availableOperators = useMemo(
    () => CUSTOM_EVENT_OPERATORS.filter((op) => (form.triggerType === 'scheduled_condition' ? !op.recordOnly : true)),
    [form.triggerType]
  );

  if (!isOpen) return null;

  const setField = (k, v) => setForm((prev) => ({ ...prev, [k]: v }));
  const setWatcherParam = (k, v) =>
    setForm((prev) => ({
      ...prev,
      watcherParams: { ...prev.watcherParams, [k]: v },
      ...(k === 'scheduleHour' ? { scheduleHour: v } : {}),
      ...(k === 'scheduleDays' ? { scheduleDays: v } : {}),
    }));

  const handleSelectWatcherType = (wType) => {
    const def = getSmartWatcherDef(wType);
    if (!def) return;
    setForm((prev) => ({
      ...prev,
      watcherType: def.watcherType,
      watcherParams: { ...def.defaultParams },
      module: def.module,
      kind: def.kind,
      labelAr: def.labelAr,
      labelEn: def.labelEn,
      targetModule: def.targetModule,
      targetTab: def.targetTab,
      scheduleHour: def.defaultParams.scheduleHour,
      scheduleDays: [...def.defaultParams.scheduleDays],
      defaultIncludeGeneralAdmins: def.defaultIncludeGeneralAdmins,
    }));
    setTestResult(null);
    setTestError('');
  };

  const handleCollectionChange = (coll) => {
    const meta = getEntityMeta(coll);
    setForm((prev) => ({
      ...prev,
      collection: coll,
      module: meta?.module || prev.module,
      targetModule: meta?.module || prev.targetModule,
      targetTab: meta?.defaultTab || prev.targetTab,
    }));
  };

  const applyRecipe = (preset) => {
    setForm((prev) => ({
      ...prev,
      ...preset,
      isBuiltInSmartWatcher: false,
      key: isEditing ? prev.key : '',
      conditions: (preset.conditions || []).map((c) => ({ ...c })),
      scheduleDays: preset.scheduleDays ? [...preset.scheduleDays] : prev.scheduleDays,
    }));
    setTestResult(null);
    setTestError('');
  };

  const toggleDay = (dayId) => {
    const curr = form.triggerType === 'smart_watcher' ? form.watcherParams.scheduleDays || [0, 1, 2, 3, 4] : form.scheduleDays;
    const exists = curr.includes(dayId);
    const next = exists ? curr.filter((d) => d !== dayId) : [...curr, dayId].sort();
    const safeNext = next.length > 0 ? next : [dayId];
    if (form.triggerType === 'smart_watcher') setWatcherParam('scheduleDays', safeNext);
    else setField('scheduleDays', safeNext);
  };

  const handleRunTest = async (mode = 'dry_run', overrideForm = null) => {
    const activeForm = overrideForm || form;
    setIsTesting(true);
    setTestError('');
    setTestResult(null);
    try {
      let eventDef;
      if (activeForm.triggerType === 'smart_watcher') {
        const def = getSmartWatcherDef(activeForm.watcherType) || SMART_WATCHER_DEFINITIONS[0];
        eventDef = {
          key: activeForm.key || def.key,
          isSmartWatcher: true,
          triggerType: 'smart_watcher',
          watcherType: def.watcherType,
          watcherParams: normalizeSmartWatcherParams(def.watcherType, activeForm.watcherParams),
          defaultIncludeGeneralAdmins: activeForm.defaultIncludeGeneralAdmins,
        };
      } else {
        eventDef = normalizeCustomEvent({
          ...activeForm,
          key: activeForm.key || slugifyEventKey(activeForm.labelEn || activeForm.labelAr || 'preview'),
        });
      }
      const res = await testCustomEventViaServer({
        eventDef,
        routingOverride:
          activeForm.triggerType === 'smart_watcher'
            ? { ...routingOverride, watcherParams: eventDef.watcherParams }
            : routingOverride,
        mode,
      });
      setTestResult(res);
    } catch (err) {
      setTestError(err?.message || 'Test failed');
    } finally {
      setIsTesting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    setTestError('');
    try {
      if (isSmartBuiltIn && onSaveSmartWatcherParams) {
        const cleanParams = normalizeSmartWatcherParams(form.watcherType, form.watcherParams);
        await onSaveSmartWatcherParams(form.key, cleanParams);
        onClose();
        return;
      }

      if (form.triggerType === 'smart_watcher') {
        const def = getSmartWatcherDef(form.watcherType) || SMART_WATCHER_DEFINITIONS[0];
        const cleanParams = normalizeSmartWatcherParams(def.watcherType, form.watcherParams);
        const customDef = {
          key: isEditing ? initialEvent.key : slugifyEventKey(form.key || `${def.watcherType}_${Date.now().toString().slice(-4)}`),
          isCustom: true,
          isSmartWatcher: true,
          triggerType: 'smart_watcher',
          watcherType: def.watcherType,
          watcherParams: cleanParams,
          enabled: form.enabled !== false,
          module: form.module || def.module,
          kind: form.kind || def.kind,
          labelAr: String(form.labelAr || def.labelAr).trim(),
          labelEn: String(form.labelEn || def.labelEn).trim(),
          targetModule: def.targetModule,
          targetTab: def.targetTab,
          subTab: def.subTab || '',
          defaultIncludeGeneralAdmins: form.defaultIncludeGeneralAdmins !== false,
          updatedAt: new Date().toISOString(),
        };
        await onSave(customDef);
        onClose();
        return;
      }

      if (!form.labelEn.trim() && !form.labelAr.trim()) {
        setTestError(isAr ? 'أدخل اسم الحدث أولاً' : 'Please enter an event name.');
        setIsSaving(false);
        return;
      }
      const normalized = normalizeCustomEvent({
        ...form,
        key: isEditing ? initialEvent.key : slugifyEventKey(form.key || form.labelEn || form.labelAr),
      });
      await onSave(normalized);
      onClose();
    } catch (err) {
      setTestError(err?.message || 'Failed to save event');
    } finally {
      setIsSaving(false);
    }
  };

  const activeDays = form.triggerType === 'smart_watcher' ? form.watcherParams.scheduleDays || [0, 1, 2, 3, 4] : form.scheduleDays;
  const activeHour = form.triggerType === 'smart_watcher' ? form.watcherParams.scheduleHour ?? 9 : form.scheduleHour;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden text-start">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900">
              {isSmartBuiltIn
                ? isAr
                  ? `إعدادات المراقب الذكي: ${watcherDef.labelAr}`
                  : `Configure Watcher: ${watcherDef.labelEn}`
                : isEditing
                ? isAr
                  ? 'تعديل حدث مخصص'
                  : 'Edit Custom Event'
                : isAr
                ? 'إضافة حدث / مراقب ذكي'
                : 'Add Event / Smart Watcher'}
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              {isAr
                ? 'يدعم الحسابات متعددة الجداول (المستحقات، السيولة البنكية، المخزون) مع FCM فوري ومجدول'
                : 'Supports cross-document calculators (dues, bank waterfall shortfalls, low stock) with instant & scheduled FCM push'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isSmartBuiltIn && (
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  showGuide ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>{isAr ? 'الدليل' : 'Guide'}</span>
                {showGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-200 cursor-pointer">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {showGuide && <CustomEventSyntaxGuide isAr={isAr} onPickRecipe={applyRecipe} />}

          {/* Mode Switcher (hidden when configuring a built-in smart watcher) */}
          {!isSmartBuiltIn && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[
                { id: 'smart_watcher', icon: Radar, labelAr: 'مراقب ERP ذكي', labelEn: 'Smart ERP Watcher', activeCls: 'bg-indigo-600 text-white border-indigo-600' },
                { id: 'record_activity', icon: Zap, labelAr: 'نشاط سجل فوري (متقدم)', labelEn: 'Instant Activity (Raw)', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
                { id: 'scheduled_condition', icon: Clock, labelAr: 'شرط يومي (متقدم)', labelEn: 'Scheduled Rule (Raw)', activeCls: 'bg-amber-500 text-white border-amber-500' },
              ].map((m) => {
                const Icon = m.icon;
                const active = form.triggerType === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setField('triggerType', m.id)}
                    className={`p-2.5 rounded-xl border font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                      active ? `${m.activeCls} shadow-xs` : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{isAr ? m.labelAr : m.labelEn}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* SMART WATCHER MODE */}
          {form.triggerType === 'smart_watcher' && (
            <div className="p-4 rounded-2xl bg-indigo-50/50 border border-indigo-200/80 space-y-4">
              {!isSmartBuiltIn && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    {isAr ? 'اختر نوع المراقب' : 'Select Business Watcher'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SMART_WATCHER_DEFINITIONS.map((def) => {
                      const selected = form.watcherType === def.watcherType;
                      return (
                        <button
                          key={def.watcherType}
                          type="button"
                          onClick={() => handleSelectWatcherType(def.watcherType)}
                          className={`p-2.5 rounded-xl border text-start transition cursor-pointer ${
                            selected
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-white hover:bg-indigo-50 text-slate-800 border-slate-200'
                          }`}
                        >
                          <div className="font-extrabold text-xs">{isAr ? def.labelAr : def.labelEn}</div>
                          <div className={`text-[10px] font-mono mt-0.5 ${selected ? 'text-indigo-100' : 'text-slate-400'}`}>
                            #{def.targetTab}{def.subTab ? `?subTab=${def.subTab}` : ''}{def.instantOnBankTx ? ' • Instant + Daily' : ' • Daily'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Watcher-Specific Parameters */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3.5 rounded-xl border border-indigo-100">
                {(form.watcherType === 'supplier_payment_due_soon' || form.watcherType === 'client_payment_due_soon') && (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'قبل الاستحقاق (أيام)' : 'Days Before Due'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={form.watcherParams.lookaheadDays ?? 5}
                        onChange={(e) => setWatcherParam('lookaheadDays', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'الحد الأدنى للمبلغ' : 'Min Remaining Amount'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={form.watcherParams.minAmount ?? 0}
                        onChange={(e) => setWatcherParam('minAmount', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                  </>
                )}

                {(form.watcherType === 'supplier_payment_overdue' || form.watcherType === 'client_payment_overdue') && (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'متأخر بأكثر من (أيام)' : 'Overdue By (>= Days)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={form.watcherParams.overdueDays ?? 1}
                        onChange={(e) => setWatcherParam('overdueDays', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'الحد الأدنى للمبلغ' : 'Min Remaining Amount'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={form.watcherParams.minAmount ?? 0}
                        onChange={(e) => setWatcherParam('minAmount', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                  </>
                )}

                {form.watcherType === 'bank_insufficient_funds' && (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'أيام التوقع القادمة' : 'Lookahead Window (Days)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={form.watcherParams.lookaheadDays ?? 7}
                        onChange={(e) => setWatcherParam('lookaheadDays', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-700 cursor-pointer w-full">
                        <input
                          type="checkbox"
                          checked={Boolean(form.watcherParams.includeOverdraftHeadroom)}
                          onChange={(e) => setWatcherParam('includeOverdraftHeadroom', e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>{isAr ? 'تضمين حد السحب المكشوف' : 'Include Overdraft Limit'}</span>
                      </label>
                    </div>
                  </>
                )}

                {form.watcherType === 'stock_approaching_minimum' && (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'النطاق' : 'Stock Scope'}
                      </label>
                      <select
                        value={form.watcherParams.scope || 'all'}
                        onChange={(e) => setWatcherParam('scope', e.target.value)}
                        className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold"
                      >
                        <option value="all">{isAr ? 'خامات + منتج تام' : 'Materials + FG'}</option>
                        <option value="raw">{isAr ? 'خامات وأصناف فقط' : 'Raw Materials Only'}</option>
                        <option value="fg">{isAr ? 'منتج تام فقط' : 'Finished Goods Only'}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isAr ? 'هامش الاقتراب (%)' : 'Approach Buffer (%)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={form.watcherParams.approachBufferPct ?? 15}
                        onChange={(e) => setWatcherParam('approachBufferPct', Number(e.target.value))}
                        className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-700 cursor-pointer w-full">
                        <input
                          type="checkbox"
                          checked={Boolean(form.watcherParams.includeWatchLevel)}
                          onChange={(e) => setWatcherParam('includeWatchLevel', e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>{isAr ? 'تضمين مستوى المراقبة' : 'Include Watch Level'}</span>
                      </label>
                    </div>
                  </>
                )}

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'ساعة الفحص اليومي (القاهرة)' : 'Daily Check Hour (Cairo)'}
                  </label>
                  <select
                    value={activeHour}
                    onChange={(e) => setWatcherParam('scheduleHour', Number(e.target.value))}
                    className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold font-mono"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-slate-600 me-1">{isAr ? 'أيام التشغيل:' : 'Check Days:'}</span>
                {WEEKDAYS.map((d) => {
                  const picked = activeDays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDay(d.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                        picked ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? d.ar : d.en}
                    </button>
                  );
                })}
              </div>

              {form.watcherType === 'bank_insufficient_funds' && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-bold flex items-center gap-2">
                  <Zap className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    {isAr
                      ? 'يفحص أيضاً تلقائياً خلال 1–2 ثانية عند تسجيل أو تعديل أي معاملة بنكية أو شيك.'
                      : 'Also runs automatically in 1–2s whenever any bank transaction or cheque is posted or updated.'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* RAW CUSTOM EVENT MODES (record_activity / scheduled_condition) */}
          {form.triggerType !== 'smart_watcher' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم الحدث (عربي)' : 'Event Name (AR)'}</label>
                  <input type="text" value={form.labelAr} onChange={(e) => setField('labelAr', e.target.value)} className="w-full p-2.5 rounded-xl border border-slate-200 font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم الحدث (إنجليزي)' : 'Event Name (EN)'}</label>
                  <input type="text" value={form.labelEn} onChange={(e) => setField('labelEn', e.target.value)} className="w-full p-2.5 rounded-xl border border-slate-200 font-bold font-sans" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الوحدة' : 'Module Group'}</label>
                  <select value={form.module} onChange={(e) => setField('module', e.target.value)} className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold">
                    {WORKFLOW_MODULE_GROUPS.map((g) => (
                      <option key={g.id} value={g.id}>{isAr ? g.labelAr : g.labelEn}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'النوع' : 'Type'}</label>
                    <select value={form.kind} onChange={(e) => setField('kind', e.target.value)} className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold">
                      <option value="notification">{isAr ? 'إشعار' : 'Notification'}</option>
                      <option value="action_required">{isAr ? 'مهمة' : 'Action Required'}</option>
                    </select>
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-700 cursor-pointer w-full justify-center">
                      <input type="checkbox" checked={form.defaultIncludeGeneralAdmins} onChange={(e) => setField('defaultIncludeGeneralAdmins', e.target.checked)} className="rounded border-slate-300 text-indigo-600" />
                      <span>{isAr ? 'المدير العام' : 'Inc. Admin'}</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكيان' : 'Collection'}</label>
                    <select value={form.collection} onChange={(e) => handleCollectionChange(e.target.value)} className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold">
                      {CUSTOM_EVENT_ENTITIES.map((ent) => (
                        <option key={ent.collection} value={ent.collection}>{isAr ? ent.labelAr : ent.labelEn}</option>
                      ))}
                    </select>
                  </div>
                  {form.triggerType === 'record_activity' ? (
                    <>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العملية' : 'Operation'}</label>
                        <select value={form.operation} onChange={(e) => setField('operation', e.target.value)} className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold">
                          {CUSTOM_EVENT_OPERATIONS.map((op) => (
                            <option key={op.id} value={op.id}>{isAr ? op.labelAr : op.labelEn}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{isAr ? 'التبويب' : 'Deep-Link Tab'}</label>
                        <input type="text" value={form.targetTab} onChange={(e) => setField('targetTab', e.target.value)} className="w-full p-2 rounded-xl border border-slate-200 font-mono" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الساعة (القاهرة)' : 'Cairo Hour'}</label>
                        <select value={form.scheduleHour} onChange={(e) => setField('scheduleHour', Number(e.target.value))} className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold font-mono">
                          {Array.from({ length: 24 }, (_, h) => (
                            <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{isAr ? 'التجميع' : 'Grouping'}</label>
                        <select value={form.deliveryMode} onChange={(e) => setField('deliveryMode', e.target.value)} className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold">
                          <option value="summary">{isAr ? 'ملخص واحد' : 'Summary'}</option>
                          <option value="per_record">{isAr ? 'لكل سجل' : 'Per Record'}</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>

                {/* Conditions */}
                <datalist id="custom-event-field-suggestions">
                  {(entityMeta?.suggestedFields || []).map((f) => <option key={f} value={f} />)}
                </datalist>
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">{isAr ? 'الشروط' : 'Conditions'}</span>
                      <select value={form.matchMode} onChange={(e) => setField('matchMode', e.target.value)} className="px-2 py-0.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold">
                        <option value="ALL">ALL (AND)</option>
                        <option value="ANY">ANY (OR)</option>
                      </select>
                    </div>
                    <button type="button" onClick={() => setForm((p) => ({ ...p, conditions: [...p.conditions, { field: '', operator: 'eq', value: '' }] }))} className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                      <Plus className="h-3 w-3" />
                      <span>{isAr ? 'شرط' : 'Add'}</span>
                    </button>
                  </div>
                  {form.conditions.map((cond, idx) => {
                    const opMeta = CUSTOM_EVENT_OPERATORS.find((o) => o.id === cond.operator);
                    return (
                      <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                        <input type="text" list="custom-event-field-suggestions" value={cond.field} onChange={(e) => setForm((p) => ({ ...p, conditions: p.conditions.map((c, i) => (i === idx ? { ...c, field: e.target.value } : c)) }))} placeholder="field" className="flex-1 min-w-[130px] p-2 rounded-xl border border-slate-200 font-mono text-[11px]" />
                        <select value={cond.operator} onChange={(e) => setForm((p) => ({ ...p, conditions: p.conditions.map((c, i) => (i === idx ? { ...c, operator: e.target.value } : c)) }))} className="p-2 rounded-xl border border-slate-200 bg-white font-bold text-[11px]">
                          {availableOperators.map((op) => <option key={op.id} value={op.id}>{isAr ? op.labelAr : op.labelEn}</option>)}
                        </select>
                        {opMeta?.needsValue !== false && (
                          <input type="text" value={cond.value} onChange={(e) => setForm((p) => ({ ...p, conditions: p.conditions.map((c, i) => (i === idx ? { ...c, value: e.target.value } : c)) }))} placeholder="value" className="flex-1 min-w-[110px] p-2 rounded-xl border border-slate-200 text-[11px] font-bold" />
                        )}
                        <button type="button" onClick={() => setForm((p) => ({ ...p, conditions: p.conditions.filter((_, i) => i !== idx) }))} className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Message Templates */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1">
                  {PLACEHOLDER_CHIPS.map((tok) => (
                    <button key={tok} type="button" onClick={() => setForm((p) => ({ ...p, [isAr ? 'messageTemplateAr' : 'messageTemplateEn']: `${p[isAr ? 'messageTemplateAr' : 'messageTemplateEn']} ${tok}`.trim() }))} className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 border border-slate-200 font-mono text-[10px] cursor-pointer">{tok}</button>
                  ))}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input type="text" value={form.titleTemplateAr} onChange={(e) => setField('titleTemplateAr', e.target.value)} placeholder={isAr ? 'العنوان (عربي)' : 'Title AR'} className="p-2 rounded-xl border border-slate-200 font-bold" />
                  <input type="text" value={form.titleTemplateEn} onChange={(e) => setField('titleTemplateEn', e.target.value)} placeholder="Title EN" className="p-2 rounded-xl border border-slate-200 font-bold font-sans" />
                  <textarea rows={2} value={form.messageTemplateAr} onChange={(e) => setField('messageTemplateAr', e.target.value)} placeholder={isAr ? 'الرسالة (عربي)' : 'Body AR'} className="p-2 rounded-xl border border-slate-200" />
                  <textarea rows={2} value={form.messageTemplateEn} onChange={(e) => setField('messageTemplateEn', e.target.value)} placeholder="Body EN" className="p-2 rounded-xl border border-slate-200 font-sans" />
                </div>
              </div>
            </>
          )}

          {/* Dry Run & Live Test Panel */}
          <div className="p-4 rounded-2xl bg-slate-900 text-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-xs text-emerald-400">
                {isAr ? 'فحص ومعاينة البيانات الحقيقية' : 'Live Dry Run & Push Test'}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={isTesting} onClick={() => handleRunTest('dry_run')} className="px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                  {isTesting ? <PeacockLoader size="xxs" inline variant="white" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{isAr ? 'معاينة (Dry Run)' : 'Dry Run'}</span>
                </button>
                <button type="button" disabled={isTesting} onClick={() => handleRunTest('live_test')} className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                  <Send className="h-3.5 w-3.5" />
                  <span>{isAr ? 'إرسال اختبار فعلي' : 'Live Test Push'}</span>
                </button>
              </div>
            </div>

            {testError && (
              <div className="p-2.5 rounded-xl bg-rose-950 border border-rose-800 text-rose-300 text-[11px] font-bold">{testError}</div>
            )}

            {testResult && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5">
                    {testResult.matched ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <XCircle className="h-4 w-4 text-slate-400" />}
                    <span>
                      {isAr
                        ? `النتائج المطابقة: ${testResult.matchCount ?? 0}`
                        : `Matches Found: ${testResult.matchCount ?? 0}`}
                    </span>
                  </span>
                  <span className="text-slate-400 font-mono">
                    {isAr ? `مستلمون: ${testResult.audienceCount ?? 0}` : `Recipients: ${testResult.audienceCount ?? 0}`}
                  </span>
                </div>

                <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="font-bold text-white">{isAr ? testResult.renderedTitleAr : testResult.renderedTitleEn}</div>
                  <div className="text-slate-300 mt-0.5">{isAr ? testResult.renderedMessageAr : testResult.renderedMessageEn}</div>
                </div>

                {Array.isArray(testResult.hits) && testResult.hits.length > 0 && (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-800 border border-slate-800 rounded-lg">
                    {testResult.hits.slice(0, 6).map((h, i) => (
                      <div key={h.id || i} className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                        <span className="font-bold text-slate-100">
                          {h.bankName || h.partnerName || (isAr ? h.nameAr : h.nameEn) || h.docNumber}
                          <span className="text-slate-400 font-mono ms-1.5">{h.txNumber || h.docNumber || h.itemCode}</span>
                        </span>
                        <span className="font-mono text-amber-300">
                          {h.shortfallAmount !== undefined
                            ? `Shortfall: ${Number(h.shortfallAmount).toLocaleString('en-US')} ${h.currency || ''} (${h.dueDate})`
                            : h.remainingAmount !== undefined
                            ? `${Number(h.remainingAmount).toLocaleString('en-US')} ${h.currency || ''} (${h.dueDate})`
                            : `${h.onHand} / ${h.threshold} ${h.unit || ''} [${h.severity}]`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {testResult.liveDispatch && (
                  <div className="pt-1 border-t border-slate-800 text-[10px] text-emerald-300 font-mono">
                    Live Push: sent={testResult.liveDispatch.push?.sentCount ?? 0}, failed={testResult.liveDispatch.push?.failedCount ?? 0}, pruned={testResult.liveDispatch.push?.prunedCount ?? 0}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer">
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button type="submit" disabled={isSaving} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50">
              {isSaving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="h-4 w-4" />}
              <span>{isSmartBuiltIn || isEditing ? (isAr ? 'حفظ الإعدادات' : 'Save Settings') : (isAr ? 'إنشاء' : 'Create')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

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

function buildInitialState(initialEvent) {
  if (initialEvent) {
    return {
      key: initialEvent.key || '',
      labelAr: initialEvent.labelAr || '',
      labelEn: initialEvent.labelEn || '',
      module: initialEvent.module || 'purchases',
      kind: initialEvent.kind || 'notification',
      triggerType: initialEvent.triggerType || 'record_activity',
      collection: initialEvent.collection || 'purchase_orders',
      operation: initialEvent.operation || 'any',
      operationKeyword: initialEvent.operationKeyword || '',
      matchMode: initialEvent.matchMode || 'ALL',
      conditions: Array.isArray(initialEvent.conditions) && initialEvent.conditions.length > 0
        ? initialEvent.conditions.map((c) => ({
            field: c.field || '',
            operator: c.operator || 'eq',
            value: c.value !== undefined && c.value !== null ? String(c.value) : '',
          }))
        : [{ field: 'status', operator: 'eq', value: '' }],
      scheduleHour: Number.isFinite(Number(initialEvent.scheduleHour)) ? Number(initialEvent.scheduleHour) : 9,
      scheduleDays: Array.isArray(initialEvent.scheduleDays) && initialEvent.scheduleDays.length > 0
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
  return {
    key: '',
    labelAr: '',
    labelEn: '',
    module: 'finance',
    kind: 'notification',
    triggerType: 'record_activity',
    collection: 'bank_transactions',
    operation: 'any',
    operationKeyword: '',
    matchMode: 'ALL',
    conditions: [{ field: 'amount', operator: 'gte', value: '' }],
    scheduleHour: 9,
    scheduleDays: [0, 1, 2, 3, 4],
    deliveryMode: 'summary',
    targetModule: 'finance',
    targetTab: 'banks',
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
          <span>{isAr ? 'دليل إعداد الأحداث وصيغ الشروط' : 'Event Configuration & Condition Syntax Guide'}</span>
        </div>
        <span className="text-[10px] font-bold text-slate-500">
          {isAr ? 'يدعم المسارات المتداخلة مثل totals.net' : 'Supports nested dot paths e.g. totals.net'}
        </span>
      </div>

      {/* Recipes */}
      <div className="space-y-1.5">
        <p className="font-bold text-slate-700">
          {isAr ? 'قوالب جاهزة (اضغط للتطبيق السريع):' : 'Ready-to-Use Recipes:'}
        </p>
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

      {/* Trigger Modes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
          <div className="font-extrabold text-emerald-700 flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5" />
            <span>{isAr ? 'نشاط سجل فوري (1–2 ثانية)' : 'Instant Record Activity (1–2s)'}</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {isAr
              ? 'يعمل فور حفظ أي تعديل على الكيان المحدد عبر audit_logs. يدعم changed و changed_to للمقارنة بين before و after.'
              : 'Fires immediately from new audit_logs entries with zero idle polling. Supports changed and changed_to comparing before vs after.'}
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
          <div className="font-extrabold text-amber-700 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            <span>{isAr ? 'تنبيه يومي / مجدول' : 'Daily / Scheduled Condition Alert'}</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {isAr
              ? 'يفحص السجلات في الساعة والأيام المحددة بتوقيت القاهرة (مثال: عهد مفتوحة > 7 أيام أو مستندات تنتهي خلال 30 يوماً).'
              : 'Scans the chosen collection at the configured Cairo hour and weekdays (e.g. open custodies > 7 days or docs expiring in 30 days).'}
          </p>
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
                <td className="p-2 font-bold text-slate-800 whitespace-nowrap">
                  {isAr ? op.labelAr : op.labelEn}
                </td>
                <td className="p-2 font-mono text-[10px] text-indigo-700 whitespace-nowrap">{op.id}</td>
                <td className="p-2 text-slate-600">{isAr ? op.hintAr : op.hintEn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Placeholders */}
      <div className="text-[11px] text-slate-600 leading-relaxed">
        <strong className="text-slate-800">{isAr ? 'متغيرات الرسالة:' : 'Template Tokens:'}</strong>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{docNumber}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{actorName}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{summary}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{field}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{totals.net}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{matchCount}}'}</code>{' '}
        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">{'{{matchedDocs}}'}</code>
      </div>
    </div>
  );
}

export default function CustomEventBuilderModal({
  isOpen,
  onClose,
  onSave,
  initialEvent = null,
  routingOverride = {},
  isAr = false,
  autoRunDryRun = false,
}) {
  const [form, setForm] = useState(() => buildInitialState(initialEvent));
  const [showGuide, setShowGuide] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setForm(buildInitialState(initialEvent));
    setTestResult(null);
    setTestError('');
    if (autoRunDryRun && initialEvent) {
      handleRunTest('dry_run', buildInitialState(initialEvent));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialEvent?.key, autoRunDryRun]);

  const entityMeta = useMemo(() => getEntityMeta(form.collection) || CUSTOM_EVENT_ENTITIES[0], [form.collection]);
  const isEditing = Boolean(initialEvent?.key);

  const availableOperators = useMemo(
    () =>
      CUSTOM_EVENT_OPERATORS.filter((op) =>
        form.triggerType === 'scheduled_condition' ? !op.recordOnly : true
      ),
    [form.triggerType]
  );

  if (!isOpen) return null;

  const setField = (k, v) => setForm((prev) => ({ ...prev, [k]: v }));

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
      key: isEditing ? prev.key : '',
      conditions: (preset.conditions || []).map((c) => ({ ...c })),
      scheduleDays: preset.scheduleDays ? [...preset.scheduleDays] : prev.scheduleDays,
    }));
    setTestResult(null);
    setTestError('');
  };

  const addCondition = () => {
    setForm((prev) => ({
      ...prev,
      conditions: [...prev.conditions, { field: '', operator: 'eq', value: '' }],
    }));
  };

  const updateCondition = (idx, patch) => {
    setForm((prev) => ({
      ...prev,
      conditions: prev.conditions.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };

  const removeCondition = (idx) => {
    setForm((prev) => ({
      ...prev,
      conditions: prev.conditions.filter((_, i) => i !== idx),
    }));
  };

  const toggleDay = (dayId) => {
    setForm((prev) => {
      const exists = prev.scheduleDays.includes(dayId);
      const next = exists
        ? prev.scheduleDays.filter((d) => d !== dayId)
        : [...prev.scheduleDays, dayId].sort();
      return { ...prev, scheduleDays: next.length > 0 ? next : [dayId] };
    });
  };

  const insertToken = (fieldKey, token) => {
    setForm((prev) => ({
      ...prev,
      [fieldKey]: prev[fieldKey] ? `${prev[fieldKey]} ${token}` : token,
    }));
  };

  const handleRunTest = async (mode = 'dry_run', overrideForm = null) => {
    const activeForm = overrideForm || form;
    setIsTesting(true);
    setTestError('');
    setTestResult(null);
    try {
      const normalized = normalizeCustomEvent({
        ...activeForm,
        key: activeForm.key || slugifyEventKey(activeForm.labelEn || activeForm.labelAr || 'preview'),
      });
      const res = await testCustomEventViaServer({
        eventDef: normalized,
        routingOverride,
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
    if (!form.labelEn.trim() && !form.labelAr.trim()) {
      setTestError(isAr ? 'أدخل اسم الحدث أولاً' : 'Please enter an event name.');
      return;
    }
    setIsSaving(true);
    setTestError('');
    try {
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

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden text-start">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900">
              {isEditing
                ? isAr ? 'تعديل حدث مخصص' : 'Edit Custom Event'
                : isAr ? 'إضافة حدث مخصص جديد' : 'Add Custom Routing Event'}
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              {isAr
                ? 'ينشئ إشعاراً أو مهمة مع إرسال FCM فوري أو مجدول'
                : 'Creates in-app alerts/tasks and dispatches instant or scheduled FCM pushes'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                showGuide
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{isAr ? 'الدليل والقوالب' : 'Syntax Guide'}</span>
              {showGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {showGuide && <CustomEventSyntaxGuide isAr={isAr} onPickRecipe={applyRecipe} />}

          {/* Section 1: Event Identity */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم الحدث (عربي)' : 'Event Name (AR)'}</label>
              <input
                type="text"
                value={form.labelAr}
                onChange={(e) => setField('labelAr', e.target.value)}
                placeholder={isAr ? 'مثال: معاملة بنكية كبيرة' : 'Arabic label'}
                className="w-full p-2.5 rounded-xl border border-slate-200 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم الحدث (إنجليزي)' : 'Event Name (EN)'}</label>
              <input
                type="text"
                value={form.labelEn}
                onChange={(e) => setField('labelEn', e.target.value)}
                placeholder="e.g. High-Value Bank Transaction"
                className="w-full p-2.5 rounded-xl border border-slate-200 font-bold font-sans"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">{isAr ? 'القسم / الوحدة' : 'Module Group'}</label>
              <select
                value={form.module}
                onChange={(e) => setField('module', e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold"
              >
                {WORKFLOW_MODULE_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {isAr ? g.labelAr : g.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'النوع' : 'Delivery Type'}</label>
                <select
                  value={form.kind}
                  onChange={(e) => setField('kind', e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-bold"
                >
                  <option value="notification">{isAr ? 'إشعار' : 'Notification'}</option>
                  <option value="action_required">{isAr ? 'مهمة مطلوبة' : 'Action Required'}</option>
                </select>
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-700 cursor-pointer w-full justify-center">
                  <input
                    type="checkbox"
                    checked={form.defaultIncludeGeneralAdmins}
                    onChange={(e) => setField('defaultIncludeGeneralAdmins', e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>{isAr ? 'تضمين المدير' : 'Inc. Admin'}</span>
                </label>
              </div>
            </div>
          </div>

          {/* Section 2: Trigger Mode */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setField('triggerType', 'record_activity')}
                className={`p-2.5 rounded-xl border font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                  form.triggerType === 'record_activity'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Zap className="h-4 w-4" />
                <span>{isAr ? 'فوري (نشاط سجل)' : 'Instant Record Activity'}</span>
              </button>
              <button
                type="button"
                onClick={() => setField('triggerType', 'scheduled_condition')}
                className={`p-2.5 rounded-xl border font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                  form.triggerType === 'scheduled_condition'
                    ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Clock className="h-4 w-4" />
                <span>{isAr ? 'مجدول يومي' : 'Daily / Scheduled Alert'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكيان / المجموعة' : 'Entity / Collection'}</label>
                <select
                  value={form.collection}
                  onChange={(e) => handleCollectionChange(e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold"
                >
                  {CUSTOM_EVENT_ENTITIES.map((ent) => (
                    <option key={ent.collection} value={ent.collection}>
                      {isAr ? ent.labelAr : ent.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              {form.triggerType === 'record_activity' ? (
                <>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'العملية' : 'Operation'}</label>
                    <select
                      value={form.operation}
                      onChange={(e) => setField('operation', e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold"
                    >
                      {CUSTOM_EVENT_OPERATIONS.map((op) => (
                        <option key={op.id} value={op.id}>
                          {isAr ? op.labelAr : op.labelEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  {form.operation === 'custom_keyword' ? (
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكلمة المفتاحية' : 'Action Keyword'}</label>
                      <input
                        type="text"
                        value={form.operationKeyword}
                        onChange={(e) => setField('operationKeyword', e.target.value)}
                        placeholder="e.g. settle_custody"
                        className="w-full p-2 rounded-xl border border-slate-200 font-mono"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تبويب الفتح المباشر' : 'Deep-Link Tab'}</label>
                      <input
                        type="text"
                        value={form.targetTab}
                        onChange={(e) => setField('targetTab', e.target.value)}
                        className="w-full p-2 rounded-xl border border-slate-200 font-mono"
                      />
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الساعة (توقيت القاهرة)' : 'Cairo Hour'}</label>
                    <select
                      value={form.scheduleHour}
                      onChange={(e) => setField('scheduleHour', Number(e.target.value))}
                      className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold font-mono"
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {`${String(h).padStart(2, '0')}:00`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'طريقة الإرسال' : 'Alert Grouping'}</label>
                    <select
                      value={form.deliveryMode}
                      onChange={(e) => setField('deliveryMode', e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-200 bg-white font-bold"
                    >
                      <option value="summary">{isAr ? 'إشعار ملخص واحد' : 'Single Summary Alert'}</option>
                      <option value="per_record">{isAr ? 'إشعار لكل سجل (حد 15)' : 'Per Record (Max 15)'}</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {form.triggerType === 'scheduled_condition' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="font-bold text-slate-600 me-1">{isAr ? 'الأيام:' : 'Days:'}</span>
                {WEEKDAYS.map((d) => {
                  const picked = form.scheduleDays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDay(d.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                        picked
                          ? 'bg-amber-500 text-white border-amber-500'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? d.ar : d.en}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 3: Visual Condition Builder */}
          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-black text-slate-900">{isAr ? 'الشروط والمعايير' : 'Conditions'}</span>
                <select
                  value={form.matchMode}
                  onChange={(e) => setField('matchMode', e.target.value)}
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-bold text-[11px]"
                >
                  <option value="ALL">{isAr ? 'كل الشروط (AND)' : 'Match ALL (AND)'}</option>
                  <option value="ANY">{isAr ? 'أي شرط (OR)' : 'Match ANY (OR)'}</option>
                </select>
              </div>
              <button
                type="button"
                onClick={addCondition}
                className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isAr ? 'إضافة شرط' : 'Add Condition'}</span>
              </button>
            </div>

            <datalist id="custom-event-field-suggestions">
              {(entityMeta?.suggestedFields || []).map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>

            <div className="space-y-2">
              {form.conditions.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">
                  {isAr ? 'بدون شروط: سيعمل الحدث على كل السجلات المطابقة.' : 'No conditions: fires on every matching record/operation.'}
                </p>
              ) : (
                form.conditions.map((cond, idx) => {
                  const opMeta = CUSTOM_EVENT_OPERATORS.find((o) => o.id === cond.operator);
                  const needsValue = opMeta ? opMeta.needsValue : true;
                  return (
                    <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        type="text"
                        list="custom-event-field-suggestions"
                        value={cond.field}
                        onChange={(e) => updateCondition(idx, { field: e.target.value })}
                        placeholder={isAr ? 'اسم الحقل (مثل amount)' : 'Field (e.g. amount or totals.net)'}
                        className="flex-1 min-w-[140px] p-2 rounded-xl border border-slate-200 font-mono text-[11px]"
                      />
                      <select
                        value={cond.operator}
                        onChange={(e) => updateCondition(idx, { operator: e.target.value })}
                        className="p-2 rounded-xl border border-slate-200 bg-white font-bold text-[11px] min-w-[155px]"
                      >
                        {availableOperators.map((op) => (
                          <option key={op.id} value={op.id}>
                            {isAr ? op.labelAr : op.labelEn}
                          </option>
                        ))}
                      </select>
                      {needsValue ? (
                        <input
                          type="text"
                          value={cond.value}
                          onChange={(e) => updateCondition(idx, { value: e.target.value })}
                          placeholder={opMeta?.hintEn ? opMeta.hintEn.slice(0, 32) : 'Value'}
                          className="flex-1 min-w-[130px] p-2 rounded-xl border border-slate-200 text-[11px] font-bold"
                        />
                      ) : (
                        <div className="flex-1 min-w-[130px] p-2 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-[10px] text-slate-400 text-center">
                          {isAr ? 'لا يتطلب قيمة' : 'No value needed'}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => removeCondition(idx)}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Section 4: Message Templates */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-slate-600 me-1">{isAr ? 'إدراج متغير:' : 'Insert Token:'}</span>
              {PLACEHOLDER_CHIPS.map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => insertToken(isAr ? 'messageTemplateAr' : 'messageTemplateEn', tok)}
                  className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 font-mono text-[10px] cursor-pointer"
                >
                  {tok}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'عنوان الرسالة (عربي)' : 'Title Template (AR)'}</label>
                <input
                  type="text"
                  value={form.titleTemplateAr}
                  onChange={(e) => setField('titleTemplateAr', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'عنوان الرسالة (إنجليزي)' : 'Title Template (EN)'}</label>
                <input
                  type="text"
                  value={form.titleTemplateEn}
                  onChange={(e) => setField('titleTemplateEn', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-200 font-bold font-sans"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نص الرسالة (عربي)' : 'Message Template (AR)'}</label>
                <textarea
                  rows={2}
                  value={form.messageTemplateAr}
                  onChange={(e) => setField('messageTemplateAr', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-200 font-medium"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نص الرسالة (إنجليزي)' : 'Message Template (EN)'}</label>
                <textarea
                  rows={2}
                  value={form.messageTemplateEn}
                  onChange={(e) => setField('messageTemplateEn', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-200 font-medium font-sans"
                />
              </div>
            </div>
          </div>

          {/* Section 5: Dry Run & Live Test */}
          <div className="p-4 rounded-2xl bg-slate-900 text-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-xs text-emerald-400">
                {isAr ? 'اختبار ومراجعة القاعدة قبل الحفظ' : 'Dry Run & Live Test'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isTesting}
                  onClick={() => handleRunTest('dry_run')}
                  className="px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isTesting ? <PeacockLoader size="xxs" inline variant="white" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{isAr ? 'معاينة (Dry Run)' : 'Dry Run'}</span>
                </button>
                <button
                  type="button"
                  disabled={isTesting}
                  onClick={() => handleRunTest('live_test')}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{isAr ? 'إرسال اختبار فعلي' : 'Live Test Push'}</span>
                </button>
              </div>
            </div>

            {testError && (
              <div className="p-2.5 rounded-xl bg-rose-950 border border-rose-800 text-rose-300 text-[11px] font-bold">
                {testError}
              </div>
            )}

            {testResult && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5">
                    {testResult.matched ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 text-amber-400" />
                    )}
                    <span>
                      {isAr
                        ? `مطابقات: ${testResult.matchCount ?? (testResult.matched ? 1 : 0)} من أصل ${testResult.scannedCount ?? 1}`
                        : `Matches: ${testResult.matchCount ?? (testResult.matched ? 1 : 0)} / ${testResult.scannedCount ?? 1} scanned`}
                    </span>
                  </span>
                  <span className="text-slate-400 font-mono">
                    {isAr ? `مستلمون: ${testResult.audienceCount ?? 0}` : `Recipients: ${testResult.audienceCount ?? 0}`}
                  </span>
                </div>

                <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="font-bold text-white">
                    {isAr ? testResult.renderedTitleAr : testResult.renderedTitleEn}
                  </div>
                  <div className="text-slate-300 mt-0.5">
                    {isAr ? testResult.renderedMessageAr : testResult.renderedMessageEn}
                  </div>
                </div>

                {Array.isArray(testResult.sampleMatches?.[0]?.conditionResults) &&
                  testResult.sampleMatches[0].conditionResults.length > 0 && (
                    <div className="space-y-1 font-mono text-[10px]">
                      {testResult.sampleMatches[0].conditionResults.map((r, i) => (
                        <div key={i} className={r.passed ? 'text-emerald-400' : 'text-rose-400'}>
                          {r.passed ? '✓' : '✗'} {r.field} {r.operator} {r.expectedValue || ''} (actual: {JSON.stringify(r.actualValue)})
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

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
            >
              {isSaving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="h-4 w-4" />}
              <span>{isEditing ? (isAr ? 'حفظ التعديلات' : 'Update Event') : (isAr ? 'إنشاء الحدث' : 'Create Event')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

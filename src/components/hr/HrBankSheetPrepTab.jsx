import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { httpsCallable } from 'firebase/functions';
import {
  Lock,
  Unlock,
  KeyRound,
  Save,
  Trash2,
  Plus,
  RotateCcw,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  Users,
  Pencil,
  X,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  Layers,
  CalendarRange,
} from 'lucide-react';
import { functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import ResponsiveModal from '../ResponsiveModal';
import SearchableSelect from '../SearchableSelect';
import {
  DEFAULT_REALLOCATION_COLUMNS,
  ISO_DATE_PATTERN,
  round2,
  createDefaultTemplate,
  normalizeReallocationConfig,
  resolveTemplateForMonth,
  isTemplateActiveForMonth,
  isTemplateActiveOnDate,
  findTemplatePeriodOverlaps,
  computeReallocationMatrix,
  getPayrollLineBankAmount,
  buildConsolidatedBankSheet,
  formatBankSheetTsv,
} from '../../utils/hrBankPrepHelpers';
import { getTodayIsoDate } from '../../utils/hrHelpers';

const PIN_PATTERN = /^\d{4,8}$/;

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtSigned(n) {
  const v = round2(n);
  if (Math.abs(v) < 0.005) return '0';
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return v > 0 ? `+${abs}` : `-${abs}`;
}

function runStatusLabel(status, isAr) {
  switch (String(status || '').toLowerCase()) {
    case 'draft':
      return {
        label: isAr ? 'مسودة' : 'Draft',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'partially_approved':
      return {
        label: isAr ? 'اعتماد جزئي' : 'Partially Approved',
        cls: 'bg-sky-50 text-sky-800 border-sky-200',
      };
    case 'approved':
      return {
        label: isAr ? 'معتمد' : 'Approved',
        cls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      };
    case 'partially_paid':
      return {
        label: isAr ? 'صرف جزئي' : 'Partially Paid',
        cls: 'bg-violet-50 text-violet-800 border-violet-200',
      };
    case 'paid':
      return {
        label: isAr ? 'مدفوع' : 'Paid',
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    default:
      return {
        label: isAr ? 'لا يوجد مسير' : 'No Run',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
      };
  }
}

export default function HrBankSheetPrepTab({
  employees = [],
  payrollLines = [],
  runStatus = null,
  monthKey,
  onMonthChange,
  currentUser = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  // Security & gate state (PIN kept strictly in React memory, never persisted to browser storage)
  const [statusLoading, setStatusLoading] = useState(true);
  const [isConfigured, setIsConfigured] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [sessionPin, setSessionPin] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState('');

  // Vault period-based templates config
  const [templates, setTemplates] = useState(() => [
    createDefaultTemplate({
      id: 'tpl_default',
      name: '',
      startDate: monthKey ? `${monthKey.slice(0, 4)}-01-01` : '2026-01-01',
      endDate: '',
    }),
  ]);
  const [activeTemplateId, setActiveTemplateId] = useState('tpl_default');
  const [savedMonths, setSavedMonths] = useState([]);
  const [configDirty, setConfigDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId) || templates[0] || null,
    [templates, activeTemplateId]
  );
  const memberIds = activeTemplate?.memberEmployeeIds || [];
  const columns = activeTemplate?.columns || [];
  const matchedTemplateForMonth = useMemo(
    () => resolveTemplateForMonth(templates, monthKey),
    [templates, monthKey]
  );
  const templateOverlaps = useMemo(
    () => findTemplatePeriodOverlaps(templates),
    [templates]
  );

  // Helper to update only the currently selected template
  const patchActiveTemplate = (updater) => {
    if (!activeTemplate?.id) return;
    setTemplates((prev) =>
      prev.map((tpl) => {
        if (tpl.id !== activeTemplate.id) return tpl;
        return typeof updater === 'function' ? updater(tpl) : { ...tpl, ...updater };
      })
    );
    setConfigDirty(true);
  };

  // Per-month session state
  const [declaredOverrides, setDeclaredOverrides] = useState({});
  const [exceptionalAmounts, setExceptionalAmounts] = useState({});
  const [sessionNote, setSessionNote] = useState('');
  const [sessionMeta, setSessionMeta] = useState(null); // { savedAt, savedBy } | null
  const [sessionDirty, setSessionDirty] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [savingSession, setSavingSession] = useState(false);

  // UI controls
  const [addMemberId, setAddMemberId] = useState('');
  const [columnModal, setColumnModal] = useState(null); // { mode: 'add'|'edit', id?, labelAr, labelEn }
  const [templateModal, setTemplateModal] = useState(null); // { mode: 'add'|'edit', id?, name, startDate, endDate, copyCurrent, error }
  const [changePinModal, setChangePinModal] = useState(false);
  const [changePinForm, setChangePinForm] = useState({ currentPin: '', newPin: '', confirmPin: '' });
  const [changePinBusy, setChangePinBusy] = useState(false);
  const [changePinError, setChangePinError] = useState('');
  const [templatesExpanded, setTemplatesExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [copiedAt, setCopiedAt] = useState(0);

  // Avoid reloading session for the same month we just unlocked with
  const lastLoadedMonthRef = useRef('');

  const clearVaultMemory = () => {
    setIsUnlocked(false);
    setSessionPin('');
    setPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setGateError('');
    setTemplates([
      createDefaultTemplate({
        id: 'tpl_default',
        name: '',
        startDate: monthKey ? `${monthKey.slice(0, 4)}-01-01` : '2026-01-01',
        endDate: '',
      }),
    ]);
    setActiveTemplateId('tpl_default');
    setSavedMonths([]);
    setTemplateModal(null);
    setTemplatesExpanded(false);
    setDeclaredOverrides({});
    setExceptionalAmounts({});
    setSessionNote('');
    setSessionMeta(null);
    setConfigDirty(false);
    setSessionDirty(false);
    setExpandedGroups(new Set());
    lastLoadedMonthRef.current = '';
  };

  // Clear in-memory PIN and sensitive data on unmount
  useEffect(() => {
    return () => {
      lastLoadedMonthRef.current = '';
    };
  }, []);

  // Check whether passcode has been configured on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatusLoading(true);
      setGateError('');
      try {
        const fn = httpsCallable(functions, 'hrBankPrepStatus');
        const res = await fn({});
        if (!cancelled) {
          setIsConfigured(Boolean(res?.data?.isConfigured));
        }
      } catch (err) {
        if (!cancelled) {
          setGateError(
            err?.message || (isAr ? 'تعذر التحقق من حالة رمز المرور.' : 'Unable to check passcode status.')
          );
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyLoadedConfig = (rawCfg, preferredTemplateId = '') => {
    const fallbackStart = monthKey ? `${monthKey.slice(0, 4)}-01-01` : '2026-01-01';
    const norm = normalizeReallocationConfig(rawCfg || {}, fallbackStart);
    setTemplates(norm.templates);
    setSavedMonths(norm.savedMonths);
    const keepExisting = preferredTemplateId && norm.templates.some((t) => t.id === preferredTemplateId);
    if (keepExisting) {
      setActiveTemplateId(preferredTemplateId);
    } else {
      const matched = resolveTemplateForMonth(norm.templates, monthKey);
      setActiveTemplateId(matched?.id || norm.templates[0]?.id || '');
    }
    setConfigDirty(false);
  };

  const applyLoadedSession = (rawSess) => {
    if (rawSess && typeof rawSess === 'object') {
      setDeclaredOverrides(
        rawSess.declaredOverrides && typeof rawSess.declaredOverrides === 'object'
          ? { ...rawSess.declaredOverrides }
          : {}
      );
      setExceptionalAmounts(
        rawSess.exceptionalAmounts && typeof rawSess.exceptionalAmounts === 'object'
          ? { ...rawSess.exceptionalAmounts }
          : {}
      );
      setSessionNote(String(rawSess.note || ''));
      setSessionMeta({
        savedAt: rawSess.savedAt || '',
        savedBy: rawSess.savedBy || '',
      });
    } else {
      setDeclaredOverrides({});
      setExceptionalAmounts({});
      setSessionNote('');
      setSessionMeta(null);
    }
    setSessionDirty(false);
  };

  // Reload session and auto-select matching template whenever monthKey changes while unlocked
  useEffect(() => {
    if (!isUnlocked || !sessionPin || !monthKey) return;
    if (lastLoadedMonthRef.current === monthKey) return;
    const matched = resolveTemplateForMonth(templates, monthKey);
    if (matched) {
      setActiveTemplateId(matched.id);
    }
    let cancelled = false;
    (async () => {
      setSessionLoading(true);
      try {
        const fn = httpsCallable(functions, 'hrBankPrepLoadSession');
        const res = await fn({ pin: sessionPin, monthKey });
        if (!cancelled) {
          lastLoadedMonthRef.current = monthKey;
          applyLoadedSession(res?.data?.session || null);
        }
      } catch (err) {
        if (!cancelled) {
          toast.error(
            err?.message || (isAr ? 'تعذر تحميل جلسة الشهر.' : 'Failed to load monthly session.')
          );
        }
      } finally {
        if (!cancelled) setSessionLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, sessionPin, monthKey, templates]);

  const handleSetInitialPin = async (e) => {
    e.preventDefault();
    setGateError('');
    const p1 = newPinInput.trim();
    const p2 = confirmPinInput.trim();
    if (!PIN_PATTERN.test(p1)) {
      setGateError(isAr ? 'رمز المرور يجب أن يكون من 4 إلى 8 أرقام.' : 'Passcode must be 4 to 8 numeric digits.');
      return;
    }
    if (p1 !== p2) {
      setGateError(isAr ? 'رمزا المرور غير متطابقين.' : 'Passcodes do not match.');
      return;
    }
    setGateBusy(true);
    try {
      const setPinFn = httpsCallable(functions, 'hrBankPrepSetPin');
      await setPinFn({ newPin: p1, currentUser });
      setIsConfigured(true);
      const unlockFn = httpsCallable(functions, 'hrBankPrepUnlock');
      const res = await unlockFn({ pin: p1, monthKey });
      if (res?.data?.valid) {
        setSessionPin(p1);
        setNewPinInput('');
        setConfirmPinInput('');
        applyLoadedConfig(res.data.config);
        applyLoadedSession(res.data.session);
        lastLoadedMonthRef.current = monthKey;
        setIsUnlocked(true);
        toast.success(isAr ? 'تم إعداد رمز المرور وفتح الأداة.' : 'Passcode configured and unlocked.');
      }
    } catch (err) {
      setGateError(err?.message || (isAr ? 'فشل حفظ رمز المرور.' : 'Failed to set passcode.'));
    } finally {
      setGateBusy(false);
    }
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    setGateError('');
    const clean = pinInput.trim();
    if (!PIN_PATTERN.test(clean)) {
      setGateError(isAr ? 'يرجى إدخال رمز مرور مكون من 4 إلى 8 أرقام.' : 'Enter a 4 to 8 digit passcode.');
      return;
    }
    setGateBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrBankPrepUnlock');
      const res = await fn({ pin: clean, monthKey });
      if (!res?.data?.valid) {
        setGateError(isAr ? 'رمز المرور غير صحيح.' : 'Invalid passcode.');
        return;
      }
      setSessionPin(clean);
      setPinInput('');
      applyLoadedConfig(res.data.config);
      applyLoadedSession(res.data.session);
      lastLoadedMonthRef.current = monthKey;
      setIsUnlocked(true);
    } catch (err) {
      setGateError(err?.message || (isAr ? 'تعذر التحقق من رمز المرور.' : 'Failed to verify passcode.'));
    } finally {
      setGateBusy(false);
    }
  };

  const handleChangePinSubmit = async (e) => {
    e.preventDefault();
    setChangePinError('');
    const cur = changePinForm.currentPin.trim();
    const np = changePinForm.newPin.trim();
    const cp = changePinForm.confirmPin.trim();
    if (!PIN_PATTERN.test(cur)) {
      setChangePinError(isAr ? 'أدخل رمز المرور الحالي بشكل صحيح.' : 'Enter your current 4–8 digit passcode.');
      return;
    }
    if (!PIN_PATTERN.test(np)) {
      setChangePinError(isAr ? 'رمز المرور الجديد يجب أن يكون من 4 إلى 8 أرقام.' : 'New passcode must be 4 to 8 numeric digits.');
      return;
    }
    if (np !== cp) {
      setChangePinError(isAr ? 'رمزا المرور الجديدان غير متطابقين.' : 'New passcodes do not match.');
      return;
    }
    setChangePinBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrBankPrepSetPin');
      await fn({ currentPin: cur, newPin: np, currentUser });
      setSessionPin(np);
      setChangePinModal(false);
      setChangePinForm({ currentPin: '', newPin: '', confirmPin: '' });
      toast.success(isAr ? 'تم تغيير رمز المرور بنجاح.' : 'Passcode updated.');
    } catch (err) {
      setChangePinError(err?.message || (isAr ? 'فشل تغيير رمز المرور.' : 'Failed to change passcode.'));
    } finally {
      setChangePinBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!sessionPin) return;
    setSavingConfig(true);
    try {
      const fn = httpsCallable(functions, 'hrBankPrepSaveConfig');
      const res = await fn({
        pin: sessionPin,
        config: {
          templates,
        },
        currentUser,
      });
      if (res?.data?.config) {
        applyLoadedConfig(res.data.config, activeTemplate?.id || '');
      } else {
        setConfigDirty(false);
      }
      toast.success(isAr ? 'تم حفظ القوالب والفترات.' : 'Templates saved.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ القوالب.' : 'Failed to save templates.'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveSession = async () => {
    if (!sessionPin || !monthKey) return;
    setSavingSession(true);
    try {
      const fn = httpsCallable(functions, 'hrBankPrepSaveSession');
      const res = await fn({
        pin: sessionPin,
        monthKey,
        session: {
          templateId: activeTemplate?.id || '',
          declaredOverrides,
          exceptionalAmounts,
          note: sessionNote,
        },
        currentUser,
      });
      if (res?.data?.savedMonths) setSavedMonths(res.data.savedMonths);
      if (res?.data?.session) applyLoadedSession(res.data.session);
      toast.success(isAr ? `تم حفظ جلسة شهر ${monthKey}.` : `Saved session for ${monthKey}.`);
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ الجلسة.' : 'Failed to save session.'));
    } finally {
      setSavingSession(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!sessionPin || !monthKey) return;
    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف جلسة الشهر' : 'Delete Monthly Session',
      message: isAr
        ? `سيتم حذف التعديلات الاستثنائية وتجاوزات شهر ${monthKey} فقط. لن يتأثر القالب الثابت أو مسير الرواتب.`
        : `This removes saved overrides & exceptional amounts for ${monthKey} only. Your template and official payroll are untouched.`,
      confirmText: isAr ? 'حذف' : 'Delete',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!ok) return;
    try {
      const fn = httpsCallable(functions, 'hrBankPrepDeleteSession');
      const res = await fn({ pin: sessionPin, monthKey });
      if (res?.data?.savedMonths) setSavedMonths(res.data.savedMonths);
      applyLoadedSession(null);
      toast.success(isAr ? 'تم حذف جلسة الشهر.' : 'Monthly session deleted.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حذف الجلسة.' : 'Failed to delete session.'));
    }
  };

  // Lookup maps
  const employeeById = useMemo(() => {
    const m = new Map();
    employees.forEach((e) => {
      if (e?.id) m.set(String(e.id), e);
    });
    return m;
  }, [employees]);

  const payrollBankByEmpId = useMemo(() => {
    const out = {};
    (Array.isArray(payrollLines) ? payrollLines : []).forEach((line) => {
      const eid = String(line?.employeeId || '').trim();
      if (!eid) return;
      out[eid] = getPayrollLineBankAmount(line);
    });
    return out;
  }, [payrollLines]);

  const activeAddMemberOptions = useMemo(() => {
    const selectedSet = new Set(memberIds);
    return employees
      .filter((e) => e && e.id && !selectedSet.has(String(e.id)) && e.status !== 'inactive' && e.isActive !== false)
      .map((e) => ({
        value: String(e.id),
        label: isAr ? (e.nameAr || e.nameEn || e.id) : (e.nameEn || e.nameAr || e.id),
        sublabel: e.employeeCode || e.id,
      }));
  }, [employees, memberIds, isAr]);

  // Effective declared amounts (override takes priority over payroll run bankPayAmount)
  const declaredByEmpId = useMemo(() => {
    const out = {};
    memberIds.forEach((empId) => {
      if (Object.prototype.hasOwnProperty.call(declaredOverrides, empId)) {
        out[empId] = round2(declaredOverrides[empId]);
      } else {
        out[empId] = round2(payrollBankByEmpId[empId] || 0);
      }
    });
    return out;
  }, [memberIds, declaredOverrides, payrollBankByEmpId]);

  const matrix = useMemo(
    () =>
      computeReallocationMatrix({
        memberIds,
        declaredByEmpId,
        columns,
        exceptionalByEmpId: exceptionalAmounts,
      }),
    [memberIds, declaredByEmpId, columns, exceptionalAmounts]
  );

  const reallocatedByEmpId = useMemo(() => {
    const out = {};
    matrix.rows.forEach((r) => {
      out[r.employeeId] = r.finalAmount;
    });
    return out;
  }, [matrix.rows]);

  const bankSheet = useMemo(
    () =>
      buildConsolidatedBankSheet({
        employees,
        payrollLines,
        reallocatedByEmpId,
      }),
    [employees, payrollLines, reallocatedByEmpId]
  );

  const todayIso = getTodayIsoDate();
  const isTemplateValidForToday = isTemplateActiveOnDate(activeTemplate, todayIso);

  const canCopy =
    isTemplateValidForToday &&
    matrix.isValid &&
    !bankSheet.hasValidationErrors &&
    bankSheet.rows.length > 0;

  const handleCopyTsv = async () => {
    if (!canCopy) return;
    const tsv = formatBankSheetTsv(bankSheet.rows);
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedAt(Date.now());
      toast.success(
        isAr
          ? `تم نسخ ${bankSheet.rows.length} صفاً جاهزاً للصق في الخلية A2.`
          : `Copied ${bankSheet.rows.length} rows ready to paste into A2.`
      );
      setTimeout(() => setCopiedAt(0), 2500);
    } catch {
      toast.error(isAr ? 'تعذر النسخ إلى الحافظة.' : 'Clipboard copy failed.');
    }
  };

  // Mutators (scoped to activeTemplate)
  const handleAddMember = (empId) => {
    const id = String(empId || '').trim();
    if (!id || memberIds.includes(id)) return;
    patchActiveTemplate((tpl) => ({
      ...tpl,
      memberEmployeeIds: [...tpl.memberEmployeeIds, id],
    }));
    setAddMemberId('');
  };

  const handleRemoveMember = (empId) => {
    patchActiveTemplate((tpl) => ({
      ...tpl,
      memberEmployeeIds: tpl.memberEmployeeIds.filter((id) => id !== empId),
      columns: tpl.columns.map((col) => {
        const nextAmounts = { ...(col.amounts || {}) };
        delete nextAmounts[empId];
        return { ...col, amounts: nextAmounts };
      }),
    }));
    setDeclaredOverrides((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, empId)) return prev;
      const next = { ...prev };
      delete next[empId];
      return next;
    });
    setExceptionalAmounts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, empId)) return prev;
      const next = { ...prev };
      delete next[empId];
      return next;
    });
  };

  const handleColumnAmountChange = (colId, empId, rawVal) => {
    patchActiveTemplate((tpl) => ({
      ...tpl,
      columns: tpl.columns.map((col) => {
        if (col.id !== colId) return col;
        const nextAmounts = { ...(col.amounts || {}) };
        if (rawVal === '' || rawVal === null || rawVal === undefined) {
          delete nextAmounts[empId];
        } else {
          const num = Number(rawVal);
          if (Number.isFinite(num)) {
            nextAmounts[empId] = num;
          }
        }
        return { ...col, amounts: nextAmounts };
      }),
    }));
  };

  const handleDeclaredChange = (empId, rawVal) => {
    setDeclaredOverrides((prev) => {
      const next = { ...prev };
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        delete next[empId];
      } else {
        const num = Number(rawVal);
        if (Number.isFinite(num)) next[empId] = num;
      }
      return next;
    });
    setSessionDirty(true);
  };

  const handleResetDeclared = (empId) => {
    setDeclaredOverrides((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, empId)) return prev;
      const next = { ...prev };
      delete next[empId];
      return next;
    });
    setSessionDirty(true);
  };

  const handleExceptionalChange = (empId, rawVal) => {
    setExceptionalAmounts((prev) => {
      const next = { ...prev };
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        delete next[empId];
      } else {
        const num = Number(rawVal);
        if (Number.isFinite(num)) next[empId] = num;
      }
      return next;
    });
    setSessionDirty(true);
  };

  const handleSaveColumnModal = (e) => {
    e.preventDefault();
    if (!columnModal) return;
    const labelAr = String(columnModal.labelAr || '').trim();
    const labelEn = String(columnModal.labelEn || '').trim();
    if (!labelAr && !labelEn) return;
    if (columnModal.mode === 'add') {
      const slug = `col_${Date.now().toString(36)}`;
      patchActiveTemplate((tpl) => ({
        ...tpl,
        columns: [
          ...tpl.columns,
          {
            id: slug,
            labelAr: labelAr || labelEn,
            labelEn: labelEn || labelAr,
            amounts: {},
          },
        ],
      }));
    } else if (columnModal.mode === 'edit' && columnModal.id) {
      patchActiveTemplate((tpl) => ({
        ...tpl,
        columns: tpl.columns.map((c) =>
          c.id === columnModal.id
            ? { ...c, labelAr: labelAr || labelEn, labelEn: labelEn || labelAr }
            : c
        ),
      }));
    }
    setColumnModal(null);
  };

  const handleDeleteColumn = (colId) => {
    patchActiveTemplate((tpl) => ({
      ...tpl,
      columns: tpl.columns.filter((c) => c.id !== colId),
    }));
  };

  const openNewTemplateModal = () => {
    setTemplateModal({
      mode: 'add',
      name: '',
      startDate: monthKey ? `${monthKey}-01` : `${new Date().getFullYear()}-01-01`,
      endDate: '',
      copyCurrent: Boolean(activeTemplate),
      error: '',
    });
  };

  const openEditTemplateModal = (tpl) => {
    if (!tpl) return;
    setTemplateModal({
      mode: 'edit',
      id: tpl.id,
      name: tpl.name || '',
      startDate: tpl.startDate || '',
      endDate: tpl.endDate || '',
      copyCurrent: false,
      error: '',
    });
  };

  const handleSaveTemplateModal = (e) => {
    e.preventDefault();
    if (!templateModal) return;
    const startDate = String(templateModal.startDate || '').trim();
    const endDate = String(templateModal.endDate || '').trim();
    const name = String(templateModal.name || '').trim();

    if (!ISO_DATE_PATTERN.test(startDate)) {
      setTemplateModal((p) => ({
        ...p,
        error: isAr ? 'تاريخ البداية مطلوب.' : 'Start date is required.',
      }));
      return;
    }
    if (endDate && !ISO_DATE_PATTERN.test(endDate)) {
      setTemplateModal((p) => ({
        ...p,
        error: isAr ? 'تاريخ النهاية غير صالح.' : 'Invalid end date.',
      }));
      return;
    }
    if (endDate && endDate < startDate) {
      setTemplateModal((p) => ({
        ...p,
        error: isAr
          ? 'تاريخ النهاية لا يمكن أن يكون قبل تاريخ البداية.'
          : 'End date cannot be before start date.',
      }));
      return;
    }

    if (templateModal.mode === 'add') {
      const id = `tpl_${Date.now().toString(36)}`;
      const clonedMembers =
        templateModal.copyCurrent && activeTemplate
          ? [...activeTemplate.memberEmployeeIds]
          : [];
      const clonedCols =
        templateModal.copyCurrent && activeTemplate
          ? activeTemplate.columns.map((c) => ({
              ...c,
              amounts: { ...(c.amounts || {}) },
            }))
          : DEFAULT_REALLOCATION_COLUMNS.map((c) => ({ ...c, amounts: {} }));
      const created = createDefaultTemplate({
        id,
        name,
        startDate,
        endDate,
        memberEmployeeIds: clonedMembers,
        columns: clonedCols,
      });
      setTemplates((prev) =>
        [...prev, created].sort((a, b) => a.startDate.localeCompare(b.startDate))
      );
      setActiveTemplateId(created.id);
    } else if (templateModal.mode === 'edit' && templateModal.id) {
      setTemplates((prev) =>
        prev
          .map((t) =>
            t.id === templateModal.id
              ? { ...t, name, startDate, endDate }
              : t
          )
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
      );
    }
    setConfigDirty(true);
    setTemplateModal(null);
    setTemplatesExpanded(false);
  };

  const handleDeleteTemplate = async (tpl) => {
    if (!tpl || templates.length <= 1) return;
    const label = tpl.name || `${tpl.startDate} → ${tpl.endDate || (isAr ? 'مفتوح' : 'Open')}`;
    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف القالب' : 'Delete Template',
      message: isAr
        ? `سيتم حذف القالب "${label}". اضغط "حفظ القوالب" لتثبيت التغيير.`
        : `Delete template "${label}"? Click "Save Templates" to persist.`,
      confirmText: isAr ? 'حذف' : 'Delete',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!ok) return;
    setTemplates((prev) => {
      const next = prev.filter((t) => t.id !== tpl.id);
      if (activeTemplateId === tpl.id) {
        const matched = resolveTemplateForMonth(next, monthKey);
        setActiveTemplateId(matched?.id || next[0]?.id || '');
      }
      return next;
    });
    setConfigDirty(true);
  };

  const toggleGroupExpand = (groupKey) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  // RENDER: LOADING GATE
  if (statusLoading) {
    return (
      <div className="py-12 flex justify-center">
        <PeacockLoader size="md" />
      </div>
    );
  }

  // RENDER: PASSCODE GATE (FIRST-TIME SETUP OR UNLOCK)
  if (!isUnlocked) {
    return (
      <div className="max-w-md mx-auto py-10 px-4">
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 space-y-5 text-center shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center mx-auto">
            {isConfigured ? <Lock className="w-6 h-6" /> : <KeyRound className="w-6 h-6" />}
          </div>

          <div className="space-y-1">
            <h3 className="text-base font-black text-slate-900">
              {isConfigured
                ? isAr ? 'تجهيز كشف البنك — محمي برمز مرور' : 'Bank Sheet Prep — Passcode Protected'
                : isAr ? 'إعداد رمز المرور لأداة كشف البنك' : 'Set Bank Sheet Prep Passcode'}
            </h3>
            <p className="text-xs text-slate-500">
              {isConfigured
                ? isAr
                  ? 'بيئة معزولة خاصة بالمدير العام فقط. يتم القفل تلقائياً عند مغادرة التبويب.'
                  : 'Isolated General Admin workspace. Locks automatically when you leave this tab.'
                : isAr
                ? 'أنشئ رمز مرور مستقل (4 إلى 8 أرقام) خاص بهذه الأداة فقط.'
                : 'Create a dedicated 4–8 digit numeric passcode for this tool only.'}
            </p>
          </div>

          {!isConfigured ? (
            <form onSubmit={handleSetInitialPin} className="space-y-3 text-start">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'رمز المرور الجديد (4–8 أرقام)' : 'New Passcode (4–8 digits)'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={8}
                  value={newPinInput}
                  onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-center font-mono text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تأكيد رمز المرور' : 'Confirm Passcode'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={8}
                  value={confirmPinInput}
                  onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-center font-mono text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              {gateError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
                  {gateError}
                </div>
              )}
              <button
                type="submit"
                disabled={gateBusy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{gateBusy ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ وفتح الأداة' : 'Save & Unlock')}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleUnlock} className="space-y-3">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                maxLength={8}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-center font-mono text-xl tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              {gateError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                  {gateError}
                </div>
              )}
              <button
                type="submit"
                disabled={gateBusy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{gateBusy ? (isAr ? 'جارٍ التحقق...' : 'Verifying...') : (isAr ? 'فتح الأداة' : 'Unlock')}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // RENDER: UNLOCKED ISOLATED WORKSPACE
  const statusBadge = runStatusLabel(runStatus, isAr);
  const isCurrentMonthSaved = savedMonths.includes(monthKey);
  const totalsMatch = Math.abs(round2(matrix.totalFinal - matrix.totalDeclared)) < 0.005;

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{isAr ? 'مدير عام فقط' : 'General Admin Only'}</span>
          </div>

          <input
            type="month"
            value={monthKey}
            onChange={(e) => onMonthChange?.(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
          />

          <span className={`inline-flex items-center px-2.5 py-1 rounded-full border text-[11px] font-bold ${statusBadge.cls}`}>
            {isAr ? `مسير الرواتب: ${statusBadge.label}` : `Payroll Run: ${statusBadge.label}`}
          </span>

          {isCurrentMonthSaved && (
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold"
              title={sessionMeta?.savedAt ? `${sessionMeta.savedBy || ''} · ${sessionMeta.savedAt}` : ''}
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>{isAr ? 'جلسة محفوظة' : 'Saved Session'}</span>
            </span>
          )}

          {sessionLoading && (
            <span className="text-[11px] font-bold text-slate-500">
              {isAr ? 'جارٍ تحميل الجلسة...' : 'Loading session...'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={savingSession}
            onClick={handleSaveSession}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
              sessionDirty
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {savingSession
                ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                : isAr ? 'حفظ جلسة الشهر' : 'Save Session'}
            </span>
          </button>

          {isCurrentMonthSaved && (
            <button
              type="button"
              onClick={handleDeleteSession}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
              title={isAr ? 'حذف جلسة الشهر المحفوظة' : 'Delete saved monthly session'}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isAr ? 'حذف الجلسة' : 'Delete Session'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setChangePinError('');
              setChangePinForm({ currentPin: '', newPin: '', confirmPin: '' });
              setChangePinModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold cursor-pointer"
            title={isAr ? 'تغيير رمز المرور' : 'Change Passcode'}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isAr ? 'رمز المرور' : 'Passcode'}</span>
          </button>

          <button
            type="button"
            onClick={clearVaultMemory}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isAr ? 'قفل' : 'Lock'}</span>
          </button>
        </div>
      </div>

      {/* Quick jump pills for previously saved months */}
      {savedMonths.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-bold text-slate-500">
            {isAr ? 'الجلسات المحفوظة:' : 'Saved Sessions:'}
          </span>
          {savedMonths.map((mk) => (
            <button
              key={mk}
              type="button"
              onClick={() => onMonthChange?.(mk)}
              className={`px-2 py-0.5 rounded-full font-mono font-bold border cursor-pointer ${
                mk === monthKey
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
            >
              {mk}
            </button>
          ))}
        </div>
      )}

      {/* SECTION 1: REALLOCATION MATRIX */}
      <section className="space-y-3 border border-slate-200 rounded-2xl p-4 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-700" />
              <span>{isAr ? '١. مصفوفة إعادة التوزيع (صفرية المجموع)' : '1. Zero-Sum Reallocation Matrix'}</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? 'تعديل خاص بكشف البنك فقط — لا يؤثر إطلاقاً على مسير الرواتب أو القيود المحاسبية.'
                : 'Pre-bank redistribution only — official payroll runs, payslips, and GL entries remain untouched.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-56">
              <SearchableSelect
                options={activeAddMemberOptions}
                value={addMemberId}
                onChange={(val) => handleAddMember(val)}
                placeholder={isAr ? '+ إضافة موظف للمجموعة...' : '+ Add member...'}
              />
            </div>

            <button
              type="button"
              onClick={() => setColumnModal({ mode: 'add', labelAr: '', labelEn: '' })}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isAr ? 'عمود متكرر' : 'Add Column'}</span>
            </button>

            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveConfig}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                configDirty
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {savingConfig
                  ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                  : isAr ? 'حفظ القوالب' : 'Save Templates'}
              </span>
            </button>
          </div>
        </div>

        {/* COLLAPSIBLE TEMPLATE PERIOD BAR (collapsed by default) */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <button
              type="button"
              onClick={() => setTemplatesExpanded((prev) => !prev)}
              className="flex flex-wrap items-center gap-2 text-start cursor-pointer min-w-0 flex-1"
              aria-expanded={templatesExpanded}
            >
              {templatesExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className={`w-3.5 h-3.5 text-slate-500 shrink-0 ${isAr ? 'rotate-180' : ''}`} />
              )}
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-slate-700">
                <CalendarRange className="w-3.5 h-3.5" />
                <span>{isAr ? 'قوالب الفترات' : 'Period Templates'}</span>
              </span>
              <span className="px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-700 font-mono text-[10px] font-bold">
                {templates.length}
              </span>
              {activeTemplate && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-800">
                  {activeTemplate.name && <span>{activeTemplate.name}</span>}
                  <span className="font-mono text-[10px] text-slate-500">
                    {activeTemplate.startDate} → {activeTemplate.endDate || (isAr ? 'مفتوح' : 'Open')}
                  </span>
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                  isTemplateValidForToday
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
                title={`${isAr ? 'تاريخ اليوم' : 'Today'}: ${todayIso}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isTemplateValidForToday ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                <span>
                  {isTemplateValidForToday
                    ? isAr ? `ساري اليوم (${todayIso})` : `Valid today (${todayIso})`
                    : isAr ? `خارج تاريخ اليوم (${todayIso})` : `Outside today (${todayIso})`}
                </span>
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {activeTemplate && (
                <button
                  type="button"
                  onClick={() => openEditTemplateModal(activeTemplate)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-bold cursor-pointer"
                  title={isAr ? 'تعديل فترة القالب' : 'Edit template period'}
                >
                  <Pencil className="w-3 h-3" />
                  <span>{isAr ? 'الفترة' : 'Edit Period'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={openNewTemplateModal}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{isAr ? 'قالب جديد' : 'New Template'}</span>
              </button>
            </div>
          </div>

          {templatesExpanded && (
            <div className="px-3 pb-3 pt-2 border-t border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {templates.map((tpl) => {
                  const isSelected = tpl.id === activeTemplate?.id;
                  const coversToday = isTemplateActiveOnDate(tpl, todayIso);
                  const isWinnerForMonth = matchedTemplateForMonth?.id === tpl.id;
                  const rangeText = `${tpl.startDate} → ${tpl.endDate || (isAr ? 'مفتوح' : 'Open')}`;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setActiveTemplateId(tpl.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : coversToday
                          ? 'bg-white text-slate-800 border-emerald-300 hover:border-emerald-500'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {isWinnerForMonth && (
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                          title={isAr ? `مفعّل لشهر ${monthKey}` : `Active for ${monthKey}`}
                        />
                      )}
                      {tpl.name && <span>{tpl.name}</span>}
                      <span className={`font-mono text-[10px] ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                        {rangeText}
                      </span>
                      <span className={`text-[10px] ${isSelected ? 'text-slate-300' : 'text-slate-400'}`}>
                        ({tpl.memberEmployeeIds.length}·{tpl.columns.length})
                      </span>
                    </button>
                  );
                })}
                {activeTemplate && templates.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(activeTemplate)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer ms-auto"
                    title={isAr ? 'حذف القالب المحدد' : 'Delete selected template'}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isAr ? 'حذف المحدد' : 'Delete Selected'}</span>
                  </button>
                )}
              </div>

              {!matchedTemplateForMonth && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      {isAr
                        ? `لا يوجد قالب تغطي فترته شهر ${monthKey} — يتم عرض القالب المحدد حالياً.`
                        : `No template period covers ${monthKey} — displaying the currently selected template.`}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={openNewTemplateModal}
                    className="underline font-black text-amber-950 cursor-pointer"
                  >
                    {isAr ? `+ إنشاء قالب لـ ${monthKey}` : `+ New Template for ${monthKey}`}
                  </button>
                </div>
              )}

              {templateOverlaps.length > 0 && (
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'توجد فترات قوالب متداخلة — عند التداخل يُطبّق تلقائياً القالب ذو تاريخ البداية الأحدث.'
                      : 'Some template periods overlap — the template with the latest start date applies automatically.'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {memberIds.length === 0 ? (
          <HairlineEmptyState
            isAr={isAr}
            title={isAr ? 'اختر الموظفين الأربعة لبدء الإعداد' : 'Select the 4 employees to get started'}
            subtitle={
              isAr
                ? 'استخدم القائمة أعلاه لإضافة الموظفين الذين تُعاد توزيع رواتبهم، ثم احفظ القالب.'
                : 'Use the selector above to add the reallocation group members, then click Save Template.'
            }
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                {/* BALANCE TOP ROW */}
                <tr className="border-b border-slate-200 bg-slate-50">
                  <th className="sticky start-0 z-20 bg-slate-50 py-1 px-2 text-start text-[10px] font-black text-slate-400 border-e border-slate-300" />
                  <th className="py-1 px-1.5 text-end text-[10px] font-black tracking-wide text-slate-700 border-e border-slate-200">
                    BALANCE
                  </th>
                  {columns.map((col) => {
                    const cb = matrix.columnBalancesById[col.id] || { balance: 0, isBalanced: true };
                    return (
                      <th
                        key={`bal_${col.id}`}
                        className={`py-1 px-1.5 text-center font-mono text-[10px] font-black border-x border-slate-200 ${
                          cb.isBalanced
                            ? 'bg-lime-300 text-slate-900'
                            : 'bg-rose-500 text-white'
                        }`}
                      >
                        {cb.isBalanced ? '0' : fmtSigned(cb.balance)}
                      </th>
                    );
                  })}
                  <th
                    className={`py-1 px-1.5 text-center font-mono text-[10px] font-black border-x border-slate-200 ${
                      Math.abs(matrix.recurringNetBalance) < 0.005
                        ? 'bg-lime-300 text-slate-900'
                        : 'bg-rose-500 text-white'
                    }`}
                  >
                    {Math.abs(matrix.recurringNetBalance) < 0.005 ? '0' : fmtSigned(matrix.recurringNetBalance)}
                  </th>
                  <th
                    className={`py-1 px-1.5 text-center font-mono text-[10px] font-black border-x border-slate-200 ${
                      Math.abs(matrix.exceptionalBalance) < 0.005
                        ? 'bg-lime-300 text-slate-900'
                        : 'bg-rose-500 text-white'
                    }`}
                  >
                    {Math.abs(matrix.exceptionalBalance) < 0.005 ? '0' : fmtSigned(matrix.exceptionalBalance)}
                  </th>
                  <th colSpan={3} className="bg-slate-50" />
                </tr>

                {/* COLUMN HEADERS */}
                <tr className="bg-slate-200 text-slate-900 font-black border-b border-slate-300">
                  <th className="sticky start-0 z-20 bg-slate-200 py-1.5 px-2 text-start min-w-[148px] max-w-[180px] border-e border-slate-300">
                    {isAr ? 'الموظف' : 'Employee'}
                  </th>
                  <th className="py-1.5 px-1.5 text-center min-w-[98px] border-x border-slate-300">
                    {isAr ? 'المعلن بالحسابات' : 'Declared'}
                  </th>
                  {columns.map((col) => (
                    <th
                      key={col.id}
                      className="py-1.5 px-1.5 text-center min-w-[92px] border-x border-slate-300 align-top"
                    >
                      <div className="flex items-start justify-between gap-0.5">
                        <span className="leading-tight flex-1 text-center text-[10px]">
                          {isAr ? col.labelAr : col.labelEn}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setColumnModal({
                                mode: 'edit',
                                id: col.id,
                                labelAr: col.labelAr,
                                labelEn: col.labelEn,
                              })
                            }
                            className="p-0.5 rounded hover:bg-slate-300 text-slate-600 cursor-pointer"
                            title={isAr ? 'تعديل اسم العمود' : 'Rename column'}
                          >
                            <Pencil className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteColumn(col.id)}
                            className="p-0.5 rounded hover:bg-rose-200 text-slate-600 hover:text-rose-700 cursor-pointer"
                            title={isAr ? 'حذف العمود' : 'Delete column'}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                    </th>
                  ))}
                  <th className="py-1.5 px-1.5 text-center min-w-[88px] border-x border-slate-300 text-[10px]">
                    {isAr ? 'صافي زيادات / نقص' : 'Recurring Net'}
                  </th>
                  <th className="py-1.5 px-1.5 text-center min-w-[88px] bg-sky-200 text-sky-950 border-x border-slate-300 text-[10px]">
                    {isAr ? 'استثنائي' : 'Exceptional'}
                  </th>
                  <th className="py-1.5 px-1.5 text-center min-w-[72px] bg-emerald-600 text-white border-x border-slate-300">
                    +
                  </th>
                  <th className="py-1.5 px-1.5 text-center min-w-[72px] bg-rose-600 text-white border-x border-slate-300">
                    -
                  </th>
                  <th className="py-1.5 px-2 text-center min-w-[100px] bg-slate-800 text-white text-[10px]">
                    {isAr ? 'بعد التعديلات' : 'Final Adj.'}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {matrix.rows.map((row) => {
                  const emp = employeeById.get(row.employeeId) || { id: row.employeeId };
                  const isOverridden = Object.prototype.hasOwnProperty.call(
                    declaredOverrides,
                    row.employeeId
                  );
                  const payrollDefault = round2(payrollBankByEmpId[row.employeeId] || 0);

                  return (
                    <tr key={row.employeeId} className="group hover:bg-slate-50">
                      <td className="sticky start-0 z-10 bg-white group-hover:bg-slate-50 py-1.5 px-2 border-e border-slate-300">
                        <div className="flex items-start justify-between gap-1">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate max-w-[130px]" title={isAr ? (emp.nameAr || emp.nameEn || row.employeeId) : (emp.nameEn || emp.nameAr || row.employeeId)}>
                              {isAr ? (emp.nameAr || emp.nameEn || row.employeeId) : (emp.nameEn || emp.nameAr || row.employeeId)}
                            </div>
                            <CopyableCode code={emp.employeeCode || row.employeeId} />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(row.employeeId)}
                            className="p-0.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                            title={isAr ? 'إزالة من المجموعة' : 'Remove from group'}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </td>

                      {/* Declared salary (auto-prefilled from Payroll Run, editable override) */}
                      <td className="py-1 px-1.5 border-x border-slate-200">
                        <div className="space-y-0.5">
                          <input
                            type="number"
                            step="any"
                            value={
                              isOverridden
                                ? declaredOverrides[row.employeeId]
                                : payrollDefault
                            }
                            onChange={(e) => handleDeclaredChange(row.employeeId, e.target.value)}
                            className={`w-full px-1.5 py-1 rounded-md border font-mono text-[11px] text-end focus:outline-none focus:ring-1 ${
                              isOverridden
                                ? 'border-amber-400 bg-amber-50 font-bold text-amber-950 focus:ring-amber-500'
                                : 'border-slate-200 bg-white text-slate-900 focus:ring-slate-500'
                            }`}
                          />
                          {isOverridden && (
                            <div className="flex items-center justify-between gap-1 text-[9px]">
                              <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                                {isAr ? 'معدّل' : 'Edit'}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleResetDeclared(row.employeeId)}
                                className="inline-flex items-center gap-0.5 text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                                title={isAr ? `استعادة من المسير (${fmtMoney(payrollDefault)})` : `Reset to payroll (${fmtMoney(payrollDefault)})`}
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>{isAr ? 'استعادة' : 'Reset'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Recurring reallocation columns */}
                      {columns.map((col) => {
                        const rawVal = col.amounts?.[row.employeeId];
                        return (
                          <td key={`${row.employeeId}_${col.id}`} className="py-1 px-1.5 border-x border-slate-200">
                            <input
                              type="number"
                              step="any"
                              value={rawVal === undefined || rawVal === null ? '' : rawVal}
                              placeholder="0"
                              onChange={(e) =>
                                handleColumnAmountChange(col.id, row.employeeId, e.target.value)
                              }
                              className="w-full px-1.5 py-1 rounded-md border border-slate-200 bg-white font-mono text-[11px] text-end text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-500"
                            />
                          </td>
                        );
                      })}

                      {/* Recurring Net */}
                      <td className="py-1.5 px-1.5 border-x border-slate-200 bg-slate-50 font-mono font-bold text-end text-slate-800">
                        {fmtMoney(row.recurringNet)}
                      </td>

                      {/* Exceptional (per-session) */}
                      <td className="py-1 px-1.5 border-x border-slate-200 bg-sky-50/50">
                        <input
                          type="number"
                          step="any"
                          value={
                            Object.prototype.hasOwnProperty.call(exceptionalAmounts, row.employeeId)
                              ? exceptionalAmounts[row.employeeId]
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => handleExceptionalChange(row.employeeId, e.target.value)}
                          className="w-full px-1.5 py-1 rounded-md border border-sky-200 bg-white font-mono text-[11px] text-end text-sky-950 focus:outline-none focus:ring-1 focus:ring-sky-500"
                        />
                      </td>

                      {/* + (Green) */}
                      <td className="py-1.5 px-1.5 border-x border-slate-200 bg-emerald-50 font-mono font-bold text-end text-emerald-800">
                        {fmtMoney(row.positiveTotal)}
                      </td>

                      {/* - (Red) */}
                      <td className="py-1.5 px-1.5 border-x border-slate-200 bg-rose-50 font-mono font-bold text-end text-rose-800">
                        {fmtMoney(row.negativeTotal)}
                      </td>

                      {/* Final After Adjustments */}
                      <td
                        className={`py-1.5 px-2 font-mono font-black text-end ${
                          row.isNegative
                            ? 'bg-rose-600 text-white'
                            : 'bg-slate-800 text-white'
                        }`}
                      >
                        {fmtMoney(row.finalAmount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300 font-black">
                  <td className="sticky start-0 z-10 bg-slate-100 py-1.5 px-2 text-slate-800 border-e border-slate-300">
                    {isAr ? 'الإجمالي' : 'Totals'}
                  </td>
                  <td className="py-1.5 px-1.5 border-x border-slate-200 font-mono text-end text-slate-900">
                    {fmtMoney(matrix.totalDeclared)}
                  </td>
                  {columns.map((col) => {
                    const cb = matrix.columnBalancesById[col.id] || { balance: 0, isBalanced: true };
                    return (
                      <td
                        key={`ft_${col.id}`}
                        className={`py-1.5 px-1.5 border-x border-slate-200 font-mono text-end ${
                          cb.isBalanced ? 'text-slate-400' : 'text-rose-700'
                        }`}
                      >
                        {fmtMoney(cb.balance)}
                      </td>
                    );
                  })}
                  <td
                    className={`py-1.5 px-1.5 border-x border-slate-200 font-mono text-end ${
                      Math.abs(matrix.recurringNetBalance) < 0.005 ? 'text-slate-400' : 'text-rose-700'
                    }`}
                  >
                    {fmtMoney(matrix.recurringNetBalance)}
                  </td>
                  <td
                    className={`py-1.5 px-1.5 border-x border-slate-200 font-mono text-end ${
                      Math.abs(matrix.exceptionalBalance) < 0.005 ? 'text-slate-400' : 'text-rose-700'
                    }`}
                  >
                    {fmtMoney(matrix.exceptionalBalance)}
                  </td>
                  <td className="py-1.5 px-1.5 border-x border-slate-200 font-mono text-end text-emerald-800">
                    {fmtMoney(matrix.totalPositive)}
                  </td>
                  <td className="py-1.5 px-1.5 border-x border-slate-200 font-mono text-end text-rose-800">
                    {fmtMoney(matrix.totalNegative)}
                  </td>
                  <td
                    className={`py-1.5 px-2 font-mono text-end ${
                      totalsMatch && !matrix.hasNegativeFinal
                        ? 'bg-emerald-700 text-white'
                        : 'bg-rose-700 text-white'
                    }`}
                  >
                    {fmtMoney(matrix.totalFinal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Session Note */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] font-bold text-slate-600 shrink-0">
            {isAr ? 'ملاحظة الجلسة:' : 'Session Note:'}
          </label>
          <input
            type="text"
            value={sessionNote}
            onChange={(e) => {
              setSessionNote(e.target.value);
              setSessionDirty(true);
            }}
            placeholder={isAr ? 'اختياري — سبب التعديل الاستثنائي للشهر' : 'Optional — reason for this month’s exceptional adjustment'}
            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-1 focus:ring-slate-500"
          />
        </div>

        {/* Matrix Validation Banner */}
        {memberIds.length > 0 && !matrix.isValid && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {!matrix.allColumnsBalanced && (
                <div>
                  {isAr
                    ? 'يجب أن يكون مجموع كل عمود (BALANCE) يساوي 0 قبل نسخ كشف البنك.'
                    : 'Every adjustment column (and Exceptional) must have BALANCE = 0 before copying.'}
                </div>
              )}
              {matrix.hasNegativeFinal && (
                <div>
                  {isAr
                    ? 'يوجد موظف صافي تحويله أقل من صفر — عدّل المبالغ أو أضف مبلغاً استثنائياً.'
                    : 'At least one member has a negative final amount — adjust amounts or add an exceptional offset.'}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2: COPYABLE BANK TRANSFER TABLE */}
      <section className="space-y-3 border border-slate-200 rounded-2xl p-4 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-700" />
              <span>{isAr ? '٢. كشف التحويل البنكي الجاهز للنسخ' : '2. Copyable Bank Transfer Table'}</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? `الصفوف: ${bankSheet.rows.length} · الإجمالي: ${fmtMoney(bankSheet.totalAmount)} ج.م — يُنسخ بدون صف العناوين للصق المباشر في الخلية A2.`
                : `${bankSheet.rows.length} rows · Total: ${fmtMoney(bankSheet.totalAmount)} EGP — copies data rows only (no headers) to paste straight into A2.`}
            </p>
          </div>

          <button
            type="button"
            disabled={!canCopy}
            onClick={handleCopyTsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
          >
            {copiedAt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>
              {copiedAt
                ? isAr ? 'تم النسخ!' : 'Copied!'
                : isAr ? 'نسخ صفوف كشف البنك' : 'Copy Rows for Bank Sheet'}
            </span>
          </button>
        </div>

        {/* Copy Blocking Reasons */}
        {!canCopy && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                {!isTemplateValidForToday
                  ? isAr
                    ? `النسخ موقوف: فترة القالب المحدد (${activeTemplate?.startDate || '—'} → ${activeTemplate?.endDate || 'مفتوح'}) لا تشمل تاريخ اليوم (${todayIso}). اختر أو أنشئ قالباً سارياً لتفادي استخدام قالب قديم.`
                    : `Copy blocked: selected template period (${activeTemplate?.startDate || '—'} → ${activeTemplate?.endDate || 'Open'}) does not include today (${todayIso}). Select or update a valid template first.`
                  : bankSheet.rows.length === 0
                  ? isAr ? 'لا توجد صفوف تحويل بنكي بمبلغ أكبر من صفر.' : 'No bank transfer rows with amount > 0.'
                  : !matrix.isValid
                  ? isAr ? 'النسخ موقوف: صحّح توازن مصفوفة إعادة التوزيع أو القيم السالبة أولاً.' : 'Copy blocked: fix reallocation BALANCE ≠ 0 or negative totals first.'
                  : isAr
                  ? `النسخ موقوف: يوجد ${bankSheet.invalidRowCount} صف به بيانات ناقصة أو غير صالحة (رقم الحساب 11/13 رقم، رقم العميل 10 أرقام).`
                  : `Copy blocked: ${bankSheet.invalidRowCount} row(s) have invalid/missing bank fields (Account No. 11/13 digits, Employee ID 10 digits).`}
              </span>
            </div>
            {!isTemplateValidForToday && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTemplatesExpanded(true)}
                  className="underline font-black text-amber-950 cursor-pointer"
                >
                  {isAr ? 'عرض القوالب' : 'Show Templates'}
                </button>
                {activeTemplate && (
                  <button
                    type="button"
                    onClick={() => openEditTemplateModal(activeTemplate)}
                    className="underline font-black text-amber-950 cursor-pointer"
                  >
                    {isAr ? 'تعديل الفترة' : 'Edit Period'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {bankSheet.rows.length === 0 ? (
          <HairlineEmptyState
            isAr={isAr}
            title={isAr ? 'لا توجد تحويلات بنكية لهذا الشهر' : 'No bank transfers for this month'}
            subtitle={
              isAr
                ? 'تأكد من إعداد مسير الرواتب أو إدخال رواتب المجموعة.'
                : 'Make sure a payroll run exists or enter amounts for the configured group.'
            }
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-1.5 px-2.5 text-start">Beneficiary Account No.</th>
                  <th className="py-1.5 px-2.5 text-start">Beneficiary Name</th>
                  <th className="py-1.5 px-2.5 text-center">Currency</th>
                  <th className="py-1.5 px-2.5 text-end">Payment Amount</th>
                  <th className="py-1.5 px-2.5 text-start">Employee ID</th>
                  <th className="py-1.5 px-2.5 text-start">{isAr ? 'ملاحظات / تحقق' : 'Info / Validation'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bankSheet.rows.map((row) => {
                  const isExpanded = expandedGroups.has(row.groupKey);
                  const hasMerged = row.mergedCount > 1;
                  return (
                    <React.Fragment key={row.groupKey}>
                      <tr className={row.validation.isValid ? 'hover:bg-slate-50/70' : 'bg-rose-50/60'}>
                        <td className="py-1.5 px-2.5 font-mono">
                          {row.accountNumber ? (
                            <CopyableCode code={row.accountNumber} />
                          ) : (
                            <span className="text-rose-600 font-bold">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5 font-bold text-slate-900">
                          {row.beneficiaryName || <span className="text-rose-600">—</span>}
                        </td>
                        <td className="py-1.5 px-2.5 text-center font-mono font-bold text-slate-700">
                          {row.currency}
                        </td>
                        <td className="py-1.5 px-2.5 text-end font-mono font-black text-slate-900">
                          {Number(row.amount).toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono">
                          {row.employeeId ? (
                            <CopyableCode code={row.employeeId} />
                          ) : (
                            <span className="text-rose-600 font-bold">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {row.hasReallocated && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                                {isAr ? 'مُعاد توزيعه' : 'Reallocated'}
                              </span>
                            )}
                            {hasMerged && (
                              <button
                                type="button"
                                onClick={() => toggleGroupExpand(row.groupKey)}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-bold cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3 h-3" />
                                ) : (
                                  <ChevronRight className="w-3 h-3" />
                                )}
                                <span>
                                  {isAr ? `دمج +${row.mergedCount - 1}` : `+${row.mergedCount - 1} Merged`}
                                </span>
                              </button>
                            )}
                            {!row.validation.isValidAccountNo && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold">
                                {isAr ? 'حساب ≠ 11/13 رقم' : 'Acct ≠ 11/13 digits'}
                              </span>
                            )}
                            {!row.validation.isValidName && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold">
                                {isAr ? 'الاسم مفقود' : 'Name missing'}
                              </span>
                            )}
                            {!row.validation.isValidEmployeeId && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold">
                                {isAr ? 'رقم العميل ≠ 10 أرقام' : 'ID ≠ 10 digits'}
                              </span>
                            )}
                            {row.validation.isValid && !row.hasReallocated && !hasMerged && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{isAr ? 'جاهز' : 'OK'}</span>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {hasMerged && isExpanded && (
                        <tr className="bg-violet-50/40">
                          <td colSpan={6} className="py-2 px-4">
                            <div className="text-[11px] font-bold text-violet-900 mb-1">
                              {isAr ? 'تفاصيل الدمج لنفس رقم الحساب:' : 'Consolidated contributors sharing this account:'}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {row.mergedMembers.map((m) => (
                                <div
                                  key={m.employeeId}
                                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white border border-violet-200 text-[11px]"
                                >
                                  <span className="font-bold text-slate-800">
                                    {isAr ? m.nameAr : m.nameEn}
                                  </span>
                                  <span className="font-mono text-slate-500">{m.employeeCode}</span>
                                  <span className="font-mono font-black text-violet-800">
                                    {fmtMoney(m.amount)}
                                  </span>
                                  {m.isReallocated && (
                                    <span className="px-1 rounded bg-indigo-50 text-indigo-700 text-[9px] font-bold">
                                      {isAr ? 'مُعاد' : 'Realloc'}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-black">
                <tr>
                  <td colSpan={3} className="py-2.5 px-3 text-slate-700">
                    {isAr ? `الإجمالي (${bankSheet.rows.length} تحويل)` : `Total (${bankSheet.rows.length} transfers)`}
                  </td>
                  <td className="py-2.5 px-3 text-end font-mono text-slate-900">
                    {bankSheet.totalAmount.toFixed(2)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* ADD / RENAME COLUMN MODAL */}
      <ResponsiveModal
        isOpen={Boolean(columnModal)}
        onClose={() => setColumnModal(null)}
        title={
          columnModal?.mode === 'edit'
            ? isAr ? 'تعديل اسم العمود' : 'Rename Column'
            : isAr ? 'إضافة عمود توزيع متكرر' : 'Add Recurring Column'
        }
        maxWidthClass="sm:max-w-md"
        isAr={isAr}
      >
        <form onSubmit={handleSaveColumnModal} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'الاسم بالعربية' : 'Arabic Label'}
            </label>
            <input
              type="text"
              autoFocus
              value={columnModal?.labelAr || ''}
              onChange={(e) => setColumnModal((p) => ({ ...p, labelAr: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'الاسم بالإنجليزية' : 'English Label'}
            </label>
            <input
              type="text"
              value={columnModal?.labelEn || ''}
              onChange={(e) => setColumnModal((p) => ({ ...p, labelEn: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setColumnModal(null)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              {isAr ? 'حفظ' : 'Save'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* ADD / EDIT TEMPLATE PERIOD MODAL */}
      <ResponsiveModal
        isOpen={Boolean(templateModal)}
        onClose={() => setTemplateModal(null)}
        title={
          templateModal?.mode === 'edit'
            ? isAr ? 'تعديل فترة القالب' : 'Edit Template Period'
            : isAr ? 'قالب فترة جديد' : 'New Period Template'
        }
        maxWidthClass="sm:max-w-md"
        isAr={isAr}
      >
        <form onSubmit={handleSaveTemplateModal} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'اسم القالب (اختياري)' : 'Template Name (optional)'}
            </label>
            <input
              type="text"
              autoFocus
              value={templateModal?.name || ''}
              onChange={(e) => setTemplateModal((p) => ({ ...p, name: e.target.value, error: '' }))}
              placeholder={isAr ? 'مثال: النصف الثاني 2026' : 'e.g. 2026 H2'}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ البداية *' : 'Start Date *'}
              </label>
              <input
                type="date"
                required
                value={templateModal?.startDate || ''}
                onChange={(e) =>
                  setTemplateModal((p) => ({ ...p, startDate: e.target.value, error: '' }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ النهاية (اختياري)' : 'End Date (optional)'}
              </label>
              <input
                type="date"
                value={templateModal?.endDate || ''}
                onChange={(e) =>
                  setTemplateModal((p) => ({ ...p, endDate: e.target.value, error: '' }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
          {templateModal?.mode === 'add' && activeTemplate && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={Boolean(templateModal.copyCurrent)}
                onChange={(e) =>
                  setTemplateModal((p) => ({ ...p, copyCurrent: e.target.checked }))
                }
                className="rounded border-slate-300"
              />
              <span>
                {isAr
                  ? 'نسخ الأعضاء والعناوين والمبالغ المتكررة من القالب الحالي'
                  : 'Copy members, headers & figures from current template'}
              </span>
            </label>
          )}
          {templateModal?.error && (
            <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
              {templateModal.error}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTemplateModal(null)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              {isAr ? 'حفظ' : 'Save'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* CHANGE PASSCODE MODAL */}
      <ResponsiveModal
        isOpen={changePinModal}
        onClose={() => setChangePinModal(false)}
        title={isAr ? 'تغيير رمز المرور' : 'Change Passcode'}
        maxWidthClass="sm:max-w-sm"
        isAr={isAr}
      >
        <form onSubmit={handleChangePinSubmit} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'رمز المرور الحالي' : 'Current Passcode'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={changePinForm.currentPin}
              onChange={(e) =>
                setChangePinForm((p) => ({ ...p, currentPin: e.target.value.replace(/\D/g, '') }))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-center tracking-widest text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'رمز المرور الجديد (4–8 أرقام)' : 'New Passcode (4–8 digits)'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={changePinForm.newPin}
              onChange={(e) =>
                setChangePinForm((p) => ({ ...p, newPin: e.target.value.replace(/\D/g, '') }))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-center tracking-widest text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'تأكيد رمز المرور الجديد' : 'Confirm New Passcode'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={changePinForm.confirmPin}
              onChange={(e) =>
                setChangePinForm((p) => ({ ...p, confirmPin: e.target.value.replace(/\D/g, '') }))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-center tracking-widest text-sm"
            />
          </div>
          {changePinError && (
            <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
              {changePinError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setChangePinModal(false)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={changePinBusy}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              {changePinBusy ? (isAr ? 'جارٍ التحديث...' : 'Updating...') : (isAr ? 'تحديث' : 'Update')}
            </button>
          </div>
        </form>
      </ResponsiveModal>
    </div>
  );
}

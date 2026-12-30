import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Percent,
  Settings,
  BarChart3,
  Save,
  Plus,
  Trash2,
  Send,
  Copy,
  Check,
  CheckCircle2,
  Truck,
  MapPin,
  Package,
  CalendarRange,
  Target,
  RotateCcw,
  Layers,
  ChevronDown,
  ChevronUp,
  Printer,
  AlertTriangle,
  Users,
  Boxes,
  ShieldCheck,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { canAccessAction } from '../../config/appArchitecture';
import { useNotification } from '../../context/NotificationContext';
import FolderTabs from '../FolderTabs';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import ResponsiveModal from '../ResponsiveModal';
import HrNumberInput from './HrNumberInput';
import SalesPolicyPrintModal from './SalesPolicyPrintModal';
import CommissionReportPrintModal from './CommissionReportPrintModal';
import { SEGMENT_ICON_MAP } from '../ClientSegmentsMaster';
import { getTodayIsoDate } from '../../utils/hrHelpers';
import {
  RENTAL_DRIVER_ID,
  RENTAL_VEHICLE_ID,
  ISO_DATE_PATTERN,
  DEFAULT_COMMISSIONS_CONFIG,
  normalizeCommissionsConfig,
  subtractOneDayIso,
  upsertDeliveryPeriod,
  deleteDeliveryPeriod,
  upsertSalesPeriod,
  deleteSalesPeriod,
  computeMonthlyCommissions,
} from '../../utils/hrCommissionsHelpers';
import {
  CLIENT_STATUS_MODIFIERS,
  CLIENT_STATUS_MODIFIER_MAP,
  PENALTY_MODES,
  DEFAULT_REP_SCORECARD_CONFIG,
  normalizeRepScorecardConfig,
  harvestClientRegions,
  groupRepRules,
  normScorecardText,
} from '../../utils/hrRepScorecardHelpers';
import {
  DEFAULT_LOADING_COMMISSION_PERIOD,
  upsertLoadingPeriod,
  deleteLoadingPeriod,
  isDedicatedLoadingWorker,
  computeLoadingCommissions,
} from '../../utils/hrLoadingCommissionsHelpers';
import {
  DEFAULT_QUALITY_COMMISSION_PERIOD,
  upsertQualityPeriod,
  deleteQualityPeriod,
  isEmployeeInProductionDepartments,
  computeQualityCommissions,
} from '../../utils/hrQualityCommissionsHelpers';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';

function parseHrCommissionsHash() {
  const sp = getScopedHashParams(['hr_commissions']);
  const st = sp.get('subTab') || sp.get('subtab') || '';
  const v = sp.get('view') || '';
  const month = sp.get('month') || '';
  return {
    subTab:
      st === 'sales'
        ? 'sales'
        : st === 'loading'
        ? 'loading'
        : st === 'quality'
        ? 'quality'
        : 'delivery',
    view: v === 'settings' ? 'settings' : 'overview',
    month: /^\d{4}-\d{2}$/.test(month) ? month : '',
  };
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function PolicyPeriodsBar({
  isAr,
  title,
  addLabel,
  periods = [],
  selectedPeriod,
  onSelectPeriod,
  onAddPeriod,
  onDeletePeriod,
  canConfigure,
}) {
  return (
    <div className="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-slate-700 me-1">
            <CalendarRange className="w-3.5 h-3.5 text-teal-700" />
            <span>{title}</span>
          </span>
          {periods.map((p) => {
            const isSelected = p.id === selectedPeriod?.id;
            const isOpenEnded = !p.effectiveTo;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPeriod(p.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900'
                    : isOpenEnded
                    ? 'bg-white text-slate-800 border-emerald-300 hover:border-emerald-500'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                }`}
                title={p.note || ''}
              >
                {isOpenEnded && <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />}
                <span className="font-mono text-[10px]">
                  {p.effectiveFrom} → {p.effectiveTo || (isAr ? 'حتى إشعار آخر' : 'Open')}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canConfigure && periods.length > 1 && (
            <button
              type="button"
              onClick={onDeletePeriod}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>{isAr ? 'حذف الفترة' : 'Delete Period'}</span>
            </button>
          )}
          {canConfigure && (
            <button
              type="button"
              onClick={onAddPeriod}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{addLabel}</span>
            </button>
          )}
        </div>
      </div>
      {selectedPeriod?.note && (
        <div className="text-[11px] text-slate-600">
          <span className="font-bold">{isAr ? 'ملاحظة:' : 'Note:'}</span> {selectedPeriod.note}
        </div>
      )}
    </div>
  );
}

function ZonesEditor({
  isAr,
  zones,
  clients,
  canConfigure,
  onToggleZone,
  onAddZone,
  onRemoveCustomZone,
}) {
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneClass, setNewZoneClass] = useState('A');

  const harvestedZones = useMemo(
    () => harvestClientRegions(clients, zones || []),
    [clients, zones]
  );

  const handleAdd = () => {
    const clean = newZoneName.trim();
    if (!clean) return;
    onAddZone(clean, newZoneClass);
    setNewZoneName('');
  };

  return (
    <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
          <MapPin className="w-4 h-4 text-emerald-700" />
          <span>{isAr ? `تصنيف المناطق (${harvestedZones.length})` : `Zones Classification (${harvestedZones.length})`}</span>
        </h4>
        <span className="text-[11px] text-slate-500">
          {isAr
            ? 'مأخوذة تلقائياً من مناطق العملاء وفروعهم (الافتراضي: A)'
            : 'Harvested from client & branch regions (default: A)'}
        </span>
      </div>
      {canConfigure && (
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newZoneName}
            onChange={(e) => setNewZoneName(e.target.value)}
            placeholder={isAr ? 'إضافة منطقة مخصصة...' : 'Add custom region...'}
            className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
          />
          <select
            value={newZoneClass}
            onChange={(e) => setNewZoneClass(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold"
          >
            <option value="A">Zone A</option>
            <option value="B">Zone B</option>
          </select>
          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isAr ? 'إضافة' : 'Add'}</span>
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {harvestedZones.map((z) => (
          <div
            key={z.name}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
              z.zoneClass === 'B'
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
          >
            <span>{z.name}</span>
            {z.clientCount > 0 && (
              <span className="font-mono text-[10px] text-slate-500">({z.clientCount})</span>
            )}
            <button
              type="button"
              disabled={!canConfigure}
              onClick={() => onToggleZone(z.name, z.zoneClass)}
              className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[10px] cursor-pointer disabled:opacity-45"
              title={isAr ? 'تبديل A / B' : 'Toggle A / B'}
            >
              {z.zoneClass}
            </button>
            {canConfigure && z.isCustom && (
              <button
                type="button"
                onClick={() => onRemoveCustomZone(z.name)}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                title={isAr ? 'حذف المنطقة المخصصة' : 'Remove custom region'}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HrCommissionsMaster({ currentUser = null, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );
  const canManageCommissions =
    isGeneralAdmin ||
    canAccessAction(permissions, 'hr_commissions', 'canManageCommissions', currentUser) ||
    canAccessAction(permissions, 'hr_payroll', 'canRunPayroll', currentUser) ||
    canAccessAction(permissions, 'hr_attendance', 'canManageAdjustments', currentUser);
  const canConfigureCommissions =
    isGeneralAdmin ||
    canAccessAction(permissions, 'hr_commissions', 'canConfigureCommissions', currentUser) ||
    canAccessAction(permissions, 'hr_config', 'canConfigureHr', currentUser);

  const [subTab, setSubTab] = useState(() => parseHrCommissionsHash().subTab); // 'delivery' | 'sales'
  const [view, setView] = useState(() => parseHrCommissionsHash().view); // 'overview' | 'settings'
  const [monthKey, setMonthKey] = useState(
    () => parseHrCommissionsHash().month || getTodayIsoDate().slice(0, 7)
  );

  // Sync URL <-> state bidirectionally
  useEffect(() => {
    const onHash = () => {
      const parsed = parseHrCommissionsHash();
      setSubTab(parsed.subTab);
      setView(parsed.view);
      if (parsed.month) setMonthKey(parsed.month);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    syncTabHashParams(['hr_commissions'], 'hr', (params) => {
      params.set('subTab', subTab);
      params.set('view', view);
      if (view === 'overview') {
        params.set('month', monthKey);
      } else {
        params.delete('month');
      }
    });
  }, [subTab, view, monthKey]);

  const [config, setConfig] = useState(() => normalizeCommissionsConfig(DEFAULT_COMMISSIONS_CONFIG));
  const [configDraft, setConfigDraft] = useState(() =>
    normalizeCommissionsConfig(DEFAULT_COMMISSIONS_CONFIG)
  );
  const [selectedDeliveryPeriodId, setSelectedDeliveryPeriodId] = useState('');
  const [selectedSalesPeriodId, setSelectedSalesPeriodId] = useState('');
  const [selectedLoadingPeriodId, setSelectedLoadingPeriodId] = useState('');
  const [selectedQualityPeriodId, setSelectedQualityPeriodId] = useState('');
  const [periodModal, setPeriodModal] = useState(null); // { scope: 'delivery'|'sales'|'loading'|'quality', effectiveFrom, note, error }
  const [savingConfig, setSavingConfig] = useState(false);
  const [policyPrintOpen, setPolicyPrintOpen] = useState(false);
  const [reportPrintState, setReportPrintState] = useState(null); // { mode, employeeRow?, scorecard? }

  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [truckDispatches, setTruckDispatches] = useState([]);
  const [stagedPallets, setStagedPallets] = useState([]);
  const [workOrders, setWorkOrders] = useState([]);
  const [productionProcesses, setProductionProcesses] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [qualityDailyLogsDoc, setQualityDailyLogsDoc] = useState({});
  const [salaryAdjustments, setSalaryAdjustments] = useState([]);
  const [orders, setOrders] = useState([]);
  const [clients, setClients] = useState([]);
  const [segments, setSegments] = useState([]);
  const [finishedProducts, setFinishedProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [vehicles, setVehicles] = useState([]);

  const [empFilter, setEmpFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [loadingRoleFilter, setLoadingRoleFilter] = useState('all'); // 'all' | 'dedicated' | 'helper'
  const [expandedLoadingWorkerKey, setExpandedLoadingWorkerKey] = useState('');
  const [showDedicatedPreview, setShowDedicatedPreview] = useState(false);
  const [expandedQualityWorkerKey, setExpandedQualityWorkerKey] = useState('');
  const [showQualityProdPreview, setShowQualityProdPreview] = useState(false);
  const [qualityLogDate, setQualityLogDate] = useState(() => getTodayIsoDate());
  const [qualityLogCount, setQualityLogCount] = useState('');
  const [qualityLogNotes, setQualityLogNotes] = useState('');
  const [savingQualityLog, setSavingQualityLog] = useState(false);
  const [workingDaysOverrides, setWorkingDaysOverrides] = useState({});
  const [scorecardGroupBy, setScorecardGroupBy] = useState('zone');
  const [settingsGroupBy, setSettingsGroupBy] = useState('zone');
  const [expandedPenaltyRuleIds, setExpandedPenaltyRuleIds] = useState(() => new Set());
  const [pushingKey, setPushingKey] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const [newSpName, setNewSpName] = useState('');
  const [newSpRatePct, setNewSpRatePct] = useState('2.5');

  useEffect(() => {
    const uCfg = onSnapshot(
      doc(db, 'system_config', 'hr_commissions_config'),
      (snap) => {
        const next = normalizeCommissionsConfig(snap.exists() ? snap.data() || {} : {});
        setConfig(next);
        setConfigDraft(next);
        setSelectedDeliveryPeriodId((prev) =>
          prev && next.deliveryPeriods.some((p) => p.id === prev)
            ? prev
            : next.deliveryPeriods[next.deliveryPeriods.length - 1]?.id || ''
        );
        setSelectedSalesPeriodId((prev) =>
          prev && next.salesPeriods.some((p) => p.id === prev)
            ? prev
            : next.salesPeriods[next.salesPeriods.length - 1]?.id || ''
        );
        setSelectedLoadingPeriodId((prev) =>
          prev && next.loadingPeriods.some((p) => p.id === prev)
            ? prev
            : next.loadingPeriods[next.loadingPeriods.length - 1]?.id || ''
        );
        setSelectedQualityPeriodId((prev) =>
          prev && next.qualityPeriods.some((p) => p.id === prev)
            ? prev
            : next.qualityPeriods[next.qualityPeriods.length - 1]?.id || ''
        );
      },
      () => {}
    );
    const uEmp = onSnapshot(
      collection(db, 'employees'),
      (snap) => setEmployees(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setEmployees([])
    );
    const uDept = onSnapshot(
      collection(db, 'departments'),
      (snap) => setDepartments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setDepartments([])
    );
    const uDisp = onSnapshot(
      collection(db, 'truck_dispatches'),
      (snap) => setTruckDispatches(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setTruckDispatches([])
    );
    const uPal = onSnapshot(
      collection(db, 'staged_floor_pallets'),
      (snap) => setStagedPallets(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setStagedPallets([])
    );
    const uWo = onSnapshot(
      collection(db, 'work_orders'),
      (snap) => setWorkOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setWorkOrders([])
    );
    const uProc = onSnapshot(
      collection(db, 'production_processes'),
      (snap) => setProductionProcesses(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setProductionProcesses([])
    );
    const uAtt = onSnapshot(
      collection(db, 'hr_attendance_logs'),
      (snap) => setAttendanceLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setAttendanceLogs([])
    );
    const uLeave = onSnapshot(
      collection(db, 'hr_leave_requests'),
      (snap) => setLeaveRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setLeaveRequests([])
    );
    const uAdj = onSnapshot(
      collection(db, 'hr_salary_adjustments'),
      (snap) => setSalaryAdjustments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setSalaryAdjustments([])
    );
    const uOrd = onSnapshot(
      collection(db, 'sales_orders'),
      (snap) => setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setOrders([])
    );
    const uCli = onSnapshot(
      collection(db, 'clients'),
      (snap) => setClients(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setClients([])
    );
    const uSeg = onSnapshot(
      collection(db, 'client_segments'),
      (snap) => setSegments(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setSegments([])
    );
    const uProd = onSnapshot(
      collection(db, 'finished_products'),
      (snap) => setFinishedProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setFinishedProducts([])
    );
    const uCat = onSnapshot(
      collection(db, 'finished_product_categories'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        list.sort((a, b) => (Number(a.sortOrder) || 99) - (Number(b.sortOrder) || 99));
        setCategories(list);
      },
      () => setCategories([])
    );
    const uVeh = onSnapshot(
      collection(db, 'vehicles'),
      (snap) => setVehicles(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setVehicles([])
    );
    return () => {
      uCfg();
      uEmp();
      uDept();
      uDisp();
      uPal();
      uWo();
      uProc();
      uAtt();
      uLeave();
      uAdj();
      uOrd();
      uCli();
      uSeg();
      uProd();
      uCat();
      uVeh();
    };
  }, []);

  const qualityYear = /^\d{4}/.test(monthKey) ? monthKey.slice(0, 4) : String(new Date().getFullYear());
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'system_config', `hr_commissions_quality_logs_${qualityYear}`),
      (snap) => setQualityDailyLogsDoc(snap.exists() ? snap.data() || {} : {}),
      () => setQualityDailyLogsDoc({})
    );
    return () => unsub();
  }, [qualityYear]);

  const deliveryPeriods = configDraft.deliveryPeriods || [];
  const salesPeriods = configDraft.salesPeriods || [];
  const loadingPeriods = configDraft.loadingPeriods || [];
  const qualityPeriods = configDraft.qualityPeriods || [];
  const selectedDeliveryPeriod =
    deliveryPeriods.find((p) => p.id === selectedDeliveryPeriodId) ||
    deliveryPeriods[deliveryPeriods.length - 1] ||
    null;
  const selectedSalesPeriod =
    salesPeriods.find((p) => p.id === selectedSalesPeriodId) ||
    salesPeriods[salesPeriods.length - 1] ||
    null;
  const selectedLoadingPeriod =
    loadingPeriods.find((p) => p.id === selectedLoadingPeriodId) ||
    loadingPeriods[loadingPeriods.length - 1] ||
    null;
  const selectedQualityPeriod =
    qualityPeriods.find((p) => p.id === selectedQualityPeriodId) ||
    qualityPeriods[qualityPeriods.length - 1] ||
    null;

  const patchDeliveryPeriod = (updater) => {
    if (!selectedDeliveryPeriod?.id) return;
    setConfigDraft((prev) => ({
      ...prev,
      deliveryPeriods: (prev.deliveryPeriods || []).map((p) =>
        p.id === selectedDeliveryPeriod.id
          ? (typeof updater === 'function' ? updater(p) : { ...p, ...updater })
          : p
      ),
    }));
  };

  const patchSalesPeriod = (updater) => {
    if (!selectedSalesPeriod?.id) return;
    setConfigDraft((prev) => ({
      ...prev,
      salesPeriods: (prev.salesPeriods || []).map((p) =>
        p.id === selectedSalesPeriod.id
          ? (typeof updater === 'function' ? updater(p) : { ...p, ...updater })
          : p
      ),
    }));
  };

  const patchLoadingPeriod = (updater) => {
    if (!selectedLoadingPeriod?.id) return;
    setConfigDraft((prev) => ({
      ...prev,
      loadingPeriods: (prev.loadingPeriods || []).map((p) =>
        p.id === selectedLoadingPeriod.id
          ? (typeof updater === 'function' ? updater(p) : { ...p, ...updater })
          : p
      ),
    }));
  };

  const patchQualityPeriod = (updater) => {
    if (!selectedQualityPeriod?.id) return;
    setConfigDraft((prev) => ({
      ...prev,
      qualityPeriods: (prev.qualityPeriods || []).map((p) =>
        p.id === selectedQualityPeriod.id
          ? (typeof updater === 'function' ? updater(p) : { ...p, ...updater })
          : p
      ),
    }));
  };

  const toggleZoneInPeriod = (patchFn, zoneName, currentClass) => {
    const nextClass = currentClass === 'B' ? 'A' : 'B';
    const normKey = normScorecardText(zoneName);
    patchFn((p) => {
      const existing = Array.isArray(p.zones) ? [...p.zones] : [];
      const idx = existing.findIndex((z) => normScorecardText(z?.name || '') === normKey);
      if (idx >= 0) {
        existing[idx] = { ...existing[idx], name: existing[idx].name || zoneName, zoneClass: nextClass };
      } else {
        existing.push({ name: zoneName, zoneClass: nextClass });
      }
      return { ...p, zones: existing };
    });
  };

  const segmentById = useMemo(() => {
    const m = new Map();
    segments.forEach((s) => {
      if (s?.id) m.set(String(s.id), s);
    });
    return m;
  }, [segments]);

  const categoryById = useMemo(() => {
    const m = new Map();
    categories.forEach((c) => {
      if (c?.id) m.set(String(c.id), c);
    });
    return m;
  }, [categories]);

  const hasRentalDriver = useMemo(
    () => employees.some((e) => e.id === RENTAL_DRIVER_ID || e.isRentalPlaceholder),
    [employees]
  );
  const hasRentalVehicle = useMemo(
    () => vehicles.some((v) => v.id === RENTAL_VEHICLE_ID || v.isRentalPlaceholder),
    [vehicles]
  );

  const report = useMemo(
    () =>
      computeMonthlyCommissions({
        monthKey,
        orders,
        clients,
        segments,
        finishedProducts,
        categories,
        employees,
        vehicles,
        config,
        workingDaysOverrides,
      }),
    [monthKey, orders, clients, segments, finishedProducts, categories, employees, vehicles, config, workingDaysOverrides]
  );

  const loadingReport = useMemo(
    () =>
      computeLoadingCommissions({
        monthKey,
        truckDispatches,
        finishedProducts,
        employees,
        departments,
        config,
      }),
    [monthKey, truckDispatches, finishedProducts, employees, departments, config]
  );

  const filteredLoadingWorkers = useMemo(() => {
    return loadingReport.workerRows.filter((r) => {
      if (loadingRoleFilter === 'dedicated') return r.isDedicated;
      if (loadingRoleFilter === 'helper') return !r.isDedicated;
      return true;
    });
  }, [loadingReport.workerRows, loadingRoleFilter]);

  const matchedDedicatedEmployees = useMemo(() => {
    if (!selectedLoadingPeriod) return [];
    return (Array.isArray(employees) ? employees : [])
      .filter(
        (e) =>
          e &&
          !e.isRentalPlaceholder &&
          !e.excludeFromPayroll &&
          e.status !== 'inactive' &&
          e.isActive !== false &&
          isDedicatedLoadingWorker(e, selectedLoadingPeriod, departments)
      )
      .sort((a, b) => String(a.nameAr || a.nameEn || '').localeCompare(String(b.nameAr || b.nameEn || ''), 'ar'));
  }, [employees, departments, selectedLoadingPeriod]);

  const qualityReport = useMemo(
    () =>
      computeQualityCommissions({
        monthKey,
        dailyLogs: qualityDailyLogsDoc,
        stagedPallets,
        workOrders,
        productionProcesses,
        employees,
        departments,
        attendanceLogs,
        leaveRequests,
        config,
      }),
    [
      monthKey,
      qualityDailyLogsDoc,
      stagedPallets,
      workOrders,
      productionProcesses,
      employees,
      departments,
      attendanceLogs,
      leaveRequests,
      config,
    ]
  );

  const matchedQualityProdEmployees = useMemo(() => {
    if (!selectedQualityPeriod) return [];
    return (Array.isArray(employees) ? employees : [])
      .filter(
        (e) =>
          e &&
          !e.isRentalPlaceholder &&
          !e.excludeFromPayroll &&
          e.status !== 'inactive' &&
          e.isActive !== false &&
          isEmployeeInProductionDepartments(e, selectedQualityPeriod, departments)
      )
      .sort((a, b) => String(a.nameAr || a.nameEn || '').localeCompare(String(b.nameAr || b.nameEn || ''), 'ar'));
  }, [employees, departments, selectedQualityPeriod]);

  const pushedMaps = useMemo(() => {
    const compact = String(monthKey || '').replace('-', '');
    const delivery = new Map();
    const sales = new Map();
    const loading = new Map();
    const quality = new Map();
    (Array.isArray(salaryAdjustments) ? salaryAdjustments : []).forEach((adj) => {
      if (adj?.monthKey !== monthKey) return;
      const id = String(adj?.id || '');
      if (adj?.sourceType === 'hr_commissions_delivery' || id.startsWith(`ADJ-COMM-DEL-${compact}-`)) {
        delivery.set(String(adj.employeeId), adj);
      } else if (adj?.sourceType === 'hr_commissions_sales' || id.startsWith(`ADJ-COMM-SLS-${compact}-`)) {
        sales.set(String(adj.employeeId), adj);
      } else if (adj?.sourceType === 'hr_commissions_loading' || id.startsWith(`ADJ-COMM-LDG-${compact}-`)) {
        loading.set(String(adj.employeeId), adj);
      } else if (adj?.sourceType === 'hr_commissions_quality' || id.startsWith(`ADJ-COMM-QLT-${compact}-`)) {
        quality.set(String(adj.employeeId), adj);
      }
    });
    return { delivery, sales, loading, quality };
  }, [salaryAdjustments, monthKey]);

  const filteredOrders = useMemo(() => {
    return report.orderLines.filter((line) => {
      if (channelFilter !== 'all' && line.channel !== channelFilter) return false;
      if (empFilter !== 'all') {
        const matchDriver =
          !line.isRentalDriver &&
          (line.driverId === empFilter || `name:${line.driverName}` === empFilter);
        const matchRep =
          !line.isRetailRoute &&
          (line.repId === empFilter || `name:${line.repName}` === empFilter);
        if (!matchDriver && !matchRep) return false;
      }
      return true;
    });
  }, [report.orderLines, channelFilter, empFilter]);

  const toggleRulePenalties = (ruleId) => {
    setExpandedPenaltyRuleIds((prev) => {
      const next = new Set(prev);
      if (next.has(ruleId)) next.delete(ruleId);
      else next.add(ruleId);
      return next;
    });
  };

  const setRepWorkingDays = (repKey, patch) => {
    setWorkingDaysOverrides((prev) => ({
      ...prev,
      [repKey]: { ...(prev[repKey] || {}), ...patch },
    }));
  };

  const resetRepWorkingDays = (repKey) => {
    setWorkingDaysOverrides((prev) => {
      const next = { ...prev };
      delete next[repKey];
      return next;
    });
  };

  const handleSeedRental = async () => {
    setSeeding(true);
    try {
      const fn = httpsCallable(functions, 'hrSeedRentalPlaceholderAssets');
      await fn({ currentUser });
      toast.success(
        isAr
          ? 'تم تجهيز سائق الإيجار وسيارة الإيجار بنجاح.'
          : 'Rental Driver & Rental Vehicle placeholders seeded.'
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر تجهيز العناصر.' : 'Failed to seed placeholders.'));
    } finally {
      setSeeding(false);
    }
  };

  const handlePushEntries = async (rowsToPush, scope, keyLabel) => {
    const valid = rowsToPush.filter((r) => r.isLinkedEmployee && r.employeeId && r.totalCommission > 0);
    if (valid.length === 0) {
      toast.info(
        isAr
          ? 'لا توجد عمولات لموظفين مرتبطين بالنظام للترحيل.'
          : 'No eligible linked-employee commissions to push.'
      );
      return;
    }

    const scopeLabel =
      scope === 'delivery'
        ? isAr ? 'عمولات التوصيل' : 'Delivery Commissions'
        : scope === 'sales'
        ? isAr ? 'عمولات المبيعات' : 'Sales Commissions'
        : scope === 'quality'
        ? isAr ? 'عمولات جودة الإنتاج' : 'Quality Commissions'
        : isAr ? 'عمولات التحميل والتعتيق' : 'Loading Commissions';

    const ok = await showConfirm({
      variant: 'primary',
      title: isAr ? `ترحيل ${scopeLabel} للرواتب` : `Push ${scopeLabel} to Payroll`,
      message: isAr
        ? `سيتم ترحيل ${valid.length} سجل كمكافأة مستقلة في مسير رواتب شهر ${monthKey}.`
        : `Push ${valid.length} ${scopeLabel.toLowerCase()} award(s) to ${monthKey} HR Payroll?`,
      confirmText: isAr ? 'ترحيل' : 'Push',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!ok) return;

    setPushingKey(keyLabel);
    try {
      const fn = httpsCallable(functions, 'hrPushCommissionsToPayroll');
      const res = await fn({
        monthKey,
        scope,
        entries: valid.map((r) => ({
          employeeId: r.employeeId,
          amount: r.totalCommission,
          description: r.description,
        })),
        currentUser,
      });
      toast.success(
        isAr
          ? `تم ترحيل ${res?.data?.count || valid.length} مكافأة إلى الرواتب.`
          : `Pushed ${res?.data?.count || valid.length} award(s) to payroll.`
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل ترحيل العمولات.' : 'Failed to push commissions.'));
    } finally {
      setPushingKey('');
    }
  };

  const handleCopyVoucherMemo = async (row) => {
    const memo = `${row.description} — ${row.nameAr} | ${fmtMoney(row.totalCommission)} EGP | GL: 3020102`;
    try {
      await navigator.clipboard.writeText(memo);
      setCopiedKey(row.key);
      toast.success(isAr ? 'تم نسخ بيان الصرف (3020102).' : 'Copied voucher memo (GL 3020102).');
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      toast.error(isAr ? 'تعذر النسخ.' : 'Copy failed.');
    }
  };

  const handleSaveSettings = async (scopeLabelAr, scopeLabelEn) => {
    setSavingConfig(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveCommissionConfig');
      const payload = {
        deliveryPeriods: configDraft.deliveryPeriods,
        salesPeriods: configDraft.salesPeriods,
        loadingPeriods: configDraft.loadingPeriods,
        qualityPeriods: configDraft.qualityPeriods,
        rentalDriverIds: configDraft.rentalDriverIds,
        rentalDriverNames: configDraft.rentalDriverNames,
        rentalVehicleIds: configDraft.rentalVehicleIds,
      };
      await fn({ config: payload, currentUser });
      toast.success(
        isAr
          ? `تم حفظ فترات وإعدادات ${scopeLabelAr}.`
          : `${scopeLabelEn} policy periods saved.`
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ الإعدادات.' : 'Failed to save settings.'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveQualityDailyLog = async (e, overridePayload = null) => {
    if (e?.preventDefault) e.preventDefault();
    const targetDate = overridePayload?.date || qualityLogDate;
    const isDelete = Boolean(overridePayload?.delete);
    const parsedCount = isDelete ? 0 : Number(overridePayload?.count ?? qualityLogCount);
    if (!ISO_DATE_PATTERN.test(String(targetDate || ''))) {
      toast.error(isAr ? 'يرجى تحديد تاريخ صحيح.' : 'Please enter a valid date.');
      return;
    }
    if (!isDelete && (!Number.isFinite(parsedCount) || parsedCount < 0)) {
      toast.error(isAr ? 'يرجى إدخال عدد صحيح غير سالب.' : 'Please enter a valid non-negative count.');
      return;
    }

    setSavingQualityLog(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveQualityDailyLog');
      await fn({
        date: targetDate,
        count: parsedCount,
        notes: isDelete ? '' : String(overridePayload?.notes ?? qualityLogNotes ?? '').trim(),
        delete: isDelete,
        currentUser,
      });
      if (!overridePayload) {
        setQualityLogCount('');
        setQualityLogNotes('');
      }
      toast.success(
        isDelete
          ? isAr ? `تم حذف سجل يوم ${targetDate}.` : `Cleared quality log for ${targetDate}.`
          : isAr ? `تم حفظ عدد الجودة ليوم ${targetDate}.` : `Saved quality count for ${targetDate}.`
      );
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ السجل اليومي.' : 'Failed to save daily log.'));
    } finally {
      setSavingQualityLog(false);
    }
  };

  const handleCreatePeriod = (e) => {
    e.preventDefault();
    if (!periodModal) return;
    const effFrom = String(periodModal.effectiveFrom || '').trim();
    if (!ISO_DATE_PATTERN.test(effFrom)) {
      setPeriodModal((p) => ({
        ...p,
        error: isAr ? 'يرجى تحديد تاريخ سريان صحيح.' : 'Please enter a valid effective start date.',
      }));
      return;
    }

    if (periodModal.scope === 'delivery') {
      const base = selectedDeliveryPeriod || deliveryPeriods[deliveryPeriods.length - 1];
      const newId = `dp_${effFrom.replace(/-/g, '')}`;
      const nextPeriods = upsertDeliveryPeriod(deliveryPeriods, {
        id: newId,
        effectiveFrom: effFrom,
        note: String(periodModal.note || '').trim(),
        wholesaleRate: base?.wholesaleRate ?? DEFAULT_COMMISSIONS_CONFIG.wholesaleRate,
        retailZoneARatePerQty: base?.retailZoneARatePerQty ?? DEFAULT_COMMISSIONS_CONFIG.retailZoneARatePerQty,
        retailZoneBRatePerQty: base?.retailZoneBRatePerQty ?? DEFAULT_COMMISSIONS_CONFIG.retailZoneBRatePerQty,
        specialProducts: (base?.specialProducts || DEFAULT_COMMISSIONS_CONFIG.specialProducts).map((s) => ({ ...s })),
        zones: (base?.zones || DEFAULT_COMMISSIONS_CONFIG.zones).map((z) => ({ ...z })),
      });
      setConfigDraft((prev) => ({ ...prev, deliveryPeriods: nextPeriods }));
      setSelectedDeliveryPeriodId(newId);
    } else if (periodModal.scope === 'loading') {
      const base = selectedLoadingPeriod || loadingPeriods[loadingPeriods.length - 1];
      const newId = `lp_${effFrom.replace(/-/g, '')}`;
      const nextPeriods = upsertLoadingPeriod(loadingPeriods, {
        id: newId,
        effectiveFrom: effFrom,
        note: String(periodModal.note || '').trim(),
        loadingRatePerKg: base?.loadingRatePerKg ?? DEFAULT_LOADING_COMMISSION_PERIOD.loadingRatePerKg,
        offloadingRatePerKg: base?.offloadingRatePerKg ?? DEFAULT_LOADING_COMMISSION_PERIOD.offloadingRatePerKg,
        nonCoreMultiplier: base?.nonCoreMultiplier ?? DEFAULT_LOADING_COMMISSION_PERIOD.nonCoreMultiplier,
        dedicatedDepartmentIds: [...(base?.dedicatedDepartmentIds || DEFAULT_LOADING_COMMISSION_PERIOD.dedicatedDepartmentIds)],
        dedicatedCategory: base?.dedicatedCategory || DEFAULT_LOADING_COMMISSION_PERIOD.dedicatedCategory,
        roundingMode: base?.roundingMode || DEFAULT_LOADING_COMMISSION_PERIOD.roundingMode,
      });
      setConfigDraft((prev) => ({ ...prev, loadingPeriods: nextPeriods }));
      setSelectedLoadingPeriodId(newId);
    } else if (periodModal.scope === 'quality') {
      const base = selectedQualityPeriod || qualityPeriods[qualityPeriods.length - 1];
      const newId = `qp_${effFrom.replace(/-/g, '')}`;
      const nextPeriods = upsertQualityPeriod(qualityPeriods, {
        id: newId,
        effectiveFrom: effFrom,
        note: String(periodModal.note || '').trim(),
        ratePerUnit: base?.ratePerUnit ?? DEFAULT_QUALITY_COMMISSION_PERIOD.ratePerUnit,
        qcPoolPct: base?.qcPoolPct ?? DEFAULT_QUALITY_COMMISSION_PERIOD.qcPoolPct,
        productionPoolPct: base?.productionPoolPct ?? DEFAULT_QUALITY_COMMISSION_PERIOD.productionPoolPct,
        productionDepartmentIds: [...(base?.productionDepartmentIds || DEFAULT_QUALITY_COMMISSION_PERIOD.productionDepartmentIds)],
        roundingMode: base?.roundingMode || DEFAULT_QUALITY_COMMISSION_PERIOD.roundingMode,
      });
      setConfigDraft((prev) => ({ ...prev, qualityPeriods: nextPeriods }));
      setSelectedQualityPeriodId(newId);
    } else {
      const base = selectedSalesPeriod || salesPeriods[salesPeriods.length - 1];
      const newId = `sp_${effFrom.replace(/-/g, '')}`;
      const nextPeriods = upsertSalesPeriod(salesPeriods, {
        id: newId,
        effectiveFrom: effFrom,
        note: String(periodModal.note || '').trim(),
        zones: (base?.zones || DEFAULT_COMMISSIONS_CONFIG.zones).map((z) => ({ ...z })),
        repScorecard: normalizeRepScorecardConfig(base?.repScorecard || DEFAULT_REP_SCORECARD_CONFIG),
      });
      setConfigDraft((prev) => ({ ...prev, salesPeriods: nextPeriods }));
      setSelectedSalesPeriodId(newId);
    }

    setPeriodModal(null);
    toast.info(
      isAr
        ? `تم إنشاء فترة تبدأ ${effFrom} — عدّل القيم ثم اضغط "حفظ الإعدادات".`
        : `Created period effective ${effFrom} — edit values then click Save Settings.`
    );
  };

  const handleDeletePeriod = async (scope) => {
    const list =
      scope === 'delivery'
        ? deliveryPeriods
        : scope === 'loading'
        ? loadingPeriods
        : scope === 'quality'
        ? qualityPeriods
        : salesPeriods;
    const selected =
      scope === 'delivery'
        ? selectedDeliveryPeriod
        : scope === 'loading'
        ? selectedLoadingPeriod
        : scope === 'quality'
        ? selectedQualityPeriod
        : selectedSalesPeriod;
    if (!selected || list.length <= 1) return;

    const ok = await showConfirm({
      variant: 'danger',
      title: isAr ? 'حذف فترة الإعدادات' : 'Delete Policy Period',
      message: isAr
        ? `سيتم حذف الفترة التي تبدأ ${selected.effectiveFrom} وتعديل نهاية الفترة السابقة تلقائياً.`
        : `Delete period starting ${selected.effectiveFrom}? Adjacent period end date will re-stitch automatically.`,
      confirmText: isAr ? 'حذف' : 'Delete',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!ok) return;

    if (scope === 'delivery') {
      const next = deleteDeliveryPeriod(deliveryPeriods, selected.id);
      setConfigDraft((prev) => ({ ...prev, deliveryPeriods: next }));
      setSelectedDeliveryPeriodId(next[next.length - 1]?.id || '');
    } else if (scope === 'loading') {
      const next = deleteLoadingPeriod(loadingPeriods, selected.id);
      setConfigDraft((prev) => ({ ...prev, loadingPeriods: next }));
      setSelectedLoadingPeriodId(next[next.length - 1]?.id || '');
    } else if (scope === 'quality') {
      const next = deleteQualityPeriod(qualityPeriods, selected.id);
      setConfigDraft((prev) => ({ ...prev, qualityPeriods: next }));
      setSelectedQualityPeriodId(next[next.length - 1]?.id || '');
    } else {
      const next = deleteSalesPeriod(salesPeriods, selected.id);
      setConfigDraft((prev) => ({ ...prev, salesPeriods: next }));
      setSelectedSalesPeriodId(next[next.length - 1]?.id || '');
    }
  };

  const handleAddSpecialProduct = () => {
    const nameMatch = newSpName.trim();
    const ratePct = Number(newSpRatePct);
    if (!nameMatch || !Number.isFinite(ratePct) || ratePct < 0) return;
    patchDeliveryPeriod((p) => ({
      ...p,
      specialProducts: [
        ...(p.specialProducts || []),
        { id: `sp_${Date.now().toString(36)}`, nameMatch, rate: ratePct / 100 },
      ],
    }));
    setNewSpName('');
  };

  const salesGrossAll = useMemo(
    () => report.repScorecards.reduce((a, b) => a + b.grossTotal, 0),
    [report.repScorecards]
  );
  const salesPenaltyAll = useMemo(
    () => report.repScorecards.reduce((a, b) => a + b.penaltyTotal, 0),
    [report.repScorecards]
  );

  return (
    <div className="p-4 sm:p-6 space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
            <Percent className="w-5 h-5 text-teal-700" />
          </div>
          <div>
            <h1 className="text-lg font-black text-slate-900">
              {isAr ? 'العمولات والحوافز' : 'Commissions'}
            </h1>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'عمولات التوصيل والسائقين، عمولات وتارجت المبيعات، وعمولات عمال التحميل والتعتيق بفترات سياسة مستقلة.'
                : 'Independent policies for Delivery & Driver, Sales Rep, and Loading Workers commissions.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view === 'overview' && (
            <>
              <input
                type="month"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono font-bold bg-white text-slate-800"
              />
              <button
                type="button"
                onClick={() => setReportPrintState({ mode: 'combined_summary' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                title={isAr ? 'طباعة الملخص الشهري المجمع (توصيل + مبيعات + تحميل + جودة)' : 'Print combined monthly summary (Delivery + Sales + Loading + Quality)'}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isAr ? 'طباعة الملخص المجمع' : 'Print Summary'}</span>
              </button>
            </>
          )}
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setView('overview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
                view === 'overview' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{isAr ? 'نظرة عامة' : 'Overview'}</span>
            </button>
            <button
              type="button"
              onClick={() => setView('settings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
                view === 'settings' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{isAr ? 'الإعدادات' : 'Settings'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Scope FolderTabs: Delivery vs Sales */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام العمولات' : 'Commission scopes'}
          activeId={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'delivery', icon: Truck, label: isAr ? 'عمولات التوصيل والسائقين' : 'Delivery Commission' },
            { id: 'sales', icon: Target, label: isAr ? 'عمولات المبيعات والتارجت' : 'Sales Commission' },
            { id: 'loading', icon: Boxes, label: isAr ? 'عمولات التحميل والتعتيق' : 'Loading Commission' },
            { id: 'quality', icon: ShieldCheck, label: isAr ? 'عمولات جودة الإنتاج' : 'Quality Commission' },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          {/* ===================================================================== */}
          {/* SUBTAB 1: DELIVERY COMMISSION                                         */}
          {/* ===================================================================== */}
          {subTab === 'delivery' && view === 'overview' && (
            <>
              {(!hasRentalDriver || !hasRentalVehicle) && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-dashed border-amber-400 text-amber-900 text-xs">
                  <div className="flex items-center gap-2 font-bold">
                    <Truck className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {isAr
                        ? 'لم يتم بعد إضافة عنصري "سائق إيجار" / "سيارة إيجار" المستبعدين تلقائياً من الرواتب والعمولات.'
                        : 'Rental Driver / Rental Vehicle placeholders are not seeded yet (auto-excluded from payroll & commissions).'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={handleSeedRental}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    {seeding
                      ? isAr ? 'جارٍ التجهيز...' : 'Seeding...'
                      : isAr ? 'إضافة سائق وسيارة إيجار' : 'Seed Rental Driver & Vehicle'}
                  </button>
                </div>
              )}

              {/* KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">
                    {isAr ? 'الطلبات المؤهلة' : 'Qualifying Orders'}
                  </div>
                  <div className="text-xl font-black font-mono text-slate-900 mt-0.5">
                    {report.totals.qualifyingOrders}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {isAr
                      ? `جملة: ${report.totals.wholesaleOrders} · خط تجزئة: ${report.totals.retailRouteOrders}`
                      : `Wholesale: ${report.totals.wholesaleOrders} · Retail: ${report.totals.retailRouteOrders}`}
                  </div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="text-[11px] font-bold text-indigo-700">
                    {isAr ? 'توصيل الجملة (سائق + مندوب)' : 'Wholesale Delivery'}
                  </div>
                  <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">
                    {fmtMoney(report.totals.wholesaleTotal)}
                  </div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
                  <div className="text-[11px] font-bold text-sky-700">
                    {isAr ? 'سائقو خط سير التجزئة' : 'Retail Route Drivers'}
                  </div>
                  <div className="text-xl font-black font-mono text-sky-900 mt-0.5">
                    {fmtMoney(report.totals.retailDriverTotal)}
                  </div>
                  <div className="text-[10px] text-sky-700 mt-0.5">
                    {isAr
                      ? `كرتونة: ${fmtMoney(report.totals.driverRetailQty)} · خاصة: ${fmtMoney(report.totals.driverSpecialProducts)}`
                      : `Qty: ${fmtMoney(report.totals.driverRetailQty)} · Special: ${fmtMoney(report.totals.driverSpecialProducts)}`}
                  </div>
                </div>
                <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3">
                  <div className="text-[11px] font-bold text-teal-700">
                    {isAr ? 'إجمالي عمولات التوصيل' : 'Delivery Total'}
                  </div>
                  <div className="text-xl font-black font-mono text-teal-900 mt-0.5">
                    {fmtMoney(report.totals.deliveryTotal)}
                  </div>
                </div>
              </div>

              {/* Delivery Employee Summary */}
              <section className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    {isAr ? `ملخص عمولات التوصيل والسائقين — شهر ${monthKey}` : `Delivery & Driver Summary — ${monthKey}`}
                  </h3>
                  {canManageCommissions && report.deliverySummaryRows.some((r) => r.isLinkedEmployee && r.totalCommission > 0) && (
                    <button
                      type="button"
                      disabled={Boolean(pushingKey)}
                      onClick={() => handlePushEntries(report.deliverySummaryRows, 'delivery', 'del__all__')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {pushingKey === 'del__all__'
                          ? isAr ? 'جارٍ الترحيل...' : 'Pushing...'
                          : isAr ? 'ترحيل الكل للرواتب' : 'Push All to Payroll'}
                      </span>
                    </button>
                  )}
                </div>

                {report.deliverySummaryRows.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد عمولات توصيل لهذا الشهر' : 'No delivery commissions for this month'}
                    subtitle={
                      isAr
                        ? 'تأكد من وجود طلبات بيع مسلّمة أو مسوّاة مع تعيين سائق أو مندوب توصيل.'
                        : 'Ensure delivered/settled sales orders have a driver or delivery rep assigned.'
                    }
                  />
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'البيان' : 'Description'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'سائق جملة' : 'Driver Whs.'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'سائق تجزئة' : 'Driver Retail'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'منتجات خاصة' : 'Special Prod.'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'مندوب جملة' : 'Rep Whs.'}</th>
                          <th className="py-2 px-2.5 text-end bg-teal-50 text-teal-900">{isAr ? 'الإجمالي' : 'Total'}</th>
                          <th className="py-2 px-2.5 text-center">{isAr ? 'الصرف / الترحيل' : 'Payout'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.deliverySummaryRows.map((row) => {
                          const pushedAdj = row.employeeId ? pushedMaps.delivery.get(row.employeeId) : null;
                          const pushedMatches = pushedAdj && Math.abs(Number(pushedAdj.value || 0) - row.totalCommission) < 0.01;
                          return (
                            <tr key={row.key} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3">
                                <div className="font-bold text-slate-900">
                                  {isAr ? row.nameAr : row.nameEn}
                                </div>
                                <div className="flex items-center gap-1 mt-0.5">
                                  {row.employeeCode && <CopyableCode code={row.employeeCode} />}
                                  {!row.isLinkedEmployee && (
                                    <span className="text-[10px] font-bold text-amber-700">
                                      {isAr ? 'غير مرتبط' : 'Unlinked'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-slate-600">{row.description}</td>
                              <td className="py-2 px-2 text-end font-mono">{fmtMoney(row.driverWholesale)}</td>
                              <td className="py-2 px-2 text-end font-mono">{fmtMoney(row.driverRetailQty)}</td>
                              <td className="py-2 px-2 text-end font-mono">{fmtMoney(row.driverSpecialProducts)}</td>
                              <td className="py-2 px-2 text-end font-mono">{fmtMoney(row.repWholesale)}</td>
                              <td className="py-2 px-2.5 text-end font-mono font-black text-teal-900 bg-teal-50/50">
                                {fmtMoney(row.totalCommission)}
                              </td>
                              <td className="py-2 px-2.5">
                                <div className="flex flex-wrap items-center justify-center gap-1.5">
                                  {pushedAdj && (
                                    <span
                                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                                        pushedMatches ? 'text-emerald-700' : 'text-amber-700'
                                      }`}
                                      title={pushedMatches ? '' : `${isAr ? 'القيمة المرحّلة' : 'Pushed'}: ${fmtMoney(pushedAdj.value)}`}
                                    >
                                      <CheckCircle2 className="w-3 h-3" />
                                      <span>{pushedMatches ? (isAr ? 'مرحل' : 'Pushed') : (isAr ? 'تحديث؟' : 'Diff')}</span>
                                    </span>
                                  )}
                                  {canManageCommissions && row.isLinkedEmployee && row.totalCommission > 0 && (
                                    <button
                                      type="button"
                                      disabled={Boolean(pushingKey)}
                                      onClick={() => handlePushEntries([row], 'delivery', `del_${row.key}`)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      <Send className="w-2.5 h-2.5" />
                                      <span>{isAr ? 'للرواتب' : 'To Payroll'}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setReportPrintState({ mode: 'delivery_emp', employeeRow: row })}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                                    title={isAr ? 'طباعة كشف عمولة التوصيل بالتفصيل اليومي' : 'Print delivery commission slip with daily breakdown'}
                                  >
                                    <Printer className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyVoucherMemo(row)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                                    title={isAr ? 'نسخ بيان سند صرف (حساب 3020102)' : 'Copy voucher memo (GL 3020102)'}
                                  >
                                    {copiedKey === row.key ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                                    <span>3020102</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Order Breakdown */}
              <section className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    {isAr ? `تفاصيل طلبات التوصيل (${filteredOrders.length})` : `Delivery Order Breakdown (${filteredOrders.length})`}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={channelFilter}
                      onChange={(e) => setChannelFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700"
                    >
                      <option value="all">{isAr ? 'كل القنوات' : 'All Channels'}</option>
                      <option value="wholesale">{isAr ? 'توصيل جملة' : 'Wholesale Delivery'}</option>
                      <option value="retail_route">{isAr ? 'خط سير تجزئة' : 'Retail Route'}</option>
                    </select>
                    <select
                      value={empFilter}
                      onChange={(e) => setEmpFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700"
                    >
                      <option value="all">{isAr ? 'كل الموظفين' : 'All Staff'}</option>
                      {report.deliverySummaryRows.map((r) => (
                        <option key={r.key} value={r.employeeId || `name:${r.nameAr}`}>
                          {isAr ? r.nameAr : r.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد طلبات مطابقة' : 'No matching orders'}
                  />
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-2.5 text-start">#</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'العميل' : 'Client'}</th>
                          <th className="py-2 px-2 text-center">{isAr ? 'القناة' : 'Channel'}</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'السائق' : 'Driver'}</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'مندوب التوصيل' : 'Delivery Rep'}</th>
                          <th className="py-2 px-2 text-center">{isAr ? 'توزع' : 'Split'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'القيمة / الكمية' : 'Value / QTY'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'عمولة السائق' : 'Driver Comm.'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'مندوب جملة' : 'Rep Whs.'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredOrders.map((line) => (
                          <tr key={line.orderId} className="hover:bg-slate-50/70">
                            <td className="py-1.5 px-2.5 font-mono">
                              <CopyableCode code={line.serial} />
                            </td>
                            <td className="py-1.5 px-2 font-mono text-slate-600">{line.date}</td>
                            <td className="py-1.5 px-2 font-bold text-slate-800 max-w-[180px] truncate" title={line.clientName}>
                              {line.clientName || '—'}
                            </td>
                            <td
                              className="py-1.5 px-2 text-center font-bold"
                              title={line.appliedEffectiveFrom ? `${isAr ? 'سياسة سارية من' : 'Policy effective from'}: ${line.appliedEffectiveFrom}` : ''}
                            >
                              {line.isRetailRoute ? (
                                <span className="text-sky-800">{isAr ? `تجزئة (${line.zoneClass})` : `Retail (${line.zoneClass})`}</span>
                              ) : (
                                <span className="text-indigo-800">{isAr ? 'جملة' : 'Wholesale'}</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2">
                              <div className="flex items-center gap-1">
                                <span>{line.driverName || '—'}</span>
                                {line.isRentalDriver && (
                                  <span className="px-1 py-0.5 rounded border border-dashed border-amber-500 bg-amber-50 text-amber-900 text-[9px] font-black">
                                    {isAr ? 'إيجار' : 'Rental'}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-1.5 px-2">{line.repName || '—'}</td>
                            <td className="py-1.5 px-2 text-center font-mono font-bold">{line.splitCount}</td>
                            <td className="py-1.5 px-2 text-end font-mono">
                              {line.isRetailRoute ? `${line.totalQty} ctn` : fmtMoney(line.orderValue)}
                            </td>
                            <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-900">
                              {fmtMoney(line.driverTotal)}
                            </td>
                            <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-900">
                              {line.isRetailRoute ? '—' : fmtMoney(line.repWholesale)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {subTab === 'delivery' && view === 'settings' && selectedDeliveryPeriod && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  {isAr
                    ? 'إعدادات عمولات التوصيل والسائقين (توصيل الجملة + سائقي خط سير التجزئة والمنتجات الخاصة). لها فترات سريان مستقلة عن المبيعات.'
                    : 'Delivery & Driver policy settings (Wholesale delivery + Retail Route drivers & special products) with independent effective dates.'}
                </p>
                {canConfigureCommissions && (
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={() => handleSaveSettings('عمولات التوصيل', 'Delivery Commission')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingConfig ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ إعدادات التوصيل' : 'Save Delivery Settings')}</span>
                  </button>
                )}
              </div>

              <PolicyPeriodsBar
                isAr={isAr}
                title={isAr ? 'فترات سياسة التوصيل:' : 'Delivery Policy Periods:'}
                addLabel={isAr ? 'فترة توصيل جديدة' : 'New Delivery Period'}
                periods={deliveryPeriods}
                selectedPeriod={selectedDeliveryPeriod}
                onSelectPeriod={setSelectedDeliveryPeriodId}
                onAddPeriod={() => setPeriodModal({ scope: 'delivery', effectiveFrom: getTodayIsoDate(), note: '', error: '' })}
                onDeletePeriod={() => handleDeletePeriod('delivery')}
                canConfigure={canConfigureCommissions}
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl border border-slate-200 bg-white">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'نسبة عمولة الجملة (%)' : 'Wholesale Rate (%)'}
                  </label>
                  <HrNumberInput
                    step="0.01"
                    disabled={!canConfigureCommissions}
                    value={Number(((selectedDeliveryPeriod.wholesaleRate || 0) * 100).toFixed(4))}
                    onChange={(e) =>
                      patchDeliveryPeriod((p) => ({
                        ...p,
                        wholesaleRate: Math.max(0, Number(e.target.value) || 0) / 100,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'سائق التجزئة — منطقة A (ج.م / كرتونة)' : 'Retail Driver — Zone A (EGP / QTY)'}
                  </label>
                  <HrNumberInput
                    step="0.05"
                    disabled={!canConfigureCommissions}
                    value={selectedDeliveryPeriod.retailZoneARatePerQty}
                    onChange={(e) =>
                      patchDeliveryPeriod((p) => ({
                        ...p,
                        retailZoneARatePerQty: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'سائق التجزئة — منطقة B (ج.م / كرتونة)' : 'Retail Driver — Zone B (EGP / QTY)'}
                  </label>
                  <HrNumberInput
                    step="0.05"
                    disabled={!canConfigureCommissions}
                    value={selectedDeliveryPeriod.retailZoneBRatePerQty}
                    onChange={(e) =>
                      patchDeliveryPeriod((p) => ({
                        ...p,
                        retailZoneBRatePerQty: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-sky-700" />
                  <span>{isAr ? 'المنتجات الخاصة (سائقي خط سير التجزئة فقط)' : 'Special Products (Retail Route Drivers Only)'}</span>
                </h4>
                {canConfigureCommissions && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={newSpName}
                      onChange={(e) => setNewSpName(e.target.value)}
                      placeholder={isAr ? 'اسم الصنف للمطابقة...' : 'Product name match...'}
                      className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
                    />
                    <HrNumberInput
                      step="0.1"
                      value={newSpRatePct}
                      onChange={(e) => setNewSpRatePct(e.target.value)}
                      placeholder="%"
                      className="w-24 px-2 py-1.5 rounded-xl border border-slate-300 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddSpecialProduct}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isAr ? 'إضافة' : 'Add'}</span>
                    </button>
                  </div>
                )}
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {(selectedDeliveryPeriod.specialProducts || []).map((sp, idx) => (
                    <div key={sp.id || idx} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="font-bold text-slate-800">{sp.nameMatch}</span>
                      <div className="flex items-center gap-2">
                        <HrNumberInput
                          step="0.1"
                          disabled={!canConfigureCommissions}
                          value={Number(((sp.rate || 0) * 100).toFixed(4))}
                          onChange={(e) => {
                            const pct = Math.max(0, Number(e.target.value) || 0);
                            patchDeliveryPeriod((p) => ({
                              ...p,
                              specialProducts: (p.specialProducts || []).map((x, i) =>
                                i === idx ? { ...x, rate: pct / 100 } : x
                              ),
                            }));
                          }}
                          className="w-20 px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs text-end"
                        />
                        <span className="text-slate-500 font-bold">%</span>
                        {canConfigureCommissions && (
                          <button
                            type="button"
                            onClick={() =>
                              patchDeliveryPeriod((p) => ({
                                ...p,
                                specialProducts: (p.specialProducts || []).filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <ZonesEditor
                isAr={isAr}
                zones={selectedDeliveryPeriod.zones || []}
                clients={clients}
                canConfigure={canConfigureCommissions}
                onToggleZone={(name, cls) => toggleZoneInPeriod(patchDeliveryPeriod, name, cls)}
                onAddZone={(name, zoneClass) =>
                  patchDeliveryPeriod((p) => ({ ...p, zones: [...(p.zones || []), { name, zoneClass }] }))
                }
                onRemoveCustomZone={(name) =>
                  patchDeliveryPeriod((p) => ({
                    ...p,
                    zones: (p.zones || []).filter((z) => normScorecardText(z?.name || '') !== normScorecardText(name)),
                  }))
                }
              />
            </div>
          )}

          {/* ===================================================================== */}
          {/* SUBTAB 2: SALES COMMISSION                                            */}
          {/* ===================================================================== */}
          {subTab === 'sales' && view === 'overview' && (
            <div className="space-y-4">
              {/* KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">
                    {isAr ? 'المناديب النشطون' : 'Active Sales Reps'}
                  </div>
                  <div className="text-xl font-black font-mono text-slate-900 mt-0.5">
                    {report.salesSummaryRows.length}
                  </div>
                  {report.appliedSalesEffectiveFrom && (
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                      {isAr ? `السياسة: ${report.appliedSalesEffectiveFrom}` : `Policy: ${report.appliedSalesEffectiveFrom}`}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-bold text-emerald-700">
                    {isAr ? 'إجمالي العمولات (قبل الخصم)' : 'Gross Commission'}
                  </div>
                  <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">
                    {fmtMoney(salesGrossAll)}
                  </div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                  <div className="text-[11px] font-bold text-rose-700">
                    {isAr ? 'إجمالي خصومات التقصير' : 'Total Penalties'}
                  </div>
                  <div className="text-xl font-black font-mono text-rose-900 mt-0.5">
                    {salesPenaltyAll > 0 ? `-${fmtMoney(salesPenaltyAll)}` : '0.00'}
                  </div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="text-[11px] font-bold text-indigo-700">
                    {isAr ? 'صافي عمولات المبيعات' : 'Net Sales Total'}
                  </div>
                  <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">
                    {fmtMoney(report.totals.salesTotal)}
                  </div>
                </div>
              </div>

              {/* Sales Summary Table */}
              <section className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    {isAr ? `ملخص عمولات المبيعات — شهر ${monthKey}` : `Sales Rep Commission Summary — ${monthKey}`}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setScorecardGroupBy('zone')}
                        className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                          scorecardGroupBy === 'zone' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? 'تجميع: المنطقة' : 'Group by: Zone'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setScorecardGroupBy('segment')}
                        className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                          scorecardGroupBy === 'segment' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? 'تجميع: فئة العميل' : 'Group by: Segment'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setScorecardGroupBy('category')}
                        className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                          scorecardGroupBy === 'category' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? 'تجميع: تصنيف المنتج' : 'Group by: Category'}
                      </button>
                    </div>
                    {canManageCommissions && report.salesSummaryRows.some((r) => r.isLinkedEmployee && r.totalCommission > 0) && (
                      <button
                        type="button"
                        disabled={Boolean(pushingKey)}
                        onClick={() => handlePushEntries(report.salesSummaryRows, 'sales', 'sls__all__')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {pushingKey === 'sls__all__'
                            ? isAr ? 'جارٍ الترحيل...' : 'Pushing...'
                            : isAr ? 'ترحيل الكل للرواتب' : 'Push All to Payroll'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {report.salesSummaryRows.length === 0 ? (
                  <HairlineEmptyState
                    isAr={isAr}
                    title={isAr ? 'لا توجد عمولات مبيعات لهذا الشهر' : 'No sales rep commissions for this month'}
                    subtitle={
                      isAr
                        ? 'تأكد من وجود قواعد تارجت في إعدادات المبيعات وطلبات مسلّمة/مسوّاة بمندوب.'
                        : 'Ensure sales target rules are configured in Settings and orders have a sales or delivery rep assigned.'
                    }
                  />
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 text-start">{isAr ? 'المندوب' : 'Sales Rep'}</th>
                          <th className="py-2 px-2 text-start">{isAr ? 'البيان' : 'Description'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'العمولة' : 'Gross'}</th>
                          <th className="py-2 px-2 text-end">{isAr ? 'الخصومات' : 'Penalties'}</th>
                          <th className="py-2 px-2.5 text-end bg-indigo-50 text-indigo-900">{isAr ? 'الصافي' : 'Net'}</th>
                          <th className="py-2 px-2.5 text-center">{isAr ? 'الصرف / الترحيل' : 'Payout'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.salesSummaryRows.map((row) => {
                          const pushedAdj = row.employeeId ? pushedMaps.sales.get(row.employeeId) : null;
                          const pushedMatches = pushedAdj && Math.abs(Number(pushedAdj.value || 0) - row.totalCommission) < 0.01;
                          return (
                            <tr key={row.key} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3">
                                <div className="font-bold text-slate-900">
                                  {isAr ? row.nameAr : row.nameEn}
                                </div>
                                {row.employeeCode && <CopyableCode code={row.employeeCode} />}
                              </td>
                              <td className="py-2 px-2 text-slate-600">{row.description}</td>
                              <td className="py-2 px-2 text-end font-mono text-emerald-800 font-bold">{fmtMoney(row.grossTotal || 0)}</td>
                              <td className="py-2 px-2 text-end font-mono text-rose-700 font-bold">
                                {(row.penaltyTotal || 0) > 0 ? `-${fmtMoney(row.penaltyTotal)}` : '0.00'}
                              </td>
                              <td className={`py-2 px-2.5 text-end font-mono font-black ${row.totalCommission >= 0 ? 'text-indigo-900 bg-indigo-50/50' : 'text-rose-800 bg-rose-50/60'}`}>
                                {fmtMoney(row.totalCommission)}
                              </td>
                              <td className="py-2 px-2.5">
                                <div className="flex flex-wrap items-center justify-center gap-1.5">
                                  {pushedAdj && (
                                    <span
                                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                                        pushedMatches ? 'text-emerald-700' : 'text-amber-700'
                                      }`}
                                    >
                                      <CheckCircle2 className="w-3 h-3" />
                                      <span>{pushedMatches ? (isAr ? 'مرحل' : 'Pushed') : (isAr ? 'تحديث؟' : 'Diff')}</span>
                                    </span>
                                  )}
                                  {canManageCommissions && row.isLinkedEmployee && row.totalCommission > 0 && (
                                    <button
                                      type="button"
                                      disabled={Boolean(pushingKey)}
                                      onClick={() => handlePushEntries([row], 'sales', `sls_${row.key}`)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      <Send className="w-2.5 h-2.5" />
                                      <span>{isAr ? 'للرواتب' : 'To Payroll'}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const matchedSc = (report.repScorecards || []).find((s) => s.key === row.key || s.repId === row.employeeId);
                                      if (matchedSc) setReportPrintState({ mode: 'sales_emp', employeeRow: row, scorecard: matchedSc });
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                                    title={isAr ? 'طباعة كشف عمولة المبيعات بالتفصيل اليومي' : 'Print sales commission slip with daily breakdown'}
                                  >
                                    <Printer className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyVoucherMemo(row)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                                  >
                                    {copiedKey === row.key ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                                    <span>3020102</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Detailed Rep Scorecards */}
              {(report.repScorecards || []).map((sc) => {
                const hasOv = Boolean(workingDaysOverrides[sc.key]);
                const groupedLines = groupRepRules(sc.lines, scorecardGroupBy, categories);
                return (
                  <section key={sc.key} className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                          <Target className="w-4 h-4 text-sky-700" />
                          <span>{sc.repName}</span>
                          <button
                            type="button"
                            onClick={() => setReportPrintState({ mode: 'sales_emp', scorecard: sc })}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[10px] font-bold cursor-pointer"
                            title={isAr ? 'طباعة كشف التقييم بالتفصيل اليومي' : 'Print rep scorecard with daily breakdown'}
                          >
                            <Printer className="w-3 h-3" />
                            <span>{isAr ? 'طباعة' : 'Print'}</span>
                          </button>
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {isAr
                            ? `نسبة أيام العمل — منطقة A: ${Math.round(sc.factorA * 100)}% (${sc.actualDaysA}/${sc.expectedDays}) · منطقة B: ${Math.round(sc.factorB * 100)}% (${sc.actualDaysB}/${sc.expectedDays})`
                            : `Working-day proration — Zone A: ${Math.round(sc.factorA * 100)}% (${sc.actualDaysA}/${sc.expectedDays}) · Zone B: ${Math.round(sc.factorB * 100)}% (${sc.actualDaysB}/${sc.expectedDays})`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <label className="inline-flex items-center gap-1 font-bold text-slate-600">
                          <span>{isAr ? 'المتوقع:' : 'Expected:'}</span>
                          <HrNumberInput
                            min="1"
                            value={workingDaysOverrides[sc.key]?.expectedDays ?? sc.expectedDays}
                            onChange={(e) => setRepWorkingDays(sc.key, { expectedDays: Number(e.target.value) || 25 })}
                            className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 font-mono text-center bg-white"
                          />
                        </label>
                        <label className="inline-flex items-center gap-1 font-bold text-slate-600">
                          <span>{isAr ? 'فعلي A:' : 'Days A:'}</span>
                          <HrNumberInput
                            min="0"
                            value={workingDaysOverrides[sc.key]?.actualDaysA ?? sc.actualDaysA}
                            onChange={(e) => setRepWorkingDays(sc.key, { actualDaysA: e.target.value })}
                            className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 font-mono text-center bg-white"
                          />
                        </label>
                        <label className="inline-flex items-center gap-1 font-bold text-slate-600">
                          <span>{isAr ? 'فعلي B:' : 'Days B:'}</span>
                          <HrNumberInput
                            min="0"
                            value={workingDaysOverrides[sc.key]?.actualDaysB ?? sc.actualDaysB}
                            onChange={(e) => setRepWorkingDays(sc.key, { actualDaysB: e.target.value })}
                            className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 font-mono text-center bg-white"
                          />
                        </label>
                        {hasOv && (
                          <button
                            type="button"
                            onClick={() => resetRepWorkingDays(sc.key)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 text-slate-700 font-bold cursor-pointer"
                            title={isAr ? `استعادة الحساب التلقائي (A:${sc.autoDaysA}, B:${sc.autoDaysB})` : `Reset to auto-count (A:${sc.autoDaysA}, B:${sc.autoDaysB})`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{isAr ? 'تلقائي' : 'Auto'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                          <tr>
                            <th className="py-2 px-2.5 text-start">{isAr ? 'فئة العميل' : 'Client Segment'}</th>
                            <th className="py-2 px-2 text-start">{isAr ? 'التصنيفات' : 'Categories'}</th>
                            <th className="py-2 px-2 text-center">{isAr ? 'المنطقة' : 'Zone'}</th>
                            <th className="py-2 px-2 text-end">{isAr ? 'المطلوب' : 'Target'}</th>
                            <th className="py-2 px-2 text-end">{isAr ? 'المحقق' : 'Achieved'}</th>
                            <th className="py-2 px-2 text-center">{isAr ? 'النسبة' : '%'}</th>
                            <th className="py-2 px-2 text-end">{isAr ? 'العمولة' : 'Gross'}</th>
                            <th className="py-2 px-2 text-end">{isAr ? 'الخصم' : 'Penalty'}</th>
                            <th className="py-2 px-2.5 text-end">{isAr ? 'الصافي' : 'Net'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {groupedLines.map((grp) => {
                            const grpSeg = grp.segmentId ? segmentById.get(grp.segmentId) : null;
                            const grpCat = grp.categoryId ? categoryById.get(grp.categoryId) : null;
                            const GrpIcon = grpSeg ? SEGMENT_ICON_MAP[grpSeg.icon] || Layers : Layers;
                            const grpGross = grp.items.reduce((a, b) => a + b.grossCommission, 0);
                            const grpPenalty = grp.items.reduce((a, b) => a + b.penalty, 0);
                            const grpNet = grp.items.reduce((a, b) => a + b.netCommission, 0);
                            return (
                              <React.Fragment key={grp.key}>
                                <tr className="bg-slate-50/90 border-y border-slate-200">
                                  <td colSpan={6} className="py-1.5 px-2.5 font-black text-slate-800">
                                    {scorecardGroupBy === 'zone' ? (
                                      <span>{isAr ? `منطقة ${grp.zoneClass}` : `Zone ${grp.zoneClass}`}</span>
                                    ) : scorecardGroupBy === 'category' ? (
                                      <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: grpCat?.color || '#64748b' }} />
                                        <span>
                                          {grp.key === '__all__'
                                            ? (isAr ? 'كل التصنيفات' : 'All Categories')
                                            : grpCat
                                            ? (isAr ? grpCat.nameAr || grpCat.nameEn : grpCat.nameEn || grpCat.nameAr)
                                            : grp.categoryId}
                                        </span>
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1.5">
                                        <GrpIcon className="w-3.5 h-3.5 shrink-0" style={{ color: grpSeg?.color || '#475569' }} />
                                        <span>{grpSeg ? (isAr ? grpSeg.nameAr || grpSeg.nameEn : grpSeg.nameEn || grpSeg.nameAr) : (isAr ? 'كل الفئات' : 'All Segments')}</span>
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-1.5 px-2 text-end font-mono font-bold text-emerald-800">{fmtMoney(grpGross)}</td>
                                  <td className="py-1.5 px-2 text-end font-mono font-bold text-rose-700">{grpPenalty > 0 ? `-${fmtMoney(grpPenalty)}` : '0.00'}</td>
                                  <td className={`py-1.5 px-2.5 text-end font-mono font-black ${grpNet >= 0 ? 'text-emerald-900' : 'text-rose-800'}`}>{fmtMoney(grpNet)}</td>
                                </tr>
                                {grp.items.map((ln) => {
                                  const seg = ln.segmentId ? segmentById.get(ln.segmentId) : null;
                                  const SegIcon = seg ? SEGMENT_ICON_MAP[seg.icon] || Layers : Layers;
                                  const statusObj = CLIENT_STATUS_MODIFIER_MAP[ln.clientStatus];
                                  return (
                                    <tr key={`${grp.key}__${ln.id}`} className="hover:bg-slate-50/70">
                                      <td className="py-1.5 px-2.5">
                                        <div className="flex items-center gap-1.5 font-bold text-slate-800">
                                          <SegIcon className="w-3.5 h-3.5 shrink-0" style={{ color: seg?.color || '#64748b' }} />
                                          <span>{seg ? (isAr ? seg.nameAr || seg.nameEn : seg.nameEn || seg.nameAr) : (isAr ? 'الكل' : 'All')}</span>
                                        </div>
                                        {ln.clientStatus && ln.clientStatus !== 'all' && statusObj && (
                                          <div className="text-[10px] text-slate-500 mt-0.5 ps-5">
                                            {isAr ? statusObj.labelAr : statusObj.labelEn}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2 text-slate-700">
                                        {ln.categoryNames && ln.categoryNames.length > 0
                                          ? ln.categoryNames.join(', ')
                                          : (isAr ? 'كل التصنيفات' : 'All Categories')}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-mono font-bold">{ln.zoneClass}</td>
                                      <td className="py-1.5 px-2 text-end font-mono">
                                        {ln.proratedTarget > 0 ? `${ln.proratedTarget} ${ln.metric === 'VALUE' ? 'EGP' : 'qty'}` : '—'}
                                      </td>
                                      <td className="py-1.5 px-2 text-end font-mono">
                                        {ln.metric === 'VALUE' ? fmtMoney(ln.achievedValue) : ln.achievedQty}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-mono font-bold">
                                        <span className={ln.isTargetAchieved ? 'text-emerald-700' : 'text-rose-700'}>
                                          {ln.achievementPct.toFixed(1)}%
                                        </span>
                                      </td>
                                      <td className="py-1.5 px-2 text-end font-mono text-emerald-800 font-bold">
                                        <div>{fmtMoney(ln.grossCommission)}</div>
                                        {ln.isBoostApplied && (
                                          <div className="text-[9px] text-indigo-700">
                                            {((ln.overAchieveRate || 0) * 100).toFixed(1)}%
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2 text-end font-mono text-rose-700 font-bold">
                                        {ln.penalty > 0 ? `-${fmtMoney(ln.penalty)}` : '0.00'}
                                      </td>
                                      <td className={`py-1.5 px-2.5 text-end font-mono font-black ${ln.netCommission >= 0 ? 'text-emerald-900' : 'text-rose-800 bg-rose-50/70'}`}>
                                        {fmtMoney(ln.netCommission)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-slate-50 border-t border-slate-200 font-black">
                          <tr>
                            <td colSpan={6} className="py-2 px-2.5 text-slate-800">
                              {isAr ? 'إجمالي تقييم المندوب' : 'Rep Scorecard Total'}
                            </td>
                            <td className="py-2 px-2 text-end font-mono text-emerald-800">
                              {fmtMoney(sc.grossTotal)}
                            </td>
                            <td className="py-2 px-2 text-end font-mono text-rose-700">
                              {sc.penaltyTotal > 0 ? `-${fmtMoney(sc.penaltyTotal)}` : '0.00'}
                            </td>
                            <td className={`py-2 px-2.5 text-end font-mono ${sc.netTotal >= 0 ? 'bg-emerald-700 text-white' : 'bg-rose-700 text-white'}`}>
                              {fmtMoney(sc.netTotal)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </section>
                );
              })}
            </div>
          )}

          {subTab === 'sales' && view === 'settings' && selectedSalesPeriod && (() => {
            const sc = normalizeRepScorecardConfig(selectedSalesPeriod.repScorecard || DEFAULT_REP_SCORECARD_CONFIG);
            const patchSc = (updater) =>
              patchSalesPeriod((p) => {
                const curr = normalizeRepScorecardConfig(p.repScorecard || DEFAULT_REP_SCORECARD_CONFIG);
                return { ...p, repScorecard: typeof updater === 'function' ? updater(curr) : { ...curr, ...updater } };
              });
            const updateRule = (ruleId, patch) =>
              patchSc((curr) => ({
                ...curr,
                rules: curr.rules.map((r) =>
                  r.id === ruleId ? (typeof patch === 'function' ? patch(r) : { ...r, ...patch }) : r
                ),
              }));
            const toggleRuleCategory = (ruleId, catId) =>
              updateRule(ruleId, (r) => {
                const exists = r.categoryIds.includes(catId);
                return {
                  ...r,
                  categoryIds: exists ? r.categoryIds.filter((c) => c !== catId) : [...r.categoryIds, catId],
                };
              });
            const handleAddRule = () => {
              const newId = `rule_${Date.now().toString(36)}`;
              const defaultSegId = segments[0]?.id || '';
              patchSc((curr) => ({
                ...curr,
                rules: [
                  ...curr.rules,
                  {
                    id: newId,
                    zoneClass: 'A',
                    segmentId: defaultSegId,
                    clientStatus: 'all',
                    categoryIds: [],
                    metric: 'QTY',
                    target: 0,
                    rate1: 0.025,
                    rate2: 0.025,
                    overAchieveThreshold: null,
                    overAchieveRate: null,
                    penaltyTiers: [],
                  },
                ],
              }));
            };
            const groupedRules = groupRepRules(sc.rules, settingsGroupBy, categories);

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-600">
                    {isAr
                      ? 'إعدادات وقواعد تارجت وعمولات المبيعات بفترات سريان مستقلة تماماً عن عمولات التوصيل.'
                      : 'Sales rep targets, rates & penalties with effective date periods completely independent from Delivery commissions.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPolicyPrintOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{isAr ? 'طباعة إقرار السياسة' : 'Print Policy'}</span>
                    </button>
                    {canConfigureCommissions && (
                      <button
                        type="button"
                        disabled={savingConfig}
                        onClick={() => handleSaveSettings('عمولات المبيعات', 'Sales Commission')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingConfig ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ إعدادات المبيعات' : 'Save Sales Settings')}</span>
                      </button>
                    )}
                  </div>
                </div>

                <PolicyPeriodsBar
                  isAr={isAr}
                  title={isAr ? 'فترات سياسة المبيعات:' : 'Sales Policy Periods:'}
                  addLabel={isAr ? 'فترة سياسة مبيعات جديدة' : 'New Sales Policy Period'}
                  periods={salesPeriods}
                  selectedPeriod={selectedSalesPeriod}
                  onSelectPeriod={setSelectedSalesPeriodId}
                  onAddPeriod={() => setPeriodModal({ scope: 'sales', effectiveFrom: getTodayIsoDate(), note: '', error: '' })}
                  onDeletePeriod={() => handleDeletePeriod('sales')}
                  canConfigure={canConfigureCommissions}
                />

                <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Target className="w-4 h-4 text-indigo-700" />
                      <span>
                        {isAr
                          ? `قواعد التارجت والعمولات والخصومات (${sc.rules.length})`
                          : `Unified Rep Target, Rate & Penalty Rules (${sc.rules.length})`}
                      </span>
                    </h4>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => setSettingsGroupBy('zone')}
                          className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                            settingsGroupBy === 'zone' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isAr ? 'تجميع: المنطقة' : 'Group by: Zone'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsGroupBy('segment')}
                          className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                            settingsGroupBy === 'segment' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isAr ? 'تجميع: فئة العميل' : 'Group by: Segment'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsGroupBy('category')}
                          className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                            settingsGroupBy === 'category' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isAr ? 'تجميع: تصنيف المنتج' : 'Group by: Category'}
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                        <span>{isAr ? 'أيام العمل المتوقعة:' : 'Expected Days:'}</span>
                        <HrNumberInput
                          min="1"
                          max="31"
                          disabled={!canConfigureCommissions}
                          value={sc.expectedWorkingDays}
                          onChange={(e) => patchSc({ expectedWorkingDays: Math.max(1, Number(e.target.value) || 25) })}
                          className="w-14 px-2 py-1 rounded-lg border border-slate-300 font-mono text-center text-xs"
                        />
                      </label>
                      {canConfigureCommissions && (
                        <button
                          type="button"
                          onClick={handleAddRule}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{isAr ? 'إضافة قاعدة تارجت' : 'Add Target Rule'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {sc.rules.length === 0 ? (
                    <HairlineEmptyState
                      isAr={isAr}
                      title={isAr ? 'لا توجد قواعد تارجت مضافة لهذه الفترة' : 'No target rules configured for this period'}
                    />
                  ) : (
                    <div className="space-y-4">
                      {groupedRules.map((grp) => {
                        const grpSeg = grp.segmentId ? segmentById.get(grp.segmentId) : null;
                        const grpCat = grp.categoryId ? categoryById.get(grp.categoryId) : null;
                        const GrpIcon = grpSeg ? SEGMENT_ICON_MAP[grpSeg.icon] || Layers : Layers;
                        return (
                          <div key={grp.key} className="space-y-2.5">
                            <div className="flex items-center gap-2 border-b border-slate-200 pb-1.5 text-xs font-black text-slate-800">
                              {settingsGroupBy === 'zone' ? (
                                <span>{isAr ? `منطقة ${grp.zoneClass} (${grp.items.length})` : `Zone ${grp.zoneClass} (${grp.items.length})`}</span>
                              ) : settingsGroupBy === 'category' ? (
                                <>
                                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: grpCat?.color || '#64748b' }} />
                                  <span>
                                    {grp.key === '__all__'
                                      ? (isAr ? 'كل التصنيفات' : 'All Categories')
                                      : grpCat
                                      ? (isAr ? grpCat.nameAr || grpCat.nameEn : grpCat.nameEn || grpCat.nameAr)
                                      : grp.categoryId}{' '}
                                    ({grp.items.length})
                                  </span>
                                </>
                              ) : (
                                <>
                                  <GrpIcon className="w-4 h-4 shrink-0" style={{ color: grpSeg?.color || '#475569' }} />
                                  <span>
                                    {grpSeg
                                      ? (isAr ? grpSeg.nameAr || grpSeg.nameEn : grpSeg.nameEn || grpSeg.nameAr)
                                      : (isAr ? 'كل الفئات' : 'All Segments')}{' '}
                                    ({grp.items.length})
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="space-y-2.5">
                              {grp.items.map((rule) => {
                                const ruleSeg = rule.segmentId ? segmentById.get(rule.segmentId) : null;
                                const RuleSegIcon = ruleSeg ? SEGMENT_ICON_MAP[ruleSeg.icon] || Layers : Layers;
                                const isPenExpanded = expandedPenaltyRuleIds.has(rule.id);

                                return (
                                  <div
                                    key={`${grp.key}__${rule.id}`}
                                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2.5"
                                    style={ruleSeg?.color ? { borderInlineStartWidth: '4px', borderInlineStartColor: ruleSeg.color } : undefined}
                                  >
                                    <div className="flex flex-wrap items-end justify-between gap-2">
                                      <div className="flex flex-wrap items-end gap-2">
                                        <div>
                                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'المنطقة' : 'Zone'}</label>
                                          <select
                                            disabled={!canConfigureCommissions}
                                            value={rule.zoneClass}
                                            onChange={(e) => updateRule(rule.id, { zoneClass: e.target.value })}
                                            className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold"
                                          >
                                            <option value="A">A</option>
                                            <option value="B">B</option>
                                          </select>
                                        </div>

                                        <div>
                                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5 flex items-center gap-1">
                                            <RuleSegIcon className="w-3 h-3" style={{ color: ruleSeg?.color || '#64748b' }} />
                                            <span>{isAr ? 'فئة العميل' : 'Client Segment'}</span>
                                          </label>
                                          <select
                                            disabled={!canConfigureCommissions}
                                            value={rule.segmentId}
                                            onChange={(e) => updateRule(rule.id, { segmentId: e.target.value })}
                                            className="min-w-[140px] px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                          >
                                            <option value="">{isAr ? 'كل الفئات' : 'All Segments'}</option>
                                            {segments.map((s) => (
                                              <option key={s.id} value={s.id}>
                                                {isAr ? s.nameAr || s.nameEn : s.nameEn || s.nameAr}
                                              </option>
                                            ))}
                                          </select>
                                        </div>

                                        <div>
                                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'حالة العميل' : 'Client Status'}</label>
                                          <select
                                            disabled={!canConfigureCommissions}
                                            value={rule.clientStatus}
                                            onChange={(e) => updateRule(rule.id, { clientStatus: e.target.value })}
                                            className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                          >
                                            {CLIENT_STATUS_MODIFIERS.map((m) => (
                                              <option key={m.id} value={m.id}>
                                                {isAr ? m.labelAr : m.labelEn}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </div>

                                      {canConfigureCommissions && (
                                        <button
                                          type="button"
                                          onClick={() => patchSc((curr) => ({ ...curr, rules: curr.rules.filter((r) => r.id !== rule.id) }))}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                          title={isAr ? 'حذف القاعدة' : 'Delete rule'}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>

                                    <div className="space-y-1">
                                      <div className="text-[10px] font-bold text-slate-500">
                                        {isAr
                                          ? `تصنيفات المنتجات (${rule.categoryIds.length === 0 ? 'الكل' : rule.categoryIds.length})`
                                          : `Product Categories (${rule.categoryIds.length === 0 ? 'All' : rule.categoryIds.length})`}
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {categories.map((cat) => {
                                          const selected = rule.categoryIds.includes(cat.id);
                                          return (
                                            <button
                                              key={cat.id}
                                              type="button"
                                              disabled={!canConfigureCommissions}
                                              onClick={() => toggleRuleCategory(rule.id, cat.id)}
                                              className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold transition cursor-pointer disabled:opacity-60 ${
                                                selected
                                                  ? 'bg-slate-900 text-white border-slate-900'
                                                  : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                                              }`}
                                            >
                                              {isAr ? cat.nameAr || cat.nameEn || cat.id : cat.nameEn || cat.nameAr || cat.id}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'المعيار' : 'Metric'}</label>
                                        <select
                                          disabled={!canConfigureCommissions}
                                          value={rule.metric}
                                          onChange={(e) => updateRule(rule.id, { metric: e.target.value })}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold"
                                        >
                                          <option value="QTY">QTY</option>
                                          <option value="VALUE">VALUE</option>
                                        </select>
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'التارجت' : 'Target'}</label>
                                        <HrNumberInput
                                          min="0"
                                          disabled={!canConfigureCommissions}
                                          value={rule.target}
                                          onChange={(e) => updateRule(rule.id, { target: Math.max(0, Number(e.target.value) || 0) })}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-end"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'نسبة 1 (%)' : 'Rate 1 (%)'}</label>
                                        <HrNumberInput
                                          step="0.05"
                                          min="0"
                                          disabled={!canConfigureCommissions}
                                          value={Number(((rule.rate1 || 0) * 100).toFixed(4))}
                                          onChange={(e) => updateRule(rule.id, { rate1: Math.max(0, Number(e.target.value) || 0) / 100 })}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-end"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'نسبة 2 (%)' : 'Rate 2 (%)'}</label>
                                        <HrNumberInput
                                          step="0.05"
                                          min="0"
                                          disabled={!canConfigureCommissions}
                                          value={Number(((rule.rate2 ?? rule.rate1 ?? 0) * 100).toFixed(4))}
                                          onChange={(e) => updateRule(rule.id, { rate2: Math.max(0, Number(e.target.value) || 0) / 100 })}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-end"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'عتبة الحافز (%)' : 'Boost At (%)'}</label>
                                        <HrNumberInput
                                          step="1"
                                          min="0"
                                          disabled={!canConfigureCommissions}
                                          placeholder="—"
                                          value={rule.overAchieveThreshold !== null ? Number((rule.overAchieveThreshold * 100).toFixed(2)) : ''}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            updateRule(rule.id, {
                                              overAchieveThreshold: raw === '' ? null : Math.max(0, Number(raw) || 0) / 100,
                                            });
                                          }}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-end"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">{isAr ? 'نسبة الحافز (%)' : 'Boost Rate (%)'}</label>
                                        <HrNumberInput
                                          step="0.05"
                                          min="0"
                                          disabled={!canConfigureCommissions}
                                          placeholder="—"
                                          value={rule.overAchieveRate !== null ? Number((rule.overAchieveRate * 100).toFixed(4)) : ''}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            updateRule(rule.id, {
                                              overAchieveRate: raw === '' ? null : Math.max(0, Number(raw) || 0) / 100,
                                            });
                                          }}
                                          className="w-full px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-end"
                                        />
                                      </div>
                                    </div>

                                    <div className="pt-1 border-t border-slate-200/80">
                                      <button
                                        type="button"
                                        onClick={() => toggleRulePenalties(rule.id)}
                                        className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 hover:text-slate-900 cursor-pointer"
                                      >
                                        {isPenExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                        <span>
                                          {isAr
                                            ? `شرائح خصم التقصير (${(rule.penaltyTiers || []).length})`
                                            : `Penalty Tiers (${(rule.penaltyTiers || []).length})`}
                                        </span>
                                      </button>

                                      {isPenExpanded && (
                                        <div className="mt-2 space-y-1.5">
                                          {(rule.penaltyTiers || []).map((tier, tIdx) => (
                                            <div key={tier.id || tIdx} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                              <span className="text-slate-500 font-bold">{isAr ? 'من %' : 'Min %'}</span>
                                              <HrNumberInput
                                                min="0"
                                                max="300"
                                                disabled={!canConfigureCommissions}
                                                value={Number(((tier.minPct || 0) * 100).toFixed(2))}
                                                onChange={(e) =>
                                                  updateRule(rule.id, (r) => ({
                                                    ...r,
                                                    penaltyTiers: r.penaltyTiers.map((pt, i) =>
                                                      i === tIdx ? { ...pt, minPct: Math.max(0, Number(e.target.value) || 0) / 100 } : pt
                                                    ),
                                                  }))
                                                }
                                                className="w-16 px-1.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-end"
                                              />
                                              <span className="text-slate-500 font-bold">{isAr ? 'إلى %' : 'Max %'}</span>
                                              <HrNumberInput
                                                min="0"
                                                max="300"
                                                disabled={!canConfigureCommissions}
                                                value={Number(((tier.maxPct || 0) * 100).toFixed(2))}
                                                onChange={(e) =>
                                                  updateRule(rule.id, (r) => ({
                                                    ...r,
                                                    penaltyTiers: r.penaltyTiers.map((pt, i) =>
                                                      i === tIdx ? { ...pt, maxPct: Math.max(0, Number(e.target.value) || 0) / 100 } : pt
                                                    ),
                                                  }))
                                                }
                                                className="w-16 px-1.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-end"
                                              />
                                              <select
                                                disabled={!canConfigureCommissions}
                                                value={tier.mode}
                                                onChange={(e) =>
                                                  updateRule(rule.id, (r) => ({
                                                    ...r,
                                                    penaltyTiers: r.penaltyTiers.map((pt, i) =>
                                                      i === tIdx ? { ...pt, mode: e.target.value } : pt
                                                    ),
                                                  }))
                                                }
                                                className="px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold"
                                              >
                                                {PENALTY_MODES.map((m) => (
                                                  <option key={m.id} value={m.id}>{isAr ? m.labelAr : m.labelEn}</option>
                                                ))}
                                              </select>
                                              <HrNumberInput
                                                step="0.005"
                                                min="0"
                                                disabled={!canConfigureCommissions}
                                                value={
                                                  tier.mode === 'pct_of_achieved'
                                                    ? Number(((tier.value || 0) * 100).toFixed(4))
                                                    : tier.value
                                                }
                                                onChange={(e) => {
                                                  const v = Math.max(0, Number(e.target.value) || 0);
                                                  updateRule(rule.id, (r) => ({
                                                    ...r,
                                                    penaltyTiers: r.penaltyTiers.map((pt, i) =>
                                                      i === tIdx
                                                        ? { ...pt, value: tier.mode === 'pct_of_achieved' ? v / 100 : v }
                                                        : pt
                                                    ),
                                                  }));
                                                }}
                                                className="w-20 px-1.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-end"
                                              />
                                              <span className="text-[10px] text-slate-500 font-bold">
                                                {tier.mode === 'pct_of_achieved' ? '%' : 'EGP'}
                                              </span>
                                              {canConfigureCommissions && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    updateRule(rule.id, (r) => ({
                                                      ...r,
                                                      penaltyTiers: r.penaltyTiers.filter((_, i) => i !== tIdx),
                                                    }))
                                                  }
                                                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>
                                              )}
                                            </div>
                                          ))}
                                          {canConfigureCommissions && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateRule(rule.id, (r) => ({
                                                  ...r,
                                                  penaltyTiers: [
                                                    ...(r.penaltyTiers || []),
                                                    { id: `pt_${Date.now().toString(36)}`, minPct: 0, maxPct: 0.7, mode: 'pct_of_achieved', value: 0.015 },
                                                  ],
                                                }))
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                            >
                                              <Plus className="w-3 h-3" />
                                              <span>{isAr ? 'إضافة شريحة خصم' : 'Add Penalty Tier'}</span>
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <ZonesEditor
                  isAr={isAr}
                  zones={selectedSalesPeriod.zones || []}
                  clients={clients}
                  canConfigure={canConfigureCommissions}
                  onToggleZone={(name, cls) => toggleZoneInPeriod(patchSalesPeriod, name, cls)}
                  onAddZone={(name, zoneClass) =>
                    patchSalesPeriod((p) => ({ ...p, zones: [...(p.zones || []), { name, zoneClass }] }))
                  }
                  onRemoveCustomZone={(name) =>
                    patchSalesPeriod((p) => ({
                      ...p,
                      zones: (p.zones || []).filter((z) => normScorecardText(z?.name || '') !== normScorecardText(name)),
                    }))
                  }
                />
              </div>
            );
          })()}

          {/* ===================================================================== */}
          {/* SUBTAB 3: LOADING WORKERS COMMISSION (`عمال تحميل`)                    */}
          {/* ===================================================================== */}
          {subTab === 'loading' && view === 'overview' && (
            <div className="space-y-4">
              {loadingReport.missingWeightTrips.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-dashed border-amber-400 text-amber-950 text-xs space-y-1">
                  <div className="flex items-center gap-2 font-black">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {isAr
                        ? `تنبيه: ${loadingReport.missingWeightTrips.length} رحلة منصرفة تحتوي على أصناف بدون وزن كرتونة (largeUnitWeightKg)`
                        : `Warning: ${loadingReport.missingWeightTrips.length} dispatched trip(s) contain SKUs missing carton weight (largeUnitWeightKg)`}
                    </span>
                  </div>
                  <div className="text-[11px] text-amber-900">
                    {loadingReport.missingWeightTrips.slice(0, 5).map((t) => (
                      <span key={t.tripId} className="inline-block me-3 font-mono">
                        #{t.loadingOrderNumber} ({t.missingSkus.join(', ')})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {loadingReport.unlinkedWorkerTrips.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-dashed border-rose-300 text-rose-900 text-xs flex items-center gap-2 font-bold">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>
                    {isAr
                      ? `يوجد عمال غير مرتبطين بملف موظف في ${loadingReport.unlinkedWorkerTrips.length} رحلة — لن يمكن ترحيلهم للرواتب قبل الربط.`
                      : `${loadingReport.unlinkedWorkerTrips.length} trip(s) contain crew members not linked to an HR employee record.`}
                  </span>
                </div>
              )}

              {/* KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] font-bold text-slate-500">
                    {isAr ? 'الوزن المحمّل (منصرف)' : 'Loaded Weight (Dispatched)'}
                  </div>
                  <div className="text-lg font-black font-mono text-slate-900 mt-1">
                    {loadingReport.totals.totalWeightTon.toLocaleString('en-US', { maximumFractionDigits: 2 })}{' '}
                    <span className="text-xs font-bold text-slate-500">{isAr ? 'طن' : 'Ton'}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                    {loadingReport.totals.totalWeightKg.toLocaleString('en-US')} {isAr ? 'كجم' : 'kg'}
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] font-bold text-slate-500">
                    {isAr ? 'عدد الرحلات المنصرفة' : 'Dispatched Trips'}
                  </div>
                  <div className="text-lg font-black font-mono text-slate-900 mt-1">
                    {loadingReport.totals.tripCount}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {isAr ? 'الحالة: منصرف / مرتجع' : 'Status: dispatched / returned'}
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-teal-200 bg-teal-50/60">
                  <div className="text-[11px] font-bold text-teal-800">
                    {isAr ? 'وعاء التحميل (أساسي)' : 'Loading Pool (Base)'}
                  </div>
                  <div className="text-lg font-black font-mono text-teal-950 mt-1">
                    {fmtMoney(loadingReport.totals.loadingPoolTotal)}
                  </div>
                  <div className="text-[10px] font-mono text-teal-700 mt-0.5">
                    {loadingReport.activePeriod.loadingRatePerKg} / kg
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/60">
                  <div className="text-[11px] font-bold text-indigo-800">
                    {isAr ? 'وعاء التنزيل (أساسي)' : 'Offloading Pool (Base)'}
                  </div>
                  <div className="text-lg font-black font-mono text-indigo-950 mt-1">
                    {fmtMoney(loadingReport.totals.offloadingPoolTotal)}
                  </div>
                  <div className="text-[10px] font-mono text-indigo-700 mt-0.5">
                    {loadingReport.activePeriod.offloadingRatePerKg} / kg
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-slate-900 bg-slate-900 text-white col-span-2 sm:col-span-1">
                  <div className="text-[11px] font-bold text-slate-300">
                    {isAr ? 'الإجمالي المستحق للصرف' : 'Total Payout'}
                  </div>
                  <div className="text-lg font-black font-mono mt-1">
                    {fmtMoney(loadingReport.totals.totalCommission)}
                  </div>
                  <div className="text-[10px] text-slate-300 mt-0.5">
                    {isAr
                      ? `${loadingReport.totals.dedicatedCount} أساسي · ${loadingReport.totals.helperCount} مساعد`
                      : `${loadingReport.totals.dedicatedCount} core · ${loadingReport.totals.helperCount} helper`}
                  </div>
                </div>
              </div>

              {/* Filter & Push Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-bold">
                  {[
                    { id: 'all', ar: 'الكل', en: 'All' },
                    { id: 'dedicated', ar: 'عمال التحميل الأساسيين (1×)', en: 'Dedicated (1×)' },
                    { id: 'helper', ar: 'مساعدين من أقسام أخرى', en: 'Helpers' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLoadingRoleFilter(opt.id)}
                      className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                        loadingRoleFilter === opt.id
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? opt.ar : opt.en}
                    </button>
                  ))}
                </div>

                {canManageCommissions && (
                  <button
                    type="button"
                    disabled={
                      pushingKey === 'loading_all' ||
                      loadingReport.workerRows.filter(
                        (r) => r.isLinkedEmployee && !r.isExcludedFromPayroll && r.totalCommission > 0
                      ).length === 0
                    }
                    onClick={() =>
                      handlePushEntries(
                        loadingReport.workerRows.filter((r) => !r.isExcludedFromPayroll),
                        'loading',
                        'loading_all'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {pushingKey === 'loading_all'
                        ? isAr ? 'جارٍ الترحيل...' : 'Pushing...'
                        : isAr ? 'ترحيل الكل للرواتب' : 'Push All to Payroll'}
                    </span>
                  </button>
                )}
              </div>

              {/* Worker Summary Table */}
              {filteredLoadingWorkers.length === 0 ? (
                <HairlineEmptyState
                  icon={Boxes}
                  title={isAr ? 'لا توجد عمولات تحميل لهذا الشهر' : 'No loading commissions for this month'}
                  subtitle={
                    isAr
                      ? 'تظهر هنا الرحلات المنصرفة (dispatched / returned) المسجل عليها عمال تحميل أو تفريغ.'
                      : 'Dispatched/returned trips with assigned loading or offloading crews appear here.'
                  }
                />
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'العامل / الموظف' : 'Worker'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'الفئة' : 'Type'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'رحلات (تحميل/تنزيل)' : 'Trips (L/O)'}</th>
                        <th className="py-2.5 px-2 text-end">{isAr ? 'عمولة التحميل' : 'Loading'}</th>
                        <th className="py-2.5 px-2 text-end">{isAr ? 'عمولة التنزيل' : 'Offloading'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'المعامل' : 'Mult.'}</th>
                        <th className="py-2.5 px-3 text-end">{isAr ? 'الإجمالي المستحق' : 'Final Payout'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'الرواتب' : 'Payroll'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredLoadingWorkers.map((row) => {
                        const isExpanded = expandedLoadingWorkerKey === row.key;
                        const pushedAdj = row.employeeId ? pushedMaps.loading.get(row.employeeId) : null;
                        const multText =
                          row.appliedMultiplier !== null && row.appliedMultiplier !== undefined
                            ? `×${row.appliedMultiplier}`
                            : (row.multipliers || []).map((m) => `×${m}`).join(' / ');
                        return (
                          <React.Fragment key={row.key}>
                            <tr className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedLoadingWorkerKey((prev) => (prev === row.key ? '' : row.key))
                                  }
                                  className="flex items-center gap-2 text-start cursor-pointer group"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  )}
                                  <div>
                                    <div className="font-bold text-slate-900 group-hover:text-teal-700">
                                      {isAr ? row.nameAr : row.nameEn}
                                    </div>
                                    <div className="text-[10px] font-mono text-slate-500">
                                      {row.employeeCode || (row.isLinkedEmployee ? row.employeeId : (isAr ? 'غير مرتبط' : 'Unlinked'))}
                                    </div>
                                  </div>
                                </button>
                              </td>
                              <td className="py-2.5 px-2 text-center text-[11px] font-bold">
                                <span className={row.isDedicated ? 'text-teal-800' : 'text-amber-800'}>
                                  {row.isDedicated
                                    ? (isAr ? 'أساسي' : 'Core')
                                    : (isAr ? 'مساعد' : 'Helper')}
                                </span>
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono text-slate-700">
                                {row.loadingTripsCount} / {row.offloadingTripsCount}
                              </td>
                              <td className="py-2.5 px-2 text-end font-mono text-slate-800">
                                {fmtMoney(row.loadingTotalRaw)}
                              </td>
                              <td className="py-2.5 px-2 text-end font-mono text-slate-800">
                                {fmtMoney(row.offloadingTotalRaw)}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-700">
                                {multText || '×1'}
                              </td>
                              <td className="py-2.5 px-3 text-end">
                                <div className="font-mono font-black text-slate-900">
                                  {fmtMoney(row.totalCommission)}
                                </div>
                                {Math.abs(row.totalCommission - row.subtotalRaw) > 0.01 && (
                                  <div className="text-[10px] font-mono text-slate-400">
                                    {isAr ? `أساسي ${fmtMoney(row.subtotalRaw)}` : `base ${fmtMoney(row.subtotalRaw)}`}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center">
                                {pushedAdj ? (
                                  <span
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700"
                                    title={pushedAdj.id}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>{fmtMoney(pushedAdj.value)}</span>
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReportPrintState({ mode: 'loading_emp', employeeRow: row })
                                    }
                                    title={isAr ? 'طباعة كشف العامل' : 'Print worker statement'}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyVoucherMemo(row)}
                                    title={isAr ? 'نسخ بيان الصرف' : 'Copy voucher memo'}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                  >
                                    {copiedKey === row.key ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {canManageCommissions &&
                                    row.isLinkedEmployee &&
                                    !row.isExcludedFromPayroll &&
                                    row.totalCommission > 0 && (
                                      <button
                                        type="button"
                                        disabled={pushingKey === row.key}
                                        onClick={() => handlePushEntries([row], 'loading', row.key)}
                                        title={isAr ? 'ترحيل للرواتب' : 'Push to payroll'}
                                        className="p-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white cursor-pointer"
                                      >
                                        <Send className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                </div>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr>
                                <td colSpan={9} className="bg-slate-50/80 p-3">
                                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                                    <table className="w-full text-[11px]">
                                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                                        <tr>
                                          <th className="py-1.5 px-2 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                                          <th className="py-1.5 px-2 text-start">{isAr ? '# إذن الصرف' : 'Dispatch #'}</th>
                                          <th className="py-1.5 px-2 text-start">{isAr ? 'السيارة / السائق' : 'Vehicle / Driver'}</th>
                                          <th className="py-1.5 px-2 text-center">{isAr ? 'الدور' : 'Role'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'الحمولة (كجم)' : 'Weight (kg)'}</th>
                                          <th className="py-1.5 px-2 text-center">{isAr ? 'نسبة المجهود' : 'Effort %'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'الأساسي' : 'Base'}</th>
                                          <th className="py-1.5 px-2 text-center">{isAr ? 'المعامل' : 'Mult.'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'الصافي' : 'Share'}</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {row.trips.map((t, idx) => (
                                          <tr key={`${t.tripId}_${t.role}_${idx}`}>
                                            <td className="py-1.5 px-2 font-mono">{t.date}</td>
                                            <td className="py-1.5 px-2 font-mono">
                                              <CopyableCode code={t.loadingOrderNumber} />
                                            </td>
                                            <td className="py-1.5 px-2">
                                              {t.vehicleName || '—'}
                                              {t.driverName ? ` — ${t.driverName}` : ''}
                                            </td>
                                            <td className="py-1.5 px-2 text-center font-bold">
                                              {t.role === 'loading'
                                                ? (isAr ? 'تحميل' : 'Loading')
                                                : (isAr ? 'تنزيل / مرافقة' : 'Offloading')}
                                            </td>
                                            <td className="py-1.5 px-2 text-end font-mono">
                                              {t.tripWeightKg.toLocaleString('en-US')}
                                            </td>
                                            <td className="py-1.5 px-2 text-center font-mono">
                                              {t.effortPct}%
                                            </td>
                                            <td className="py-1.5 px-2 text-end font-mono text-slate-600">
                                              {fmtMoney(t.rawShare)}
                                            </td>
                                            <td className="py-1.5 px-2 text-center font-mono">
                                              ×{t.multiplier}
                                            </td>
                                            <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-900">
                                              {fmtMoney(t.finalShare)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Dispatched Trips Reference Table */}
              {loadingReport.tripLines.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h3 className="text-xs font-black text-slate-800">
                    {isAr
                      ? `سجل الرحلات المنصرفة (${loadingReport.tripLines.length})`
                      : `Dispatched Trips (${loadingReport.tripLines.length})`}
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                        <tr>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? '# إذن الصرف' : 'Dispatch #'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'السيارة / السائق' : 'Vehicle / Driver'}</th>
                          <th className="py-2 px-2.5 text-end">{isAr ? 'الوزن (كجم)' : 'Weight (kg)'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'عمال التحميل' : 'Loading Crew'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'عمال التنزيل' : 'Offloading Crew'}</th>
                          <th className="py-2 px-2.5 text-end">{isAr ? 'وعاء التحميل' : 'Load Pool'}</th>
                          <th className="py-2 px-2.5 text-end">{isAr ? 'وعاء التنزيل' : 'Offload Pool'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {loadingReport.tripLines.map((tr) => (
                          <tr key={tr.tripId} className={tr.hasMissingWeight ? 'bg-amber-50/40' : ''}>
                            <td className="py-1.5 px-2.5 font-mono">{tr.date}</td>
                            <td className="py-1.5 px-2.5 font-mono font-bold">
                              {tr.loadingOrderNumber}
                              {tr.hasMissingWeight && (
                                <AlertTriangle
                                  className="inline w-3.5 h-3.5 text-amber-600 ms-1"
                                  title={tr.missingSkus.join(', ')}
                                />
                              )}
                            </td>
                            <td className="py-1.5 px-2.5">
                              {tr.vehicleName || '—'}
                              {tr.driverName ? ` — ${tr.driverName}` : ''}
                            </td>
                            <td className="py-1.5 px-2.5 text-end font-mono font-bold">
                              {tr.tripWeightKg.toLocaleString('en-US')}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700">
                              {tr.loadingWorkers.length > 0
                                ? tr.loadingWorkers.map((w) => `${w.name} (${w.effortPct}%)`).join('، ')
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700">
                              {tr.offloadingWorkers.length > 0
                                ? tr.offloadingWorkers.map((w) => `${w.name} (${w.effortPct}%)`).join('، ')
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-end font-mono">{fmtMoney(tr.loadingPool)}</td>
                            <td className="py-1.5 px-2.5 text-end font-mono">{fmtMoney(tr.offloadingPool)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {subTab === 'loading' && view === 'settings' && selectedLoadingPeriod && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {isAr ? 'إعدادات عمولات عمال التحميل والتعتيق' : 'Loading Workers Commission Settings'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isAr
                      ? 'تُحتسب على الوزن الإجمالي المحمّل (الكميات المقفلة + الزيادات) للرحلات المنصرفة فقط، مع توزيع الحصص حسب نسب المجهود.'
                      : 'Calculated on total loaded weight (locked + extras) for dispatched trips only, split by crew effort %.'}
                  </p>
                </div>
                {canConfigureCommissions && (
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={() => handleSaveSettings('عمولات التحميل والتعتيق', 'Loading Commissions')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {savingConfig
                        ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                        : isAr ? 'حفظ الإعدادات' : 'Save Settings'}
                    </span>
                  </button>
                )}
              </div>

              <PolicyPeriodsBar
                isAr={isAr}
                title={isAr ? 'فترات السياسة:' : 'Policy Periods:'}
                addLabel={isAr ? 'إضافة فترة تحميل' : 'Add Loading Period'}
                periods={loadingPeriods}
                selectedPeriod={selectedLoadingPeriod}
                onSelectPeriod={setSelectedLoadingPeriodId}
                onAddPeriod={() =>
                  setPeriodModal({
                    scope: 'loading',
                    effectiveFrom: getTodayIsoDate(),
                    note: '',
                    error: '',
                  })
                }
                onDeletePeriod={() => handleDeletePeriod('loading')}
                canConfigure={canConfigureCommissions}
              />

              {/* Rates & Rounding */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <h4 className="text-xs font-black text-slate-900">
                  {isAr ? 'معدلات الاحتساب والتقريب' : 'Rates & Rounding'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'فئة التحميل (ج.م / كجم)' : 'Loading Rate (EGP / kg)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="0.001"
                      min="0"
                      placeholder="0.010"
                      value={selectedLoadingPeriod.loadingRatePerKg}
                      onValueChange={(val) =>
                        patchLoadingPeriod({
                          loadingRatePerKg: val === '' ? 0 : Math.max(0, Number(val) || 0),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                    <div className="text-[10px] font-mono text-slate-500 mt-1">
                      = {((Number(selectedLoadingPeriod.loadingRatePerKg) || 0) * 1000).toLocaleString('en-US')}{' '}
                      {isAr ? 'ج.م / طن' : 'EGP / ton'}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'فئة التنزيل / المرافقة (ج.م / كجم)' : 'Offloading Rate (EGP / kg)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="0.001"
                      min="0"
                      placeholder="0.005"
                      value={selectedLoadingPeriod.offloadingRatePerKg}
                      onValueChange={(val) =>
                        patchLoadingPeriod({
                          offloadingRatePerKg: val === '' ? 0 : Math.max(0, Number(val) || 0),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                    <div className="text-[10px] font-mono text-slate-500 mt-1">
                      = {((Number(selectedLoadingPeriod.offloadingRatePerKg) || 0) * 1000).toLocaleString('en-US')}{' '}
                      {isAr ? 'ج.م / طن' : 'EGP / ton'}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'معامل المساعدين (غير الأساسيين)' : 'Helper Multiplier (non-core)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="0.5"
                      min="0"
                      placeholder="3"
                      value={selectedLoadingPeriod.nonCoreMultiplier}
                      onValueChange={(val) =>
                        patchLoadingPeriod({
                          nonCoreMultiplier: val === '' ? 1 : Math.max(0, Number(val) || 0),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                    <div className="text-[10px] text-slate-500 mt-1">
                      {isAr ? 'يُطبَّق على العاملين من خارج القسم/الفئة الأساسية' : 'Applied to staff outside core department/category'}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'تقريب الإجمالي الشهري' : 'Monthly Rounding'}
                    </label>
                    <select
                      disabled={!canConfigureCommissions}
                      value={selectedLoadingPeriod.roundingMode || 'ceil_int'}
                      onChange={(e) => patchLoadingPeriod({ roundingMode: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white disabled:opacity-60"
                    >
                      <option value="ceil_int">
                        {isAr ? 'تقريب لأعلى جنيه صحيح (ROUNDUP)' : 'Round up to whole EGP (ROUNDUP)'}
                      </option>
                      <option value="round2">
                        {isAr ? 'دقيق (رقمين عشريين)' : 'Exact (2 decimals)'}
                      </option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Dedicated Loading Workers Criteria */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-teal-700" />
                      <span>
                        {isAr
                          ? 'تحديد عمال التحميل الأساسيين (تلقائياً من ملفات الموظفين — معامل 1×)'
                          : 'Dedicated Loading Workers Rule (auto-derived from profiles — 1×)'}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {isAr
                        ? 'أي موظف ينتمي للأقسام المحددة والفئة المختارة يُعامل كعامل تحميل أساسي (1×)، وباقي الموظفين يحصلون على معامل المساعدين.'
                        : 'Employees matching both the selected department(s) and collar category get 1×; all others receive the helper multiplier.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDedicatedPreview((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <span>
                      {isAr
                        ? `المطابقون حالياً: ${matchedDedicatedEmployees.length}`
                        : `Currently matching: ${matchedDedicatedEmployees.length}`}
                    </span>
                    {showDedicatedPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                      {isAr ? 'الأقسام الأساسية' : 'Dedicated Department(s)'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {departments.map((dept) => {
                        const activeIds = selectedLoadingPeriod.dedicatedDepartmentIds || [];
                        const isChecked = activeIds.includes(dept.id);
                        return (
                          <label
                            key={dept.id}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                              isChecked
                                ? 'bg-teal-50 border-teal-500 text-teal-900'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                            } ${!canConfigureCommissions ? 'opacity-60 cursor-not-allowed' : ''}`}
                          >
                            <input
                              type="checkbox"
                              disabled={!canConfigureCommissions}
                              checked={isChecked}
                              onChange={() => {
                                patchLoadingPeriod((p) => {
                                  const curr = Array.isArray(p.dedicatedDepartmentIds)
                                    ? p.dedicatedDepartmentIds
                                    : [];
                                  const exists = curr.includes(dept.id);
                                  if (exists && curr.length <= 1) return p; // keep at least one
                                  return {
                                    ...p,
                                    dedicatedDepartmentIds: exists
                                      ? curr.filter((x) => x !== dept.id)
                                      : [...curr, dept.id],
                                  };
                                });
                              }}
                              className="accent-teal-700"
                            />
                            <span>{isAr ? (dept.nameAr || dept.nameEn) : (dept.nameEn || dept.nameAr)}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                      {isAr ? 'فئة الموظفين (Collar)' : 'Employee Category'}
                    </label>
                    <select
                      disabled={!canConfigureCommissions}
                      value={selectedLoadingPeriod.dedicatedCategory || 'basic'}
                      onChange={(e) => patchLoadingPeriod({ dedicatedCategory: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white disabled:opacity-60"
                    >
                      <option value="basic">
                        {isAr ? 'عمال — Blue Collar (WOR)' : 'Blue Collar (WOR / basic)'}
                      </option>
                      <option value="pro">
                        {isAr ? 'موظفون — White Collar (EMP)' : 'White Collar (EMP / pro)'}
                      </option>
                      <option value="all">
                        {isAr ? 'الجميع داخل القسم' : 'All in department'}
                      </option>
                    </select>
                  </div>
                </div>

                {showDedicatedPreview && (
                  <div className="pt-2 border-t border-slate-100">
                    {matchedDedicatedEmployees.length === 0 ? (
                      <div className="text-xs text-slate-500">
                        {isAr ? 'لا يوجد موظفون نشطون يطابقون هذه المعايير حالياً.' : 'No active employees match this criteria yet.'}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {matchedDedicatedEmployees.map((emp) => (
                          <span
                            key={emp.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-800"
                          >
                            <span className="font-mono text-[10px] text-slate-500">{emp.employeeCode || emp.id}</span>
                            <span>{isAr ? (emp.nameAr || emp.nameEn) : (emp.nameEn || emp.nameAr)}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===================================================================== */}
          {/* SUBTAB 4: PRODUCTION QUALITY COMMISSION (`جودة`)                         */}
          {/* ===================================================================== */}
          {subTab === 'quality' && view === 'overview' && (
            <div className="space-y-4">
              {/* Daily Quality Count Entry Bar */}
              {(canManageCommissions || canConfigureCommissions) && (
                <form
                  onSubmit={handleSaveQualityDailyLog}
                  className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/40 flex flex-wrap items-end gap-3"
                >
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'التاريخ *' : 'Date *'}
                    </label>
                    <input
                      type="date"
                      required
                      value={qualityLogDate}
                      onChange={(e) => setQualityLogDate(e.target.value)}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                    />
                  </div>
                  <div className="w-40">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'عدد عبوات الجودة *' : 'Quality Units *'}
                    </label>
                    <HrNumberInput
                      min="0"
                      step="1"
                      placeholder={isAr ? 'مثال: 34' : 'e.g. 34'}
                      value={qualityLogCount}
                      onValueChange={(val) => setQualityLogCount(val)}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                    />
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'ملاحظات (اختياري)' : 'Notes (optional)'}
                    </label>
                    <input
                      type="text"
                      value={qualityLogNotes}
                      onChange={(e) => setQualityLogNotes(e.target.value)}
                      placeholder={isAr ? 'ملاحظة اليوم...' : 'Daily note...'}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingQualityLog || qualityLogCount === ''}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer h-[34px]"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingQualityLog ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ عدد اليوم' : 'Save Daily Count')}</span>
                  </button>
                </form>
              )}

              {/* KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'أيام مسجلة' : 'Logged Days'}</div>
                  <div className="text-lg font-black font-mono text-slate-900 mt-1">{qualityReport.totals.daysLogged}</div>
                </div>
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] font-bold text-slate-500">{isAr ? 'إجمالي عبوات الجودة' : 'Total Quality Units'}</div>
                  <div className="text-lg font-black font-mono text-slate-900 mt-1">
                    {qualityReport.totals.totalUnits.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                    {qualityReport.activePeriod.ratePerUnit} {isAr ? 'ج.م / عبوة' : 'EGP / unit'}
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-teal-200 bg-teal-50/60">
                  <div className="text-[11px] font-bold text-teal-800">{isAr ? 'وعاء الجودة الإجمالي' : 'Total Pool'}</div>
                  <div className="text-lg font-black font-mono text-teal-950 mt-1">
                    {fmtMoney(qualityReport.totals.totalPool)}
                  </div>
                  <div className="text-[10px] font-mono text-teal-700 mt-0.5">
                    {Math.round(qualityReport.activePeriod.qcPoolPct * 100)}% / {Math.round(qualityReport.activePeriod.productionPoolPct * 100)}%
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/60">
                  <div className="text-[11px] font-bold text-emerald-800">{isAr ? 'العمال المستحقون' : 'Eligible Workers'}</div>
                  <div className="text-lg font-black font-mono text-emerald-950 mt-1">
                    {qualityReport.totals.workerCount}
                  </div>
                  <div className="text-[10px] text-emerald-700 mt-0.5">
                    {isAr ? `${qualityReport.totals.qcWorkerCount} مسئول جودة` : `${qualityReport.totals.qcWorkerCount} QC inspectors`}
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl border border-slate-900 bg-slate-900 text-white col-span-2 sm:col-span-1">
                  <div className="text-[11px] font-bold text-slate-300">{isAr ? 'الإجمالي المستحق للصرف' : 'Total Payout'}</div>
                  <div className="text-lg font-black font-mono mt-1">
                    {fmtMoney(qualityReport.totals.totalCommission)}
                  </div>
                  <div className="text-[10px] text-slate-300 mt-0.5">
                    {qualityReport.activePeriod.roundingMode === 'ceil_int'
                      ? (isAr ? 'تقريب لأعلى جنيه' : 'ROUNDUP whole EGP')
                      : (isAr ? 'دقيق (رقمين)' : 'Exact 2 decimals')}
                  </div>
                </div>
              </div>

              {/* Push All Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  {isAr
                    ? 'يُستبعد الغياب، نصف اليوم، والإجازات المعتمدة. تُوزّع حصة 70% على مسئولي الجودة حسب نسبة المساهمة في الإنتاج اليومي.'
                    : 'Excludes absence, half-day, and approved leaves. 70% QC pool is weighted by daily produced quantity contribution.'}
                </p>
                {canManageCommissions && (
                  <button
                    type="button"
                    disabled={
                      pushingKey === 'quality_all' ||
                      qualityReport.workerRows.filter((r) => r.totalCommission > 0).length === 0
                    }
                    onClick={() => handlePushEntries(qualityReport.workerRows, 'quality', 'quality_all')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {pushingKey === 'quality_all'
                        ? isAr ? 'جارٍ الترحيل...' : 'Pushing...'
                        : isAr ? 'ترحيل الكل للرواتب' : 'Push All to Payroll'}
                    </span>
                  </button>
                )}
              </div>

              {/* Worker Summary Table */}
              {qualityReport.workerRows.length === 0 ? (
                <HairlineEmptyState
                  icon={ShieldCheck}
                  title={isAr ? 'لا توجد عمولات جودة لهذا الشهر' : 'No quality commissions for this month'}
                  subtitle={
                    isAr
                      ? 'سجّل عدد عبوات الجودة اليومية بالأعلى ليتم التوزيع تلقائياً على عمال الإنتاج الحاضرين.'
                      : 'Enter daily quality unit counts above to distribute automatically across present production workers.'
                  }
                />
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <tr>
                        <th className="py-2.5 px-3 text-start">{isAr ? 'العامل / الموظف' : 'Worker'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'أيام (جودة / إنتاج)' : 'Days (QC / Prod)'}</th>
                        <th className="py-2.5 px-2 text-end">{isAr ? 'كمية مساهمة الجودة' : 'QC Qty'}</th>
                        <th className="py-2.5 px-2 text-end">{isAr ? 'حصة الجودة' : 'QC Share'}</th>
                        <th className="py-2.5 px-2 text-end">{isAr ? 'حصة الإنتاج' : 'Prod Share'}</th>
                        <th className="py-2.5 px-3 text-end">{isAr ? 'الإجمالي المستحق' : 'Final Payout'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'الرواتب' : 'Payroll'}</th>
                        <th className="py-2.5 px-2 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {qualityReport.workerRows.map((row) => {
                        const isExpanded = expandedQualityWorkerKey === row.key;
                        const pushedAdj = pushedMaps.quality.get(row.employeeId);
                        return (
                          <React.Fragment key={row.key}>
                            <tr className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedQualityWorkerKey((prev) => (prev === row.key ? '' : row.key))
                                  }
                                  className="flex items-center gap-2 text-start cursor-pointer group"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  )}
                                  <div>
                                    <div className="font-bold text-slate-900 group-hover:text-teal-700">
                                      {isAr ? row.nameAr : row.nameEn}
                                    </div>
                                    <div className="text-[10px] font-mono text-slate-500">{row.employeeCode}</div>
                                  </div>
                                </button>
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono text-slate-700">
                                {row.qcDaysCount} / {row.prodDaysCount}
                              </td>
                              <td className="py-2.5 px-2 text-end font-mono text-slate-700">
                                {row.totalQcProducedQty > 0 ? row.totalQcProducedQty.toLocaleString('en-US') : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-end font-mono text-teal-800">
                                {fmtMoney(row.qcShareTotalRaw)}
                              </td>
                              <td className="py-2.5 px-2 text-end font-mono text-slate-700">
                                {fmtMoney(row.prodShareTotalRaw)}
                              </td>
                              <td className="py-2.5 px-3 text-end">
                                <div className="font-mono font-black text-slate-900">
                                  {fmtMoney(row.totalCommission)}
                                </div>
                                {Math.abs(row.totalCommission - row.totalBeforeRounding) > 0.01 && (
                                  <div className="text-[10px] font-mono text-slate-400">
                                    {fmtMoney(row.totalBeforeRounding)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center">
                                {pushedAdj ? (
                                  <span
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700"
                                    title={pushedAdj.id}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>{fmtMoney(pushedAdj.value)}</span>
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReportPrintState({ mode: 'quality_emp', employeeRow: row })
                                    }
                                    title={isAr ? 'طباعة كشف العامل' : 'Print worker statement'}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyVoucherMemo(row)}
                                    title={isAr ? 'نسخ بيان الصرف' : 'Copy voucher memo'}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                  >
                                    {copiedKey === row.key ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {canManageCommissions && row.totalCommission > 0 && (
                                    <button
                                      type="button"
                                      disabled={pushingKey === row.key}
                                      onClick={() => handlePushEntries([row], 'quality', row.key)}
                                      title={isAr ? 'ترحيل للرواتب' : 'Push to payroll'}
                                      className="p-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white cursor-pointer"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr>
                                <td colSpan={8} className="bg-slate-50/80 p-3">
                                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                                    <table className="w-full text-[11px]">
                                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                                        <tr>
                                          <th className="py-1.5 px-2 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                                          <th className="py-1.5 px-2 text-center">{isAr ? 'الدور' : 'Role'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'عبوات اليوم' : 'Daily Units'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'كمية المساهمة' : 'QC Qty'}</th>
                                          <th className="py-1.5 px-2 text-center">{isAr ? 'نسبة المشاركة' : 'Share %'}</th>
                                          <th className="py-1.5 px-2 text-end">{isAr ? 'المستحق (ج.م)' : 'EGP Share'}</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {row.days.map((d) => (
                                          <tr key={d.date}>
                                            <td className="py-1.5 px-2 font-mono">{d.date}</td>
                                            <td className="py-1.5 px-2 text-center font-bold">
                                              {d.role === 'qc_inspector'
                                                ? (isAr ? 'مسئول جودة' : 'QC Inspector')
                                                : (isAr ? 'إنتاج' : 'Production')}
                                            </td>
                                            <td className="py-1.5 px-2 text-end font-mono">{d.dailyUnits}</td>
                                            <td className="py-1.5 px-2 text-end font-mono">
                                              {d.role === 'qc_inspector' ? d.attributedQty : '—'}
                                            </td>
                                            <td className="py-1.5 px-2 text-center font-mono">{d.contributionPct}%</td>
                                            <td className="py-1.5 px-2 text-end font-mono font-bold">{fmtMoney(d.egpShare)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Day-by-Day Log Table */}
              {qualityReport.dayLines.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h3 className="text-xs font-black text-slate-800">
                    {isAr ? `السجل اليومي للجودة (${qualityReport.dayLines.length})` : `Daily Quality Log (${qualityReport.dayLines.length})`}
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                        <tr>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                          <th className="py-2 px-2.5 text-end">{isAr ? 'العبوات' : 'Units'}</th>
                          <th className="py-2 px-2.5 text-end">{isAr ? 'الوعاء' : 'Pool'}</th>
                          <th className="py-2 px-2.5 text-center">{isAr ? 'الحاضرون (جودة / آخرون)' : 'Present (QC / Other)'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'مسئولو الجودة' : 'QC Inspectors'}</th>
                          <th className="py-2 px-2.5 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                          {(canManageCommissions || canConfigureCommissions) && (
                            <th className="py-2 px-2.5 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {qualityReport.dayLines.map((dl) => (
                          <tr key={dl.date}>
                            <td className="py-1.5 px-2.5 font-mono font-bold">{dl.date}</td>
                            <td className="py-1.5 px-2.5 text-end font-mono">{dl.count}</td>
                            <td className="py-1.5 px-2.5 text-end font-mono font-bold">{fmtMoney(dl.dailyPool)}</td>
                            <td className="py-1.5 px-2.5 text-center font-mono">
                              {dl.eligibleCount} ({dl.qcCount} / {dl.otherCount})
                              {dl.fallbackMode === 'all_to_prod' && (
                                <span className="ms-1 text-[9.5px] font-bold text-amber-700">
                                  {isAr ? '(100% إنتاج)' : '(100% prod)'}
                                </span>
                              )}
                              {dl.fallbackMode === 'all_to_qc' && (
                                <span className="ms-1 text-[9.5px] font-bold text-teal-700">
                                  {isAr ? '(100% جودة)' : '(100% QC)'}
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700">
                              {dl.qcDetails.length > 0
                                ? dl.qcDetails.map((q) => `${q.name} (${q.contributionPct}%)`).join('، ')
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-500">{dl.notes || '—'}</td>
                            {(canManageCommissions || canConfigureCommissions) && (
                              <td className="py-1.5 px-2.5 text-center">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQualityLogDate(dl.date);
                                      setQualityLogCount(String(dl.count));
                                      setQualityLogNotes(dl.notes || '');
                                    }}
                                    className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                                  >
                                    {isAr ? 'تعديل' : 'Edit'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingQualityLog}
                                    onClick={() =>
                                      handleSaveQualityDailyLog(null, { date: dl.date, delete: true })
                                    }
                                    className="p-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 cursor-pointer disabled:opacity-45"
                                    title={isAr ? 'حذف' : 'Delete'}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {subTab === 'quality' && view === 'settings' && selectedQualityPeriod && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {isAr ? 'إعدادات عمولات جودة الإنتاج' : 'Production Quality Commission Settings'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isAr
                      ? 'تُوزَّع يومياً بين مسئولي الجودة (المحددين بعلامة مسئول جودة في مسارات التشغيل) وباقي عمال الإنتاج الحاضرين.'
                      : 'Distributed daily between QC Inspectors (flagged in Production Processes) and other present production workers.'}
                  </p>
                </div>
                {canConfigureCommissions && (
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={() => handleSaveSettings('عمولات جودة الإنتاج', 'Quality Commissions')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingConfig ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ الإعدادات' : 'Save Settings')}</span>
                  </button>
                )}
              </div>

              <PolicyPeriodsBar
                isAr={isAr}
                title={isAr ? 'فترات السياسة:' : 'Policy Periods:'}
                addLabel={isAr ? 'إضافة فترة جودة' : 'Add Quality Period'}
                periods={qualityPeriods}
                selectedPeriod={selectedQualityPeriod}
                onSelectPeriod={setSelectedQualityPeriodId}
                onAddPeriod={() =>
                  setPeriodModal({
                    scope: 'quality',
                    effectiveFrom: getTodayIsoDate(),
                    note: '',
                    error: '',
                  })
                }
                onDeletePeriod={() => handleDeletePeriod('quality')}
                canConfigure={canConfigureCommissions}
              />

              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <h4 className="text-xs font-black text-slate-900">
                  {isAr ? 'سعر العبوة ونسب التوزيع والتقريب' : 'Rate, Split Percentages & Rounding'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'قيمة العبوة (ج.م / عبوة)' : 'Rate (EGP / unit)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="0.05"
                      min="0"
                      placeholder="1"
                      value={selectedQualityPeriod.ratePerUnit}
                      onValueChange={(val) =>
                        patchQualityPeriod({
                          ratePerUnit: val === '' ? 0 : Math.max(0, Number(val) || 0),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'نسبة مسئولي الجودة (%)' : 'QC Inspectors Pool (%)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="1"
                      min="0"
                      max="100"
                      placeholder="70"
                      value={Math.round(Number(selectedQualityPeriod.qcPoolPct ?? 0.7) * 10000) / 100}
                      onValueChange={(val) => {
                        const pct = val === '' ? 0 : Math.max(0, Math.min(100, Number(val) || 0));
                        patchQualityPeriod({ qcPoolPct: pct / 100 });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'نسبة باقي الإنتاج (%)' : 'Other Production Pool (%)'}
                    </label>
                    <HrNumberInput
                      disabled={!canConfigureCommissions}
                      step="1"
                      min="0"
                      max="100"
                      placeholder="30"
                      value={Math.round(Number(selectedQualityPeriod.productionPoolPct ?? 0.3) * 10000) / 100}
                      onValueChange={(val) => {
                        const pct = val === '' ? 0 : Math.max(0, Math.min(100, Number(val) || 0));
                        patchQualityPeriod({ productionPoolPct: pct / 100 });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs bg-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isAr ? 'تقريب الإجمالي الشهري' : 'Monthly Rounding'}
                    </label>
                    <select
                      disabled={!canConfigureCommissions}
                      value={selectedQualityPeriod.roundingMode || 'ceil_int'}
                      onChange={(e) => patchQualityPeriod({ roundingMode: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white disabled:opacity-60"
                    >
                      <option value="ceil_int">
                        {isAr ? 'تقريب لأعلى جنيه صحيح (ROUNDUP)' : 'Round up to whole EGP (ROUNDUP)'}
                      </option>
                      <option value="round2">
                        {isAr ? 'دقيق (رقمين عشريين)' : 'Exact (2 decimals)'}
                      </option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Production Departments */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-teal-700" />
                      <span>{isAr ? 'أقسام الإنتاج المؤهلة لعمولة الجودة' : 'Eligible Production Department(s)'}</span>
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowQualityProdPreview((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <span>
                      {isAr
                        ? `الموظفون المطابقون: ${matchedQualityProdEmployees.length}`
                        : `Matching employees: ${matchedQualityProdEmployees.length}`}
                    </span>
                    {showQualityProdPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {departments.map((dept) => {
                    const activeIds = selectedQualityPeriod.productionDepartmentIds || [];
                    const isChecked = activeIds.includes(dept.id);
                    return (
                      <label
                        key={dept.id}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                          isChecked
                            ? 'bg-teal-50 border-teal-500 text-teal-900'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                        } ${!canConfigureCommissions ? 'opacity-60 cursor-not-allowed' : ''}`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canConfigureCommissions}
                          checked={isChecked}
                          onChange={() => {
                            patchQualityPeriod((p) => {
                              const curr = Array.isArray(p.productionDepartmentIds)
                                ? p.productionDepartmentIds
                                : [];
                              const exists = curr.includes(dept.id);
                              if (exists && curr.length <= 1) return p;
                              return {
                                ...p,
                                productionDepartmentIds: exists
                                  ? curr.filter((x) => x !== dept.id)
                                  : [...curr, dept.id],
                              };
                            });
                          }}
                          className="accent-teal-700"
                        />
                        <span>{isAr ? (dept.nameAr || dept.nameEn) : (dept.nameEn || dept.nameAr)}</span>
                      </label>
                    );
                  })}
                </div>
                {showQualityProdPreview && (
                  <div className="pt-2 border-t border-slate-100">
                    {matchedQualityProdEmployees.length === 0 ? (
                      <div className="text-xs text-slate-500">
                        {isAr ? 'لا يوجد موظفون نشطون في هذه الأقسام.' : 'No active employees in selected departments.'}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {matchedQualityProdEmployees.map((emp) => (
                          <span
                            key={emp.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-800"
                          >
                            <span className="font-mono text-[10px] text-slate-500">{emp.employeeCode || emp.id}</span>
                            <span>{isAr ? (emp.nameAr || emp.nameEn) : (emp.nameEn || emp.nameAr)}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* NEW EFFECTIVE PERIOD MODAL (scoped to Delivery or Sales) */}
      <ResponsiveModal
        isOpen={Boolean(periodModal)}
        onClose={() => setPeriodModal(null)}
        title={
          periodModal?.scope === 'delivery'
            ? (isAr ? 'إضافة فترة سياسة توصيل جديدة' : 'New Delivery Policy Period')
            : periodModal?.scope === 'loading'
            ? (isAr ? 'إضافة فترة سياسة تحميل جديدة' : 'New Loading Policy Period')
            : periodModal?.scope === 'quality'
            ? (isAr ? 'إضافة فترة سياسة جودة جديدة' : 'New Quality Policy Period')
            : (isAr ? 'إضافة فترة سياسة مبيعات جديدة' : 'New Sales Policy Period')
        }
        maxWidthClass="sm:max-w-md"
        isAr={isAr}
      >
        <form onSubmit={handleCreatePeriod} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'تاريخ بداية السريان *' : 'Effective Start Date *'}
            </label>
            <input
              type="date"
              required
              value={periodModal?.effectiveFrom || ''}
              onChange={(e) =>
                setPeriodModal((p) => ({ ...p, effectiveFrom: e.target.value, error: '' }))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {periodModal?.effectiveFrom && ISO_DATE_PATTERN.test(periodModal.effectiveFrom) && (
              <p className="text-[11px] text-indigo-700 font-bold mt-1">
                {isAr
                  ? `سيتم إنهاء الفترة السابقة تلقائياً بتاريخ: ${subtractOneDayIso(periodModal.effectiveFrom)}`
                  : `Previous period will automatically end on: ${subtractOneDayIso(periodModal.effectiveFrom)}`}
              </p>
            )}
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظة / سبب التعديل (اختياري)' : 'Note / Reason (optional)'}
            </label>
            <input
              type="text"
              value={periodModal?.note || ''}
              onChange={(e) =>
                setPeriodModal((p) => ({ ...p, note: e.target.value, error: '' }))
              }
              placeholder={
                periodModal?.scope === 'delivery'
                  ? (isAr ? 'مثال: تعديل عمولة سائق التجزئة' : 'e.g. Retail driver rate update')
                  : periodModal?.scope === 'loading'
                  ? (isAr ? 'مثال: تعديل فئة التحميل أو معامل المساعدين' : 'e.g. Loading rate or helper multiplier update')
                  : periodModal?.scope === 'quality'
                  ? (isAr ? 'مثال: تعديل قيمة عبوة الجودة أو نسبة التوزيع' : 'e.g. Quality unit rate or pool split update')
                  : (isAr ? 'مثال: تعديل تارجت النصف الثاني' : 'e.g. H2 sales target update')
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          {periodModal?.error && (
            <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
              {periodModal.error}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPeriodModal(null)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إنشاء الفترة' : 'Create Period'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      <SalesPolicyPrintModal
        isOpen={policyPrintOpen}
        onClose={() => setPolicyPrintOpen(false)}
        period={selectedSalesPeriod}
        segments={segments}
        categories={categories}
        clients={clients}
        employees={employees}
        isAr={isAr}
      />

      <CommissionReportPrintModal
        isOpen={Boolean(reportPrintState)}
        onClose={() => setReportPrintState(null)}
        mode={reportPrintState?.mode || 'combined_summary'}
        monthKey={monthKey}
        report={report}
        loadingReport={loadingReport}
        qualityReport={qualityReport}
        employeeRow={reportPrintState?.employeeRow || null}
        scorecard={reportPrintState?.scorecard || null}
        segments={segments}
        categories={categories}
        isAr={isAr}
      />
    </div>
  );
}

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
  AlertTriangle,
  Truck,
  MapPin,
  Sparkles,
  Package,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import {
  RENTAL_DRIVER_ID,
  RENTAL_VEHICLE_ID,
  DEFAULT_COMMISSIONS_CONFIG,
  normalizeCommissionsConfig,
  computeMonthlyCommissions,
} from '../../utils/hrCommissionsHelpers';

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function HrCommissionsTab({
  employees = [],
  salaryAdjustments = [],
  monthKey,
  onMonthChange,
  currentUser = null,
  canManageCommissions = false,
  canConfigureCommissions = false,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showConfirm } = useNotification();

  const [view, setView] = useState('summary'); // 'summary' | 'settings'
  const [config, setConfig] = useState(() => normalizeCommissionsConfig(DEFAULT_COMMISSIONS_CONFIG));
  const [configDraft, setConfigDraft] = useState(() =>
    normalizeCommissionsConfig(DEFAULT_COMMISSIONS_CONFIG)
  );
  const [savingConfig, setSavingConfig] = useState(false);

  const [orders, setOrders] = useState([]);
  const [clients, setClients] = useState([]);
  const [segments, setSegments] = useState([]);
  const [vehicles, setVehicles] = useState([]);

  const [empFilter, setEmpFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all'); // 'all' | 'wholesale' | 'retail_route'
  const [pushingKey, setPushingKey] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Settings add inputs
  const [newSpName, setNewSpName] = useState('');
  const [newSpRatePct, setNewSpRatePct] = useState('2.5');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneClass, setNewZoneClass] = useState('A');

  useEffect(() => {
    const uCfg = onSnapshot(
      doc(db, 'system_config', 'hr_commissions_config'),
      (snap) => {
        const next = normalizeCommissionsConfig(snap.exists() ? snap.data() || {} : {});
        setConfig(next);
        setConfigDraft(next);
      },
      () => {}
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
    const uVeh = onSnapshot(
      collection(db, 'vehicles'),
      (snap) => setVehicles(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => setVehicles([])
    );
    return () => {
      uCfg();
      uOrd();
      uCli();
      uSeg();
      uVeh();
    };
  }, []);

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
        employees,
        vehicles,
        config,
      }),
    [monthKey, orders, clients, segments, employees, vehicles, config]
  );

  // Map existing pushed commission awards for this month
  const pushedByEmpId = useMemo(() => {
    const compact = String(monthKey || '').replace('-', '');
    const map = new Map();
    (Array.isArray(salaryAdjustments) ? salaryAdjustments : []).forEach((adj) => {
      if (adj?.monthKey !== monthKey) return;
      if (adj?.sourceType === 'hr_commissions' || String(adj?.id || '').startsWith(`ADJ-COMM-${compact}-`)) {
        map.set(String(adj.employeeId), adj);
      }
    });
    return map;
  }, [salaryAdjustments, monthKey]);

  const filteredOrders = useMemo(() => {
    return report.orderLines.filter((line) => {
      if (channelFilter !== 'all' && line.channel !== channelFilter) return false;
      if (empFilter !== 'all') {
        const matchDriver = !line.isRentalDriver && (line.driverId === empFilter || `name:${line.driverName}` === empFilter);
        const matchRep = line.repId === empFilter || `name:${line.repName}` === empFilter;
        if (!matchDriver && !matchRep) return false;
      }
      return true;
    });
  }, [report.orderLines, channelFilter, empFilter]);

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

  const handlePushEntries = async (rowsToPush, keyLabel) => {
    const valid = rowsToPush.filter((r) => r.isLinkedEmployee && r.employeeId && r.totalCommission > 0);
    if (valid.length === 0) {
      toast.info(
        isAr
          ? 'لا توجد عمولات لموظفين مرتبطين بالنظام للترحيل.'
          : 'No eligible linked-employee commissions to push.'
      );
      return;
    }

    const ok = await showConfirm({
      variant: 'primary',
      title: isAr ? 'ترحيل العمولات للرواتب' : 'Push Commissions to Payroll',
      message: isAr
        ? `سيتم ترحيل ${valid.length} سجل كمكافأة في مسير رواتب شهر ${monthKey}.`
        : `Push ${valid.length} commission award(s) to ${monthKey} HR Payroll?`,
      confirmText: isAr ? 'ترحيل' : 'Push',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
    });
    if (!ok) return;

    setPushingKey(keyLabel);
    try {
      const fn = httpsCallable(functions, 'hrPushCommissionsToPayroll');
      const res = await fn({
        monthKey,
        entries: valid.map((r) => ({
          employeeId: r.employeeId,
          amount: r.totalCommission,
          description: r.description,
        })),
        currentUser,
      });
      toast.success(
        isAr
          ? `تم ترحيل ${res?.data?.count || valid.length} مكافأة عمولة إلى الرواتب.`
          : `Pushed ${res?.data?.count || valid.length} commission award(s) to payroll.`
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

  const handleSaveSettings = async () => {
    setSavingConfig(true);
    try {
      const fn = httpsCallable(functions, 'hrSaveCommissionConfig');
      await fn({ config: configDraft, currentUser });
      toast.success(isAr ? 'تم حفظ إعدادات العمولات.' : 'Commission settings saved.');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ الإعدادات.' : 'Failed to save settings.'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddSpecialProduct = () => {
    const nameMatch = newSpName.trim();
    const ratePct = Number(newSpRatePct);
    if (!nameMatch || !Number.isFinite(ratePct) || ratePct < 0) return;
    setConfigDraft((prev) => ({
      ...prev,
      specialProducts: [
        ...prev.specialProducts,
        { id: `sp_${Date.now().toString(36)}`, nameMatch, rate: ratePct / 100 },
      ],
    }));
    setNewSpName('');
  };

  const handleAddZone = () => {
    const name = newZoneName.trim();
    if (!name) return;
    setConfigDraft((prev) => ({
      ...prev,
      zones: [...prev.zones, { name, zoneClass: newZoneClass }],
    }));
    setNewZoneName('');
  };

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-black text-slate-900">
            <Percent className="w-4 h-4 text-emerald-700" />
            <span>{isAr ? 'عمولات التوزيع والسائقين' : 'Delivery & Driver Commissions'}</span>
          </div>
          <input
            type="month"
            value={monthKey}
            onChange={(e) => onMonthChange?.(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
          />
          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
            {isAr ? 'الجزء ١: جملة + سائق تجزئة' : 'Part 1: Wholesale + Retail Driver'}
          </span>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setView('summary')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
              view === 'summary' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{isAr ? 'الملخص والطلبات' : 'Summary & Orders'}</span>
          </button>
          <button
            type="button"
            onClick={() => setView('settings')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
              view === 'settings' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{isAr ? 'إعدادات العمولات' : 'Settings'}</span>
          </button>
        </div>
      </div>

      {/* Rental placeholder seed prompt */}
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
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            {seeding
              ? isAr ? 'جارٍ التجهيز...' : 'Seeding...'
              : isAr ? 'إضافة سائق وسيارة إيجار' : 'Seed Rental Driver & Vehicle'}
          </button>
        </div>
      )}

      {/* VIEW: SUMMARY & ORDERS */}
      {view === 'summary' && (
        <>
          {/* KPI Cards */}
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
                {isAr ? 'عمولات الجملة (توصيل)' : 'Wholesale Delivery'}
              </div>
              <div className="text-xl font-black font-mono text-indigo-900 mt-0.5">
                {fmtMoney(report.totals.wholesaleTotal)}
              </div>
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
              <div className="text-[11px] font-bold text-sky-700">
                {isAr ? 'عمولات سائق التجزئة' : 'Retail Route Driver'}
              </div>
              <div className="text-xl font-black font-mono text-sky-900 mt-0.5">
                {fmtMoney(report.totals.retailDriverTotal)}
              </div>
              <div className="text-[10px] text-sky-700 mt-0.5">
                {isAr
                  ? `عدد: ${fmtMoney(report.totals.driverRetailQty)} · خاصة: ${fmtMoney(report.totals.driverSpecialProducts)}`
                  : `QTY: ${fmtMoney(report.totals.driverRetailQty)} · Special: ${fmtMoney(report.totals.driverSpecialProducts)}`}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="text-[11px] font-bold text-emerald-700">
                {isAr ? 'إجمالي العمولات المستحقة' : 'Grand Total'}
              </div>
              <div className="text-xl font-black font-mono text-emerald-900 mt-0.5">
                {fmtMoney(report.totals.grandTotal)}
              </div>
            </div>
          </div>

          {/* Employee Summary Table */}
          <section className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? `١. ملخص عمولات الموظفين — شهر ${monthKey}` : `1. Monthly Employee Summary — ${monthKey}`}
              </h3>
              {canManageCommissions && report.summaryRows.some((r) => r.isLinkedEmployee && r.totalCommission > 0) && (
                <button
                  type="button"
                  disabled={Boolean(pushingKey)}
                  onClick={() => handlePushEntries(report.summaryRows, '__all__')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {pushingKey === '__all__'
                      ? isAr ? 'جارٍ الترحيل...' : 'Pushing...'
                      : isAr ? 'ترحيل الكل للرواتب' : 'Push All to Payroll'}
                  </span>
                </button>
              )}
            </div>

            {report.summaryRows.length === 0 ? (
              <HairlineEmptyState
                isAr={isAr}
                title={isAr ? 'لا توجد عمولات لهذا الشهر' : 'No commissions for this month'}
                subtitle={
                  isAr
                    ? 'تأكد من وجود طلبات بيع مسلّمة أو مسوّاة مع تعيين سائق أو مندوب.'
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
                      <th className="py-2 px-2.5 text-end bg-emerald-50 text-emerald-900">{isAr ? 'الإجمالي' : 'Total'}</th>
                      <th className="py-2 px-2.5 text-center">{isAr ? 'الصرف / الترحيل' : 'Payout'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.summaryRows.map((row) => {
                      const pushedAdj = row.employeeId ? pushedByEmpId.get(row.employeeId) : null;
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
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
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
                          <td className="py-2 px-2.5 text-end font-mono font-black text-emerald-900 bg-emerald-50/50">
                            {fmtMoney(row.totalCommission)}
                          </td>
                          <td className="py-2 px-2.5">
                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              {pushedAdj ? (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                    pushedMatches
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                  title={pushedMatches ? '' : `${isAr ? 'القيمة المرحّلة' : 'Pushed'}: ${fmtMoney(pushedAdj.value)}`}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{pushedMatches ? (isAr ? 'مرحل' : 'Pushed') : (isAr ? 'تحديث؟' : 'Diff')}</span>
                                </span>
                              ) : null}

                              {canManageCommissions && row.isLinkedEmployee && row.totalCommission > 0 && (
                                <button
                                  type="button"
                                  disabled={Boolean(pushingKey)}
                                  onClick={() => handlePushEntries([row], row.key)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-[10px] font-bold cursor-pointer"
                                  title={isAr ? 'ترحيل كمكافأة في مسير الرواتب' : 'Push as award to HR Payroll'}
                                >
                                  <Send className="w-2.5 h-2.5" />
                                  <span>{isAr ? 'للرواتب' : 'To Payroll'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleCopyVoucherMemo(row)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                                title={isAr ? 'نسخ بيان سند صرف مستقل (حساب 3020102)' : 'Copy standalone voucher memo (GL 3020102)'}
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

          {/* Order-by-Order Breakdown */}
          <section className="border border-slate-200 rounded-2xl p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? `٢. تفاصيل الطلبات (${filteredOrders.length})` : `2. Order Breakdown (${filteredOrders.length})`}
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
                  {report.summaryRows.map((r) => (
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
                      <th className="py-2 px-2 text-start">{isAr ? 'المندوب' : 'Rep'}</th>
                      <th className="py-2 px-2 text-center">{isAr ? 'توزع' : 'Split'}</th>
                      <th className="py-2 px-2 text-end">{isAr ? 'القيمة / الكمية' : 'Value / QTY'}</th>
                      <th className="py-2 px-2 text-end">{isAr ? 'عمولة السائق' : 'Driver Comm.'}</th>
                      <th className="py-2 px-2 text-end">{isAr ? 'عمولة المندوب' : 'Rep Comm.'}</th>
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
                        <td className="py-1.5 px-2 text-center">
                          {line.isRetailRoute ? (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                              {isAr ? `تجزئة (${line.zoneClass})` : `Retail (${line.zoneClass})`}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                              {isAr ? 'جملة' : 'Wholesale'}
                            </span>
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
                          {line.isRetailRoute
                            ? `${line.totalQty} ctn`
                            : fmtMoney(line.orderValue)}
                        </td>
                        <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-900">
                          {fmtMoney(line.driverTotal)}
                        </td>
                        <td className="py-1.5 px-2 text-end font-mono font-bold text-slate-900">
                          {fmtMoney(line.repTotal)}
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

      {/* VIEW: SETTINGS */}
      {view === 'settings' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              {isAr
                ? 'تُستخدم هذه الإعدادات في حساب عمولات الجملة، وعمولة سائق التجزئة حسب المنطقة، والمنتجات الخاصة.'
                : 'Used to compute wholesale delivery rates, retail route zone rates, and special product bonuses.'}
            </p>
            {canConfigureCommissions && (
              <button
                type="button"
                disabled={savingConfig}
                onClick={handleSaveSettings}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingConfig ? (isAr ? 'جارٍ الحفظ...' : 'Saving...') : (isAr ? 'حفظ الإعدادات' : 'Save Settings')}</span>
              </button>
            )}
          </div>

          {/* Core Rates */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl border border-slate-200 bg-white">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'نسبة عمولة الجملة (%)' : 'Wholesale Rate (%)'}
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canConfigureCommissions}
                value={Number((configDraft.wholesaleRate * 100).toFixed(4))}
                onChange={(e) =>
                  setConfigDraft((p) => ({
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
              <input
                type="number"
                step="0.05"
                disabled={!canConfigureCommissions}
                value={configDraft.retailZoneARatePerQty}
                onChange={(e) =>
                  setConfigDraft((p) => ({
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
              <input
                type="number"
                step="0.05"
                disabled={!canConfigureCommissions}
                value={configDraft.retailZoneBRatePerQty}
                onChange={(e) =>
                  setConfigDraft((p) => ({
                    ...p,
                    retailZoneBRatePerQty: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
            </div>
          </div>

          {/* Special Products */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-sky-700" />
              <span>{isAr ? 'المنتجات الخاصة (تجزئة فقط)' : 'Special Products (Retail Route Only)'}</span>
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
                <input
                  type="number"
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
              {configDraft.specialProducts.map((sp, idx) => (
                <div key={sp.id || idx} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className="font-bold text-slate-800">{sp.nameMatch}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.1"
                      disabled={!canConfigureCommissions}
                      value={Number((sp.rate * 100).toFixed(4))}
                      onChange={(e) => {
                        const pct = Math.max(0, Number(e.target.value) || 0);
                        setConfigDraft((p) => ({
                          ...p,
                          specialProducts: p.specialProducts.map((x, i) =>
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
                          setConfigDraft((p) => ({
                            ...p,
                            specialProducts: p.specialProducts.filter((_, i) => i !== idx),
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

          {/* Zones Directory */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-emerald-700" />
              <span>{isAr ? `تصنيف المناطق (${configDraft.zones.length})` : `Zones Classification (${configDraft.zones.length})`}</span>
            </h4>
            {canConfigureCommissions && (
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  placeholder={isAr ? 'اسم المنطقة...' : 'Zone name...'}
                  className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
                />
                <select
                  value={newZoneClass}
                  onChange={(e) => setNewZoneClass(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold"
                >
                  <option value="A">Class A</option>
                  <option value="B">Class B</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddZone}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إضافة' : 'Add'}</span>
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {configDraft.zones.map((z, idx) => (
                <div
                  key={`${z.name}_${idx}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
                    z.zoneClass === 'B'
                      ? 'bg-sky-50 border-sky-200 text-sky-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <span>{z.name}</span>
                  <button
                    type="button"
                    disabled={!canConfigureCommissions}
                    onClick={() =>
                      setConfigDraft((p) => ({
                        ...p,
                        zones: p.zones.map((item, i) =>
                          i === idx
                            ? { ...item, zoneClass: item.zoneClass === 'B' ? 'A' : 'B' }
                            : item
                        ),
                      }))
                    }
                    className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[10px] cursor-pointer"
                    title={isAr ? 'تبديل A / B' : 'Toggle A / B'}
                  >
                    {z.zoneClass}
                  </button>
                  {canConfigureCommissions && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfigDraft((p) => ({
                          ...p,
                          zones: p.zones.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

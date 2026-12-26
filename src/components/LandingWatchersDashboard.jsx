import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  Landmark,
  ArrowDownLeft,
  ArrowUpRight,
  Package,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Radar,
  AlertTriangle,
  CheckCircle2,
  Users,
} from 'lucide-react';
import { db } from '../firebase';
import { refreshSmartWatchersViaServer } from '../utils/fcmPushEngine';
import PeacockLoader from './PeacockLoader';

const STORAGE_KEY = 'tawoos_landing_watchers_expanded';

function formatMoney(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function formatUpdatedTime(iso, isAr) {
  if (!iso) return isAr ? 'لم يُفحص بعد' : 'Not scanned';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(isAr ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}

function navigateToTarget(onSelectModule, moduleId, tabId, subTab = '') {
  if (subTab && typeof window !== 'undefined') {
    if (tabId === 'dues_tracking') {
      window.__appFocusDuesTracking = { subTab };
    }
    window.location.hash = `#${tabId}?module=${moduleId}&subTab=${subTab}`;
  }
  if (typeof onSelectModule === 'function') {
    onSelectModule(moduleId, tabId);
  }
}

export default function LandingWatchersDashboard({
  currentUser = {},
  effectivePermissions = {},
  onSelectModule,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin'
  );

  // Strict 3-layer permission gating
  const modulesPerm = effectivePermissions?.modules || {};
  const canSeeBanks = isGeneralAdmin || modulesPerm.banks !== false;
  const canSeeSupplierDues =
    isGeneralAdmin || modulesPerm.dues_tracking !== false || modulesPerm.purchase_orders !== false;
  const canSeeClientDues =
    isGeneralAdmin || modulesPerm.dues_tracking !== false || modulesPerm.sales_orders !== false;
  const canSeeRawStock = isGeneralAdmin || modulesPerm.stock !== false;
  const canSeeFgStock = isGeneralAdmin || modulesPerm.fg_balances !== false;
  const canSeeAnyStock = canSeeRawStock || canSeeFgStock;
  const actionsPerm = effectivePermissions?.actions || {};
  const canSeeHrDocs = isGeneralAdmin || (modulesPerm.employees !== false && actionsPerm['employees.canCheckDocExpiry'] === true);
  const canSeeHrInsurance = isGeneralAdmin || modulesPerm.hr_insurance !== false;
  const canSeeHrLeaves = isGeneralAdmin || (modulesPerm.hr_attendance !== false && actionsPerm['hr_attendance.canManageLeaves'] === true);
  const canSeeHrPayroll = isGeneralAdmin || (modulesPerm.hr_payroll !== false && actionsPerm['hr_payroll.canRunPayroll'] === true);
  const canSeeAnyHr = canSeeHrDocs || canSeeHrInsurance || canSeeHrLeaves || canSeeHrPayroll;
  const hasAnyAccess = canSeeBanks || canSeeSupplierDues || canSeeClientDues || canSeeAnyStock || canSeeAnyHr;

  // Starts collapsed by default (slim bar with short summary cards)
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch (_) {
      return false;
    }
  });
  const [snapshot, setSnapshot] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (!hasAnyAccess) return undefined;
    const unsub = onSnapshot(
      doc(db, 'system_config', 'smart_watchers_snapshot'),
      (snap) => {
        setSnapshot(snap.exists() ? snap.data() || {} : null);
      },
      () => {}
    );
    return () => unsub();
  }, [hasAnyAccess]);

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch (_) {}
      return next;
    });
  };

  const handleRefresh = async (e) => {
    e?.stopPropagation();
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const res = await refreshSmartWatchersViaServer({ force: isGeneralAdmin });
      if (res?.snapshot) setSnapshot(res.snapshot);
    } catch (_) {
      // Silent error; snapshot retains last valid state
    } finally {
      setIsRefreshing(false);
    }
  };

  const bankData = snapshot?.bankShortfalls || { count: 0, totalAmount: 0, hits: [] };
  const supDueSoon = snapshot?.supplierDueSoon || { count: 0, totalAmount: 0, hits: [] };
  const supOverdue = snapshot?.supplierOverdue || { count: 0, totalAmount: 0, hits: [] };
  const cliDueSoon = snapshot?.clientDueSoon || { count: 0, totalAmount: 0, hits: [] };
  const cliOverdue = snapshot?.clientOverdue || { count: 0, totalAmount: 0, hits: [] };
  const hrDocsData = snapshot?.hrDocuments || { count: 0, criticalCount: 0, hits: [] };
  const hrInsData = snapshot?.hrInsurance || { count: 0, criticalCount: 0, hits: [] };
  const hrLeavesData = snapshot?.hrPendingLeaves || { count: 0, hits: [] };
  const hrPayrollData = snapshot?.hrPayrollPending || { count: 0, totalAmount: 0, hits: [] };

  const hrTotalCount =
    (canSeeHrDocs ? hrDocsData.count || 0 : 0) +
    (canSeeHrInsurance ? hrInsData.count || 0 : 0) +
    (canSeeHrLeaves ? hrLeavesData.count || 0 : 0) +
    (canSeeHrPayroll ? hrPayrollData.count || 0 : 0);
  const hrExpiredCount =
    (canSeeHrDocs ? hrDocsData.criticalCount || 0 : 0) +
    (canSeeHrInsurance ? hrInsData.criticalCount || 0 : 0);

  const stockHits = useMemo(() => {
    const raw = Array.isArray(snapshot?.stockApproachingMin?.hits)
      ? snapshot.stockApproachingMin.hits
      : [];
    return raw.filter((h) => {
      if (h.itemKind === 'raw') return canSeeRawStock;
      if (h.itemKind === 'fg') return canSeeFgStock;
      return canSeeAnyStock;
    });
  }, [snapshot, canSeeRawStock, canSeeFgStock, canSeeAnyStock]);

  const supTotalCount = (supDueSoon.count || 0) + (supOverdue.count || 0);
  const supTotalAmount = (supDueSoon.totalAmount || 0) + (supOverdue.totalAmount || 0);
  const cliTotalCount = (cliDueSoon.count || 0) + (cliOverdue.count || 0);
  const cliTotalAmount = (cliDueSoon.totalAmount || 0) + (cliOverdue.totalAmount || 0);
  const stockCriticalCount = stockHits.filter(
    (h) => h.severity === 'out_of_stock' || h.severity === 'critical'
  ).length;

  if (!hasAnyAccess) return null;

  const summaryCards = [
    canSeeBanks && {
      id: 'banks',
      label: isAr ? 'عجز بنكي' : 'Bank Shortfalls',
      count: bankData.count || 0,
      sub: bankData.count > 0 ? `${formatMoney(bankData.totalAmount)}` : (isAr ? 'آمن' : 'Clear'),
      icon: Landmark,
      tone:
        bankData.count > 0
          ? 'bg-rose-50 border-rose-200 text-rose-800'
          : 'bg-emerald-50/70 border-emerald-200/80 text-emerald-800',
      iconCls: bankData.count > 0 ? 'text-rose-600' : 'text-emerald-600',
      onClick: () => navigateToTarget(onSelectModule, 'finance', 'banks'),
    },
    canSeeSupplierDues && {
      id: 'suppliers',
      label: isAr ? 'مستحقات موردين' : 'Supplier Dues',
      count: supTotalCount,
      sub:
        supOverdue.count > 0
          ? isAr
            ? `${supOverdue.count} متأخر`
            : `${supOverdue.count} overdue`
          : supTotalCount > 0
          ? `${formatMoney(supTotalAmount)}`
          : isAr
          ? 'مستوفاة'
          : 'Clear',
      icon: ArrowUpRight,
      tone:
        supOverdue.count > 0
          ? 'bg-rose-50 border-rose-200 text-rose-800'
          : supDueSoon.count > 0
          ? 'bg-amber-50 border-amber-200 text-amber-800'
          : 'bg-slate-50 border-slate-200 text-slate-700',
      iconCls:
        supOverdue.count > 0
          ? 'text-rose-600'
          : supDueSoon.count > 0
          ? 'text-amber-600'
          : 'text-slate-500',
      onClick: () => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'suppliers'),
    },
    canSeeClientDues && {
      id: 'clients',
      label: isAr ? 'تحصيلات عملاء' : 'Client Dues',
      count: cliTotalCount,
      sub:
        cliOverdue.count > 0
          ? isAr
            ? `${cliOverdue.count} متأخر`
            : `${cliOverdue.count} overdue`
          : cliTotalCount > 0
          ? `${formatMoney(cliTotalAmount)}`
          : isAr
          ? 'مستوفاة'
          : 'Clear',
      icon: ArrowDownLeft,
      tone:
        cliOverdue.count > 0
          ? 'bg-amber-50 border-amber-200 text-amber-800'
          : cliDueSoon.count > 0
          ? 'bg-sky-50 border-sky-200 text-sky-800'
          : 'bg-slate-50 border-slate-200 text-slate-700',
      iconCls:
        cliOverdue.count > 0
          ? 'text-amber-600'
          : cliDueSoon.count > 0
          ? 'text-sky-600'
          : 'text-slate-500',
      onClick: () => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'clients'),
    },
    canSeeAnyStock && {
      id: 'stock',
      label: isAr ? 'نقص مخزون' : 'Low Stock',
      count: stockHits.length,
      sub:
        stockCriticalCount > 0
          ? isAr
            ? `${stockCriticalCount} حرج/نفد`
            : `${stockCriticalCount} critical`
          : stockHits.length > 0
          ? isAr
            ? 'قرب الحد'
            : 'Approaching'
          : isAr
          ? 'سليم'
          : 'Healthy',
      icon: Package,
      tone:
        stockCriticalCount > 0
          ? 'bg-rose-50 border-rose-200 text-rose-800'
          : stockHits.length > 0
          ? 'bg-amber-50 border-amber-200 text-amber-800'
          : 'bg-emerald-50/70 border-emerald-200/80 text-emerald-800',
      iconCls:
        stockCriticalCount > 0
          ? 'text-rose-600'
          : stockHits.length > 0
          ? 'text-amber-600'
          : 'text-emerald-600',
      onClick: () =>
        navigateToTarget(
          onSelectModule,
          canSeeRawStock ? 'purchases' : 'production',
          canSeeRawStock ? 'stock' : 'fg_balances'
        ),
    },
    canSeeAnyHr && {
      id: 'hr',
      label: isAr ? 'تنبيهات الموارد' : 'HR Alerts',
      count: hrTotalCount,
      sub:
        hrExpiredCount > 0
          ? isAr
            ? `${hrExpiredCount} منتهي`
            : `${hrExpiredCount} expired`
          : hrTotalCount > 0
          ? isAr
            ? 'للمتابعة'
            : 'Pending'
          : isAr
          ? 'سليم'
          : 'Clear',
      icon: Users,
      tone:
        hrExpiredCount > 0
          ? 'bg-rose-50 border-rose-200 text-rose-800'
          : hrTotalCount > 0
          ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
          : 'bg-emerald-50/70 border-emerald-200/80 text-emerald-800',
      iconCls:
        hrExpiredCount > 0
          ? 'text-rose-600'
          : hrTotalCount > 0
          ? 'text-indigo-600'
          : 'text-emerald-600',
      onClick: () => {
        if (canSeeHrPayroll && (hrPayrollData.count || 0) > 0) {
          navigateToTarget(onSelectModule, 'hr', 'hr_payroll', 'run');
        } else if (canSeeHrLeaves && (hrLeavesData.count || 0) > 0) {
          navigateToTarget(onSelectModule, 'hr', 'hr_attendance', 'leaves');
        } else if (canSeeHrInsurance && (hrInsData.count || 0) > 0) {
          navigateToTarget(onSelectModule, 'hr', 'hr_insurance', 'medical');
        } else {
          navigateToTarget(onSelectModule, 'hr', 'employees');
        }
      },
    },
  ].filter(Boolean);

  return (
    <div className="mb-5 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-2xl shadow-xs overflow-hidden text-start">
      {/* Slim Collapsed Bar with Summary Mini-Cards */}
      <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100 shrink-0">
            <Radar className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-xs font-black text-slate-900">
              {isAr ? 'مراقب التنبيهات' : 'Watchers'}
            </div>
            <div className="text-[10px] text-slate-400 font-medium">
              {formatUpdatedTime(snapshot?.updatedAtIso, isAr)}
            </div>
          </div>
        </div>

        {/* Short Summary Cards */}
        <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-start sm:justify-center">
          {summaryCards.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.id}
                type="button"
                onClick={c.onClick}
                className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 transition hover:shadow-2xs cursor-pointer ${c.tone}`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${c.iconCls}`} />
                <span className="truncate">{c.label}</span>
                <span className="px-1.5 py-0.2 rounded-md bg-white/80 font-mono font-black text-[10px]">
                  {c.count}
                </span>
                <span className="hidden md:inline text-[10px] opacity-80 font-semibold">
                  {c.sub}
                </span>
              </button>
            );
          })}
        </div>

        {/* Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            title={isAr ? 'تحديث الفحص الآن' : 'Refresh watchers now'}
            className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer disabled:opacity-50"
          >
            {isRefreshing ? <PeacockLoader size="xxs" inline /> : <RefreshCw className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={toggleExpanded}
            className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
          >
            <span>{expanded ? (isAr ? 'طي' : 'Collapse') : (isAr ? 'تفاصيل' : 'Details')}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Expanded Detailed Cards */}
      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/70 p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3 animate-in fade-in duration-150">
          {/* Bank Shortfalls Detail */}
          {canSeeBanks && (
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <Landmark className="h-4 w-4 text-rose-600" />
                  <span>{isAr ? 'عجز الأرصدة البنكية للشيكات والأقساط' : 'Bank Insufficient Funds'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => navigateToTarget(onSelectModule, 'finance', 'banks')}
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isAr ? 'فتح البنوك' : 'Open Banks'}
                </button>
              </div>
              {bankData.hits?.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {bankData.hits.slice(0, 6).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => navigateToTarget(onSelectModule, 'finance', 'banks')}
                      className="w-full py-1.5 flex items-center justify-between gap-2 text-start hover:bg-rose-50/50 px-1.5 rounded-lg cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-900 truncate">
                          {isAr ? h.bankName : h.bankNameEn} • <span className="font-mono text-slate-500">{h.chequeNumber || h.txNumber}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">{h.dueDate}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-mono font-black text-[10px] shrink-0">
                        -{formatMoney(h.shortfallAmount)} {h.currency}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'الأرصدة البنكية تغطي الشيكات والأقساط القادمة.' : 'Bank balances cover upcoming cheques & installments.'}</span>
                </p>
              )}
            </div>
          )}

          {/* Supplier Dues Detail */}
          {canSeeSupplierDues && (
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <ArrowUpRight className="h-4 w-4 text-amber-600" />
                  <span>{isAr ? 'مستحقات الموردين (قريبة / متأخرة)' : 'Supplier Payments (Due / Overdue)'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'suppliers')}
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isAr ? 'المستحقات' : 'Open Dues'}
                </button>
              </div>
              {supOverdue.hits?.length > 0 || supDueSoon.hits?.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {[...(supOverdue.hits || []), ...(supDueSoon.hits || [])].slice(0, 6).map((h) => {
                    const isLate = (h.daysOverdue || 0) > 0;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'suppliers')}
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-start hover:bg-amber-50/50 px-1.5 rounded-lg cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-slate-900 truncate">
                            {h.partnerName} <span className="font-mono text-slate-400 text-[10px]">{h.docNumber}</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {h.dueDate} •{' '}
                            <span className={isLate ? 'text-rose-600 font-bold' : 'text-amber-600 font-bold'}>
                              {isLate ? (isAr ? `متأخر ${h.daysOverdue}ي` : `${h.daysOverdue}d overdue`) : (isAr ? `خلال ${h.daysUntilDue}ي` : `in ${h.daysUntilDue}d`)}
                            </span>
                          </div>
                        </div>
                        <span className="font-mono font-black text-[11px] text-slate-800 shrink-0">
                          {formatMoney(h.remainingAmount)} {h.currency}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'لا توجد مستحقات موردين قريبة أو متأخرة.' : 'No supplier payments due soon or overdue.'}</span>
                </p>
              )}
            </div>
          )}

          {/* Client Collections Detail */}
          {canSeeClientDues && (
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <ArrowDownLeft className="h-4 w-4 text-sky-600" />
                  <span>{isAr ? 'تحصيلات العملاء (قريبة / متأخرة)' : 'Client Collections (Due / Overdue)'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'clients')}
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isAr ? 'التحصيلات' : 'Open Dues'}
                </button>
              </div>
              {cliOverdue.hits?.length > 0 || cliDueSoon.hits?.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {[...(cliOverdue.hits || []), ...(cliDueSoon.hits || [])].slice(0, 6).map((h) => {
                    const isLate = (h.daysOverdue || 0) > 0;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'finance', 'dues_tracking', 'clients')}
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-start hover:bg-sky-50/50 px-1.5 rounded-lg cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-slate-900 truncate">
                            {h.partnerName} <span className="font-mono text-slate-400 text-[10px]">{h.docNumber}</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {h.dueDate} •{' '}
                            <span className={isLate ? 'text-rose-600 font-bold' : 'text-sky-600 font-bold'}>
                              {isLate ? (isAr ? `متأخر ${h.daysOverdue}ي` : `${h.daysOverdue}d overdue`) : (isAr ? `خلال ${h.daysUntilDue}ي` : `in ${h.daysUntilDue}d`)}
                            </span>
                          </div>
                        </div>
                        <span className="font-mono font-black text-[11px] text-slate-800 shrink-0">
                          {formatMoney(h.remainingAmount)} {h.currency}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'لا توجد تحصيلات عملاء قريبة أو متأخرة.' : 'No client collections due soon or overdue.'}</span>
                </p>
              )}
            </div>
          )}

          {/* Low Stock Detail */}
          {canSeeAnyStock && (
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <Package className="h-4 w-4 text-amber-600" />
                  <span>{isAr ? 'الأصناف والمنتج التام قرب الحد الأدنى' : 'Items & FG Approaching Minimum'}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    navigateToTarget(
                      onSelectModule,
                      canSeeRawStock ? 'purchases' : 'production',
                      canSeeRawStock ? 'stock' : 'fg_balances'
                    )
                  }
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isAr ? 'الأرصدة' : 'Open Stock'}
                </button>
              </div>
              {stockHits.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {stockHits.slice(0, 6).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => navigateToTarget(onSelectModule, h.targetModule, h.targetTab)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 text-start hover:bg-amber-50/50 px-1.5 rounded-lg cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-900 truncate flex items-center gap-1.5">
                          {(h.severity === 'out_of_stock' || h.severity === 'critical') && (
                            <AlertTriangle className="h-3 w-3 text-rose-600 shrink-0" />
                          )}
                          <span className="truncate">{isAr ? h.nameAr : h.nameEn}</span>
                          <span className="text-[9px] px-1 rounded bg-slate-100 text-slate-500 uppercase">
                            {h.itemKind}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {h.onHand} / {h.threshold} {h.unit}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase shrink-0 ${
                          h.severity === 'out_of_stock' || h.severity === 'critical'
                            ? 'bg-rose-100 text-rose-800'
                            : h.severity === 'reorder'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {h.severity}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'جميع أرصدة الخامات والمنتج التام فوق الحد الأدنى.' : 'All raw materials & FG levels are above minimum.'}</span>
                </p>
              )}
            </div>
          )}

          {/* HR Alerts Detail */}
          {canSeeAnyHr && (
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2 md:col-span-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-indigo-600" />
                  <span>{isAr ? 'تنبيهات الموارد البشرية (مستندات / تأمين طبي / إجازات)' : 'HR Alerts (Docs / Medical Insurance / Leaves)'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => navigateToTarget(onSelectModule, 'hr', 'employees')}
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isAr ? 'فتح الموارد البشرية' : 'Open HR'}
                </button>
              </div>
              {hrTotalCount > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                  {canSeeHrDocs && (
                    <div className="border border-slate-100 bg-slate-50/60 rounded-xl p-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'hr', 'employees')}
                        className="w-full flex items-center justify-between text-[11px] font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
                      >
                        <span>{isAr ? 'مستندات موظفين' : 'Employee Docs'}</span>
                        <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${hrDocsData.criticalCount > 0 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                          {hrDocsData.count || 0}
                        </span>
                      </button>
                      {(hrDocsData.hits || []).slice(0, 3).map((h) => (
                        <div key={h.id} className="text-[10px] text-slate-600 flex items-center justify-between gap-1 truncate">
                          <span className="truncate">{isAr ? `${h.employeeNameAr} — ${h.docLabelAr}` : `${h.employeeNameEn} — ${h.docLabelEn}`}</span>
                          <span className={h.daysRemaining < 0 ? 'text-rose-600 font-bold shrink-0' : 'text-amber-700 font-semibold shrink-0'}>
                            {h.daysRemaining < 0 ? `${h.daysRemaining}d` : `+${h.daysRemaining}d`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {canSeeHrInsurance && (
                    <div className="border border-slate-100 bg-slate-50/60 rounded-xl p-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'hr', 'hr_insurance', 'medical')}
                        className="w-full flex items-center justify-between text-[11px] font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
                      >
                        <span>{isAr ? 'تجديد التأمين الطبي' : 'Medical Renewals'}</span>
                        <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${hrInsData.criticalCount > 0 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                          {hrInsData.count || 0}
                        </span>
                      </button>
                      {(hrInsData.hits || []).slice(0, 3).map((h) => (
                        <div key={h.id} className="text-[10px] text-slate-600 flex items-center justify-between gap-1 truncate">
                          <span className="truncate">{isAr ? h.employeeNameAr : h.employeeNameEn}</span>
                          <span className={h.daysRemaining < 0 ? 'text-rose-600 font-bold shrink-0' : 'text-amber-700 font-semibold shrink-0'}>
                            {h.expiryDate}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {canSeeHrLeaves && (
                    <div className="border border-slate-100 bg-slate-50/60 rounded-xl p-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'hr', 'hr_attendance', 'leaves')}
                        className="w-full flex items-center justify-between text-[11px] font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
                      >
                        <span>{isAr ? 'إجازات معلقة' : 'Pending Leaves'}</span>
                        <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-indigo-100 text-indigo-800">
                          {hrLeavesData.count || 0}
                        </span>
                      </button>
                      {(hrLeavesData.hits || []).slice(0, 3).map((h) => (
                        <div key={h.id} className="text-[10px] text-slate-600 flex items-center justify-between gap-1 truncate">
                          <span className="truncate">{isAr ? h.employeeNameAr : h.employeeNameEn}</span>
                          <span className="text-indigo-700 font-semibold shrink-0">
                            {h.daysCount}{isAr ? 'ي' : 'd'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {canSeeHrPayroll && (
                    <div className="border border-slate-100 bg-slate-50/60 rounded-xl p-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => navigateToTarget(onSelectModule, 'hr', 'hr_payroll', 'run')}
                        className="w-full flex items-center justify-between text-[11px] font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
                      >
                        <span>{isAr ? 'مسيرات الرواتب' : 'Payroll Runs'}</span>
                        <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-emerald-100 text-emerald-800">
                          {hrPayrollData.count || 0}
                        </span>
                      </button>
                      {(hrPayrollData.hits || []).slice(0, 3).map((h) => (
                        <div key={h.id} className="text-[10px] text-slate-600 flex items-center justify-between gap-1 truncate">
                          <span className="font-mono">{h.monthKey}</span>
                          <span className="text-amber-700 font-semibold shrink-0 uppercase">
                            {h.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'لا توجد مستندات منتهية أو تأمينات قريبة التجديد أو إجازات معلقة.' : 'No expiring docs, medical renewals, or pending leaves.'}</span>
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  DollarSign,
  ExternalLink,
  Flame,
  Gauge,
  Globe,
  HardDrive,
  Info,
  Layers,
  RefreshCw,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  getSessionQuotaAttribution,
  subscribeSessionQuotaAttribution,
} from '../utils/firebaseQuotaTelemetry';
import PeacockLoader from './PeacockLoader';

function formatNumber(n, isAr) {
  const num = Number(n || 0);
  return num.toLocaleString(isAr ? 'en-US' : 'en-US');
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  const val = b / 1024 ** idx;
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
}

function formatUsd(val) {
  const num = Number(val || 0);
  if (num === 0) return '$0.00';
  if (num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(2)}`;
}

function getTierColors(pct) {
  const v = Number(pct || 0);
  if (v >= 95) {
    return {
      bar: 'bg-rose-500',
      badge: 'bg-rose-100 text-rose-800 border-rose-200',
      text: 'text-rose-700',
      surface: 'border-rose-200 bg-rose-50/50',
    };
  }
  if (v >= 70) {
    return {
      bar: 'bg-amber-500',
      badge: 'bg-amber-100 text-amber-800 border-amber-200',
      text: 'text-amber-700',
      surface: 'border-amber-200 bg-amber-50/50',
    };
  }
  return {
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    text: 'text-emerald-700',
    surface: 'border-slate-200 bg-slate-50/70',
  };
}

function ServiceGaugeCard({
  icon: Icon,
  title,
  subtitle,
  primaryValue,
  limitLabel,
  pct,
  mtdLabel,
  mtdUsd,
  isAr,
}) {
  const colors = getTierColors(pct);
  const clampedWidth = Math.min(100, Math.max(0, Number(pct || 0)));

  return (
    <div className={`rounded-2xl border p-3.5 transition-colors ${colors.surface}`}>
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs shrink-0">
            <Icon className={`h-4 w-4 ${colors.text}`} />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-800 truncate">{title}</div>
            <div className="text-[11px] text-slate-500 truncate">{subtitle}</div>
          </div>
        </div>
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border shrink-0 ${colors.badge}`}>
          {Number(pct || 0).toFixed(1)}%
        </span>
      </div>

      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="text-lg font-black text-slate-900 tabular-nums">{primaryValue}</span>
        <span className="text-[11px] font-semibold text-slate-500">{limitLabel}</span>
      </div>

      <div className="h-2 w-full rounded-full bg-slate-200/80 overflow-hidden mb-2">
        <div
          className={`h-full rounded-full transition-all duration-300 ${colors.bar}`}
          style={{ width: `${clampedWidth}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
        <span className="truncate">{mtdLabel}</span>
        <span className="font-bold text-slate-800 shrink-0">
          {isAr ? 'تكلفة إضافية:' : 'Est. Overage:'} {formatUsd(mtdUsd)}
        </span>
      </div>
    </div>
  );
}

export default function FirebaseQuotaModal({
  isOpen,
  onClose,
  snapshot,
  loading,
  errorText,
  onRefresh,
  isAr,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [sessionStats, setSessionStats] = useState(() => getSessionQuotaAttribution());
  const [insightTab, setInsightTab] = useState('server'); // 'server' | 'session'

  // Sync native <dialog> showModal / close state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
    return undefined;
  }, [isOpen]);

  // Fallback light-dismiss outside click for browsers without HTMLDialogElement.prototype.closedBy
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined;

    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Subscribe to live session telemetry while modal is open
  useEffect(() => {
    if (!isOpen) return undefined;
    setSessionStats(getSessionQuotaAttribution());
    return subscribeSessionQuotaAttribution((next) => setSessionStats(next));
  }, [isOpen]);

  const summary = snapshot?.summary || {};
  const peakPct = Number(summary.peakUtilizationPct || 0);
  const peakColors = getTierColors(peakPct);
  const fs = snapshot?.firestore || {};
  const fnUsage = snapshot?.functionsUsage || {};
  const hosting = snapshot?.hostingUsage || {};

  const lastSyncedStr = snapshot?.fetchedAtIso
    ? new Date(snapshot.fetchedAtIso).toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

  const setupBlocked = snapshot && snapshot.ok === false;
  const projectId = snapshot?.projectId || 'al-tawoos-erp';
  const firebaseUsageUrl = `https://console.firebase.google.com/project/${projectId}/usage`;
  const firestoreUsageUrl = `https://console.firebase.google.com/project/${projectId}/firestore/usage`;
  const functionsConsoleUrl = `https://console.firebase.google.com/project/${projectId}/functions`;
  const gcpBillingUrl = `https://console.cloud.google.com/billing?project=${projectId}`;

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      dir={isAr ? 'rtl' : 'ltr'}
      className="m-auto w-[min(1040px,calc(100vw-1.5rem))] max-h-[90dvh] rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl p-0 overflow-hidden open:flex open:flex-col"
    >
      {/* Modal Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 shrink-0">
            <Gauge className="h-5 w-5 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <h1 id={titleId} className="text-base sm:text-lg font-black tracking-tight truncate">
              {isAr ? 'مراقب حصة واستهلاك Firebase' : 'Firebase Quota & Consumption Monitor'}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 mt-0.5">
              <span className="px-2 py-0.5 rounded-md bg-white/10 font-mono font-semibold">
                {snapshot?.projectId || 'al-tawoos-erp'}
              </span>
              {snapshot?.windows?.ptDateKey && (
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3 text-amber-300" />
                  {isAr
                    ? `يوم الحصة (توقيت المحيط الهادئ): ${snapshot.windows.ptDateKey}`
                    : `Quota Day (PT): ${snapshot.windows.ptDateKey}`}
                </span>
              )}
              <span className="text-slate-400">•</span>
              <span>
                {isAr ? `آخر تحديث: ${lastSyncedStr}` : `Synced: ${lastSyncedStr}`}
                {snapshot?.cacheHit ? (isAr ? ' (مخزن مؤقتاً)' : ' (Cached)') : ''}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={firebaseUsageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 text-xs font-bold text-amber-200 border border-amber-300/30 transition"
          >
            <span>{isAr ? 'لوحة Firebase الرسمية' : 'Firebase Console'}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            disabled={loading}
            onClick={() => onRefresh(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 text-xs font-bold text-white border border-white/15 transition cursor-pointer"
          >
            {loading ? (
              <PeacockLoader size="xxs" inline variant="white" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{isAr ? 'تحديث الآن' : 'Refresh Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white border border-white/15 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-slate-50/40">
        {/* Direct Console Shortcuts Strip (Zero Setup) */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <span className="text-xs font-extrabold text-slate-700">
            {isAr ? 'روابط مباشرة لوحدة تحكم Firebase / Google Cloud:' : 'Direct Console Shortcuts:'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={firebaseUsageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold transition"
            >
              <span>{isAr ? 'الاستهلاك والفوترة' : 'Usage & Billing'}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={firestoreUsageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-[11px] font-bold transition"
            >
              <span>{isAr ? 'حصة وحجم Firestore' : 'Firestore Usage & Storage'}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={functionsConsoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-[11px] font-bold transition"
            >
              <span>{isAr ? 'الدوال السحابية' : 'Cloud Functions'}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={gcpBillingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-bold transition"
            >
              <span>{isAr ? 'فوترة Google Cloud' : 'GCP Billing'}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Error or IAM Setup Notice */}
        {(errorText || setupBlocked) && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 space-y-2">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-sm font-extrabold">
                  {setupBlocked
                    ? isAr
                      ? 'يتطلب ربط صلاحيات Google Cloud Monitoring'
                      : 'Google Cloud Monitoring Permission / API Setup Required'
                    : isAr
                      ? 'تعذر الاتصال بخدمة المراقبة'
                      : 'Unable to fetch monitoring telemetry'}
                </div>
                <p className="text-xs leading-relaxed text-amber-900">
                  {setupBlocked
                    ? isAr
                      ? snapshot.messageAr
                      : snapshot.messageEn
                    : errorText}
                </p>
                {snapshot?.setupUrl && (
                  <a
                    href={snapshot.setupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-900 text-white text-xs font-bold hover:bg-amber-800 transition"
                  >
                    <span>
                      {isAr
                        ? 'فتح إعدادات Google Cloud Console'
                        : 'Open Google Cloud Console Setup'}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Top Summary Strip */}
        {snapshot?.ok && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Peak Utilization */}
            <div className={`rounded-2xl border p-4 bg-white shadow-2xs ${peakColors.surface}`}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-extrabold text-slate-600 flex items-center gap-1.5">
                  <Flame className={`h-4 w-4 ${peakColors.text}`} />
                  {isAr ? 'ذروة استهلاك الباقة المجانية' : 'Peak Free-Tier Utilization'}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-black border ${peakColors.badge}`}>
                  {summary.statusLevel === 'critical'
                    ? isAr
                      ? 'تجاوز / حرج'
                      : 'Over / Critical'
                    : summary.statusLevel === 'warning'
                      ? isAr
                        ? 'تنبيه'
                        : 'Warning'
                      : isAr
                        ? 'آمن'
                        : 'Healthy'}
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900 tabular-nums mb-1.5">
                {peakPct.toFixed(1)}%
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden mb-2">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${peakColors.bar}`}
                  style={{ width: `${Math.min(100, Math.max(0, peakPct))}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-600 font-semibold truncate">
                {isAr ? 'المؤثر الأعلى:' : 'Top bottleneck:'}{' '}
                <span className="text-slate-900 font-bold">
                  {isAr ? summary.bottleneckLabelAr : summary.bottleneckLabelEn}
                </span>
              </div>
            </div>

            {/* Estimated Blaze Overage USD */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-extrabold text-slate-600 flex items-center gap-1.5">
                  <DollarSign className="h-4 w-4 text-indigo-600" />
                  {isAr ? 'تقدير تكلفة التجاوز (Blaze USD)' : 'Estimated Blaze Overage (USD)'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  USD
                </span>
              </div>
              <div className="flex items-baseline gap-3 mb-1.5">
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {isAr ? 'منذ بداية الشهر' : 'Month-to-Date'}
                  </div>
                  <div className="text-2xl font-black text-slate-900 tabular-nums">
                    {formatUsd(summary.mtdEstimatedOverageUsd)}
                  </div>
                </div>
                <div className="h-8 w-px bg-slate-200" />
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {isAr ? 'اليوم (PT)' : 'Today (PT)'}
                  </div>
                  <div className="text-base font-extrabold text-slate-700 tabular-nums">
                    {formatUsd(summary.todayEstimatedOverageUsd)}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                {isAr
                  ? 'تقدير استرشادي بأسعار Blaze القياسية بالدولار (قد تطبق فروق طفيفة لإقليم الشرق الأوسط).'
                  : 'Baseline Blaze USD estimate ($0.06/100K reads, $0.18/100K writes; regional premiums may apply).'}
              </p>
            </div>

            {/* Live Connections & Telemetry Caveat */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-extrabold text-slate-600 flex items-center gap-1.5">
                  <Activity className="h-4 w-4 text-emerald-600" />
                  {isAr ? 'الاتصالات النشطة ودقة المراقبة' : 'Live Connections & Telemetry'}
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
              </div>
              <div className="flex items-baseline gap-3 mb-1.5">
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {isAr ? 'متصل حالياً' : 'Active Now'}
                  </div>
                  <div className="text-2xl font-black text-slate-900 tabular-nums">
                    {formatNumber(fs.activeConnectionsLatest, isAr)}
                  </div>
                </div>
                <div className="h-8 w-px bg-slate-200" />
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {isAr ? 'ذروة آخر ساعة' : '1h Peak'}
                  </div>
                  <div className="text-base font-extrabold text-slate-700 tabular-nums">
                    {formatNumber(fs.activeConnectionsPeak1h, isAr)}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                {isAr
                  ? 'أرقام Google Cloud Monitoring تتأخر 1–4 دقائق وتُصفر يومياً في منتصف ليل PT. الكاش كل 30 دقيقة.'
                  : 'Cloud Monitoring lags ~1–4 min and resets daily at Midnight Pacific Time. Auto-cached 30 min.'}
              </p>
            </div>
          </div>
        )}

        {/* Per-Service Quota Progress Grid */}
        {snapshot?.ok && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
                {isAr ? 'تفصيل استهلاك الخدمات (اليوم / الشهر)' : 'Service Quota Breakdown (Today PT / Month-to-Date)'}
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <HardDrive className="h-3.5 w-3.5 text-slate-400" />
                {isAr
                  ? 'حجم تخزين Firestore يُحدّث يومياً في وحدة تحكم Firebase'
                  : 'Firestore storage footprint updates daily in Firebase Console'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <ServiceGaugeCard
                icon={Database}
                title={isAr ? 'قراءات Firestore (اليوم)' : 'Firestore Reads (Today)'}
                subtitle={isAr ? 'مقابل 50,000 قراءة مجانية/يوم' : 'vs 50,000 free reads/day'}
                primaryValue={formatNumber(fs.reads?.today, isAr)}
                limitLabel={`/ ${formatNumber(fs.reads?.dailyFreeLimit || 50000, isAr)}`}
                pct={fs.reads?.todayPct || 0}
                mtdLabel={
                  isAr
                    ? `الشهر: ${formatNumber(fs.reads?.mtdTotal, isAr)}`
                    : `MTD: ${formatNumber(fs.reads?.mtdTotal, isAr)} reads`
                }
                mtdUsd={fs.reads?.mtdEstimatedUsd || 0}
                isAr={isAr}
              />

              <ServiceGaugeCard
                icon={Layers}
                title={isAr ? 'كتابات Firestore (اليوم)' : 'Firestore Writes (Today)'}
                subtitle={isAr ? 'مقابل 20,000 كتابة مجانية/يوم' : 'vs 20,000 free writes/day'}
                primaryValue={formatNumber(fs.writes?.today, isAr)}
                limitLabel={`/ ${formatNumber(fs.writes?.dailyFreeLimit || 20000, isAr)}`}
                pct={fs.writes?.todayPct || 0}
                mtdLabel={
                  isAr
                    ? `الشهر: ${formatNumber(fs.writes?.mtdTotal, isAr)}`
                    : `MTD: ${formatNumber(fs.writes?.mtdTotal, isAr)} writes`
                }
                mtdUsd={fs.writes?.mtdEstimatedUsd || 0}
                isAr={isAr}
              />

              <ServiceGaugeCard
                icon={AlertTriangle}
                title={isAr ? 'حذف Firestore (اليوم)' : 'Firestore Deletes (Today)'}
                subtitle={isAr ? 'مقابل 20,000 حذف مجاني/يوم' : 'vs 20,000 free deletes/day'}
                primaryValue={formatNumber(fs.deletes?.today, isAr)}
                limitLabel={`/ ${formatNumber(fs.deletes?.dailyFreeLimit || 20000, isAr)}`}
                pct={fs.deletes?.todayPct || 0}
                mtdLabel={
                  isAr
                    ? `الشهر: ${formatNumber(fs.deletes?.mtdTotal, isAr)}`
                    : `MTD: ${formatNumber(fs.deletes?.mtdTotal, isAr)} deletes`
                }
                mtdUsd={fs.deletes?.mtdEstimatedUsd || 0}
                isAr={isAr}
              />

              <ServiceGaugeCard
                icon={Server}
                title={isAr ? 'الدوال السحابية (الشهر)' : 'Cloud Functions (MTD)'}
                subtitle={isAr ? 'مقابل 2,000,000 استدعاء مجاني/شهر' : 'vs 2,000,000 free invocations/mo'}
                primaryValue={formatNumber(fnUsage.mtdInvocations, isAr)}
                limitLabel="/ 2,000,000"
                pct={fnUsage.mtdPct || 0}
                mtdLabel={
                  isAr
                    ? `اليوم: ${formatNumber(fnUsage.todayInvocations, isAr)}`
                    : `Today (PT): ${formatNumber(fnUsage.todayInvocations, isAr)} calls`
                }
                mtdUsd={fnUsage.mtdEstimatedUsd || 0}
                isAr={isAr}
              />

              <ServiceGaugeCard
                icon={Globe}
                title={isAr ? 'استضافة الويب Hosting (الشهر)' : 'Firebase Hosting Egress (MTD)'}
                subtitle={isAr ? 'مقابل 10 GiB مجاني/شهر' : 'vs 10 GiB free bandwidth/mo'}
                primaryValue={formatBytes(hosting.mtdBytes)}
                limitLabel="/ 10 GiB"
                pct={hosting.mtdPct || 0}
                mtdLabel={
                  isAr
                    ? `اليوم: ${formatBytes(hosting.todayBytes)}`
                    : `Today (PT): ${formatBytes(hosting.todayBytes)}`
                }
                mtdUsd={hosting.mtdEstimatedUsd || 0}
                isAr={isAr}
              />
            </div>
          </div>
        )}

        {/* ERP Tasks & Actions Consumption Insights */}
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50">
            <div>
              <h2 className="text-sm font-black text-slate-900">
                {isAr
                  ? 'تحليل المهام والإجراءات الأكثر استهلاكاً في النظام'
                  : 'Top Consuming ERP Tasks & Actions Breakdown'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? 'رؤية مجمعة لمهام السيرفر المجدولة والتنفيذية + استهلاك شاشات المتصفح في جلستك الحالية'
                  : 'Server Cloud Functions ranked project-wide alongside live Firestore reads by ERP screen in your active session'}
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-200/80 p-1">
              <button
                type="button"
                onClick={() => setInsightTab('server')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  insightTab === 'server'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr ? 'مهام السيرفر والجدولة (كل المستخدمين)' : 'Server Tasks & Jobs (All Users)'}
              </button>
              <button
                type="button"
                onClick={() => setInsightTab('session')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  insightTab === 'session'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr ? 'شاشات جلستك الحالية (بدون كلفة إضافية)' : 'Current Session Screens (Zero-Cost)'}
              </button>
            </div>
          </div>

          {insightTab === 'server' ? (
            <div className="p-4 space-y-4">
              {!snapshot?.ok ? (
                <div className="text-xs text-slate-500 py-6 text-center">
                  {isAr
                    ? 'تظهر إحصائيات مهام السيرفر بمجرد تفعيل صلاحية Cloud Monitoring.'
                    : 'Server task breakdown appears once Cloud Monitoring telemetry is accessible.'}
                </div>
              ) : (
                <>
                  {/* Category Share Pills */}
                  {Array.isArray(fnUsage.categories) && fnUsage.categories.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {fnUsage.categories.map((cat) => (
                        <div
                          key={cat.category}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-800 mb-1">
                            <span className="truncate">{isAr ? cat.labelAr : cat.labelEn}</span>
                            <span className="text-indigo-700 shrink-0">{cat.mtdSharePct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden mb-1">
                            <div
                              className="h-full rounded-full bg-indigo-500"
                              style={{ width: `${Math.min(100, cat.mtdSharePct)}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>
                              {isAr
                                ? `الشهر: ${formatNumber(cat.mtdInvocations, isAr)}`
                                : `MTD: ${formatNumber(cat.mtdInvocations, isAr)}`}
                            </span>
                            <span>
                              {isAr
                                ? `اليوم: ${formatNumber(cat.todayInvocations, isAr)}`
                                : `Today: ${formatNumber(cat.todayInvocations, isAr)}`}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Ranked Table of ERP Server Tasks */}
                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100/90 text-slate-600 font-extrabold border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2.5 text-start">{isAr ? 'المهمة / الإجراء في النظام' : 'ERP Task / Action'}</th>
                          <th className="px-3 py-2.5 text-start">{isAr ? 'القسم' : 'Domain'}</th>
                          <th className="px-3 py-2.5 text-end">{isAr ? 'اليوم (PT)' : 'Today (PT)'}</th>
                          <th className="px-3 py-2.5 text-end">{isAr ? 'منذ بداية الشهر' : 'MTD Calls'}</th>
                          <th className="px-3 py-2.5 text-end">{isAr ? 'أخطاء' : 'Errors'}</th>
                          <th className="px-3 py-2.5 text-end">{isAr ? 'النسبة' : 'Share'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(fnUsage.topTasks || []).length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                              {isAr
                                ? 'لا توجد استدعاءات مسجلة في هذه الفترة.'
                                : 'No Cloud Function executions recorded in this window yet.'}
                            </td>
                          </tr>
                        ) : (
                          fnUsage.topTasks.map((task) => (
                            <tr key={task.functionName} className="hover:bg-slate-50/80">
                              <td className="px-3 py-2">
                                <div className="font-bold text-slate-900">
                                  {isAr ? task.labelAr : task.labelEn}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400">
                                  {task.functionName}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-semibold">
                                  {isAr ? task.categoryLabelAr : task.categoryLabelEn}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-end font-bold text-slate-800 tabular-nums">
                                {formatNumber(task.todayInvocations, isAr)}
                              </td>
                              <td className="px-3 py-2 text-end font-extrabold text-slate-900 tabular-nums">
                                {formatNumber(task.mtdInvocations, isAr)}
                              </td>
                              <td className="px-3 py-2 text-end tabular-nums">
                                {task.mtdErrors > 0 ? (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">
                                    {formatNumber(task.mtdErrors, isAr)}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-end">
                                <div className="inline-flex items-center gap-1.5">
                                  <div className="w-12 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-emerald-500"
                                      style={{ width: `${Math.min(100, task.mtdSharePct)}%` }}
                                    />
                                  </div>
                                  <span className="font-bold text-slate-700 w-10 text-end tabular-nums">
                                    {task.mtdSharePct}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {/* Info banner */}
              <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2.5 text-[11px] text-sky-900">
                <Info className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
                <span>
                  {isAr
                    ? 'تقيس هذه القائمة استهلاك جلستك الحالية في المتصفح فقط (في الذاكرة بدون أي كتابات في Firestore) لمعرفة أي شاشات وجداول تحمل مستندات أكثر.'
                    : 'Tracks your active browser session purely in memory (zero Firestore writes) to highlight which ERP screens and collections pull the most documents.'}
                </span>
              </div>

              {/* Session KPI row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-500">
                    {isAr ? 'مستندات من السيرفر' : 'Server Docs Read'}
                  </div>
                  <div className="text-lg font-black text-slate-900 tabular-nums">
                    {formatNumber(sessionStats.totalServerDocsRead, isAr)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-500">
                    {isAr ? 'مستندات من الكاش المحلي' : 'IndexedDB Cache Saved'}
                  </div>
                  <div className="text-lg font-black text-emerald-700 tabular-nums">
                    {formatNumber(sessionStats.totalCacheDocsRead, isAr)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-500">
                    {isAr ? 'مستمعات حية مفتوحة' : 'Live Listeners Open'}
                  </div>
                  <div className="text-lg font-black text-indigo-700 tabular-nums">
                    {formatNumber(sessionStats.activeListenersCount, isAr)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-500">
                    {isAr ? 'سجلات محملة بالذاكرة' : 'Held Docs in Memory'}
                  </div>
                  <div className="text-lg font-black text-slate-900 tabular-nums">
                    {formatNumber(sessionStats.totalHeldDocs, isAr)}
                  </div>
                </div>
              </div>

              {/* Two side-by-side ranked lists: Modules + Collections */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 text-xs font-extrabold text-slate-700">
                    {isAr ? 'أكثر الشاشات استهلاكاً (جلستك)' : 'Top Consuming ERP Screens (Session)'}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {sessionStats.byModule.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 text-center">
                        {isAr ? 'تصفح الشاشات لتسجيل القراءات...' : 'Navigate ERP screens to capture reads...'}
                      </div>
                    ) : (
                      sessionStats.byModule.map((m) => (
                        <div key={m.moduleId} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {isAr ? m.labelAr : m.labelEn}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {isAr
                                ? `مستمعات نشطة: ${m.activeListenerCount} • محمل: ${formatNumber(m.heldDocsCount, isAr)}`
                                : `Live listeners: ${m.activeListenerCount} • Held: ${formatNumber(m.heldDocsCount, isAr)}`}
                            </div>
                          </div>
                          <div className="text-end shrink-0">
                            <div className="font-black text-slate-900 tabular-nums">
                              {formatNumber(m.serverDocsRead, isAr)}{' '}
                              <span className="text-[10px] font-semibold text-slate-500">
                                ({m.sharePct}%)
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700">
                              {isAr ? `كاش: ${formatNumber(m.cacheDocsRead, isAr)}` : `Cache: ${formatNumber(m.cacheDocsRead, isAr)}`}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 text-xs font-extrabold text-slate-700">
                    {isAr ? 'أكثر الجداول قراءة (Collections)' : 'Top Firestore Collections (Session)'}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {sessionStats.byCollection.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 text-center">
                        {isAr ? 'لا توجد قراءات مسجلة بعد.' : 'No collection activity captured yet.'}
                      </div>
                    ) : (
                      sessionStats.byCollection.map((c) => (
                        <div key={c.collectionName} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {isAr ? c.labelAr : c.labelEn}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {c.collectionName}
                            </div>
                          </div>
                          <div className="text-end shrink-0">
                            <div className="font-black text-slate-900 tabular-nums">
                              {formatNumber(c.serverDocsRead, isAr)}{' '}
                              <span className="text-[10px] font-semibold text-slate-500">
                                ({c.sharePct}%)
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {isAr ? `كاش: ${formatNumber(c.cacheDocsRead, isAr)}` : `Cache: ${formatNumber(c.cacheDocsRead, isAr)}`}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

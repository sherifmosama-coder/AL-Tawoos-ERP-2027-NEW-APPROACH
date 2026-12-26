import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  X,
  ChevronLeft,
  ChevronRight,
  Pause,
} from 'lucide-react';

/**
 * Upgraded In-App Toast & Notification Stack (#9):
 * - 15-second smooth countdown progress bar with pause-on-hover indicator
 * - Semantic accent dots & pills aligned with DESIGN.md (The Brand Blue Rule)
 * - Safe positioning beneath sticky header height (`--erp-header-height`)
 * - Crisp RTL / LTR mirroring and direct quick-action CTA button
 */
export default function InAppAlertToast({
  alerts = [],
  onDismiss = () => {},
  onNavigate = () => {},
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  if (!alerts || alerts.length === 0) return null;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="no-print fixed top-[calc(var(--erp-header-height,64px)+8px)] inset-x-3 sm:inset-x-auto sm:end-5 sm:w-[376px] z-9999 flex flex-col gap-2.5 pointer-events-none"
    >
      {alerts.map((alert) => (
        <SingleToastItem
          key={alert.id}
          alert={alert}
          isAr={isAr}
          onDismiss={onDismiss}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  );
}

function getToastTone(alert) {
  const kind = String(alert?.kind || '').toLowerCase();
  const severity = String(alert?.severity || alert?.type || '').toLowerCase();

  if (severity === 'error' || severity === 'danger' || kind === 'error') {
    return {
      dotClass: 'bg-rose-500',
      barClass: 'bg-rose-500',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
      iconWrapClass: 'bg-rose-50 text-rose-600 border-rose-200',
      ctaClass: 'bg-rose-600 hover:bg-rose-700 text-white',
      labelAr: 'تنبيه هام',
      labelEn: 'Alert',
      Icon: AlertTriangle,
    };
  }
  if (kind === 'action_required' || severity === 'warning') {
    return {
      dotClass: 'bg-amber-500',
      barClass: 'bg-amber-500',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      iconWrapClass: 'bg-amber-50 text-amber-700 border-amber-200',
      ctaClass: 'bg-amber-600 hover:bg-amber-700 text-white',
      labelAr: 'إجراء مطلوب منك',
      labelEn: 'Action Required',
      Icon: AlertCircle,
    };
  }
  if (severity === 'success' || kind === 'success') {
    return {
      dotClass: 'bg-emerald-500',
      barClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      iconWrapClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      ctaClass: 'bg-[#014EA8] hover:bg-[#013f8a] text-white',
      labelAr: 'تم بنجاح',
      labelEn: 'Completed',
      Icon: CheckCircle2,
    };
  }
  // Default notification uses Royal Blue (#014EA8) per DESIGN.md Brand Blue Rule
  return {
    dotClass: 'bg-[#014EA8]',
    barClass: 'bg-[#014EA8]',
    badgeClass: 'bg-[#eef5fd] text-[#014EA8] border-[#b8d4f5]',
    iconWrapClass: 'bg-[#eef5fd] text-[#014EA8] border-[#b8d4f5]',
    ctaClass: 'bg-[#014EA8] hover:bg-[#013f8a] text-white',
    labelAr: 'إشعار جديد',
    labelEn: 'New Notification',
    Icon: Bell,
  };
}

function SingleToastItem({ alert, isAr, onDismiss, onNavigate }) {
  const DURATION_MS = 15000;
  const [timeLeft, setTimeLeft] = useState(DURATION_MS);
  const [isPaused, setIsPaused] = useState(false);
  const lastTickRef = useRef(Date.now());

  useEffect(() => {
    lastTickRef.current = Date.now();
    const interval = setInterval(() => {
      if (!isPaused) {
        const now = Date.now();
        const delta = now - lastTickRef.current;
        lastTickRef.current = now;

        setTimeLeft((prev) => {
          const next = prev - delta;
          if (next <= 0) {
            clearInterval(interval);
            onDismiss(alert.id);
            return 0;
          }
          return next;
        });
      } else {
        lastTickRef.current = Date.now();
      }
    }, 100);

    return () => clearInterval(interval);
  }, [isPaused, alert.id, onDismiss]);

  const progressPercent = Math.max(0, Math.min(100, (timeLeft / DURATION_MS) * 100));
  const tone = getToastTone(alert);
  const IconComp = tone.Icon;
  const title = isAr ? alert.title || alert.titleEn : alert.titleEn || alert.title;
  const message = isAr ? alert.message || alert.messageEn : alert.messageEn || alert.message;

  return (
    <div
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="pointer-events-auto erp-toast-enter relative overflow-hidden bg-white/96 backdrop-blur-md rounded-2xl border border-slate-200 shadow-[0_14px_34px_-12px_rgba(15,23,42,0.22)] p-3.5"
    >
      <div className="flex items-start gap-3">
        {/* Semantic Icon Box */}
        <div
          className={`w-9 h-9 rounded-xl border shrink-0 flex items-center justify-center ${tone.iconWrapClass}`}
        >
          <IconComp className="h-4 w-4" />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full border ${tone.badgeClass}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dotClass}`} />
              {isAr ? tone.labelAr : tone.labelEn}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums font-bold text-slate-400">
              {isPaused && <Pause className="w-2.5 h-2.5 text-slate-400" />}
              {Math.ceil(timeLeft / 1000)}s
            </span>
          </div>

          <h4 className="text-xs font-black text-slate-900 mt-1 truncate">{title}</h4>

          {message && (
            <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5 leading-relaxed font-medium">
              {message}
            </p>
          )}

          {/* Action CTAs */}
          <div className="flex items-center gap-2 mt-2.5">
            {alert.targetTab && (
              <button
                type="button"
                onClick={() => {
                  onNavigate(alert);
                  onDismiss(alert.id);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition shadow-xs cursor-pointer ${tone.ctaClass}`}
              >
                <span>{isAr ? 'معاينة واتخاذ إجراء' : 'View & Act'}</span>
                {isAr ? (
                  <ChevronLeft className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onDismiss(alert.id)}
              className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition cursor-pointer"
            >
              {isAr ? 'تجاهل' : 'Dismiss'}
            </button>
          </div>
        </div>

        {/* Dismiss Icon Button */}
        <button
          type="button"
          onClick={() => onDismiss(alert.id)}
          className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition shrink-0 cursor-pointer"
          title={isAr ? 'إغلاق' : 'Close'}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Smooth 15-Second Auto-Dismiss Progress Bar */}
      <div className="absolute bottom-0 inset-x-0 h-[3px] bg-slate-100 overflow-hidden">
        <div
          className={`h-full transition-all ease-linear ${tone.barClass}`}
          style={{
            width: `${progressPercent}%`,
            transitionDuration: '100ms',
          }}
        />
      </div>
    </div>
  );
}

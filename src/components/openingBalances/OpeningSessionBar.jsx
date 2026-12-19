import React, { useState } from 'react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Play,
  Pause,
  Send,
  ShieldCheck,
  Unlock,
  Clock,
  User,
} from 'lucide-react';
import MobileDeepLinkQrButton from '../MobileDeepLinkQrButton';
import { RowCommentButton } from '../comments';
import PeacockLoader from '../PeacockLoader';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_SESSIONS_COLLECTION,
  OPENING_SESSION_STATUSES,
  isOpeningAdmin,
} from '../../utils/openingBalancesSchema';

function formatTimestamp(ts, isAr) {
  if (!ts) return isAr ? 'لم يُحفظ بعد' : 'Not saved yet';
  try {
    const date = typeof ts?.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString(isAr ? 'ar-EG' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

/**
 * Persistent Session Tracker & Collaboration Bar displayed at the top of every Opening Balances tab.
 */
export default function OpeningSessionBar({
  tab,
  session,
  currentUser,
  isAr = true,
  onApproveAndPost,
  onUnlockForEdit,
  adminActionDisabled = true,
  adminActionHintAr = '',
  adminActionHintEn = '',
}) {
  const { showAlert, showToast } = useNotification();
  const [busy, setBusy] = useState(false);

  const isAdmin = isOpeningAdmin(currentUser);
  const statusKey = session?.status || 'draft';
  const statusMeta = OPENING_SESSION_STATUSES[statusKey] || OPENING_SESSION_STATUSES.draft;
  const isLocked = statusKey === 'posted_locked';
  const isPaused = Boolean(session?.isPaused);

  const completed = Math.max(0, Number(session?.completedItems) || 0);
  const total = Math.max(0, Number(session?.totalItems) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const mobileQrUrl =
    tab?.supportsMobileQr && typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}#opening_balances?module=opening_balances&subTab=${tab.id}&mobileCount=1`
      : '';

  const updateSession = async (patch, successMsgAr, successMsgEn) => {
    setBusy(true);
    try {
      await setDoc(
        doc(db, OPENING_SESSIONS_COLLECTION, tab.id),
        {
          tabId: tab.id,
          ...patch,
          lastActiveUserId: actorId,
          lastActiveUserName: actorName,
          lastSavedAt: serverTimestamp(),
          ...(session?.sessionStartedAt ? {} : { sessionStartedAt: serverTimestamp() }),
        },
        { merge: true }
      );
      showToast(isAr ? successMsgAr : successMsgEn);
    } catch (err) {
      console.error('Failed to update opening balance session:', err);
      showAlert({
        title: isAr ? 'تعذر تحديث حالة الجلسة' : 'Session Update Failed',
        message: err?.message || 'Could not update session state.',
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = () => {
    if (isLocked) return;
    if (isPaused) {
      updateSession(
        { isPaused: false, status: statusKey === 'draft' ? 'in_progress' : statusKey },
        'تم استئناف جلسة العمل',
        'Session resumed'
      );
    } else {
      updateSession(
        { isPaused: true, status: statusKey === 'draft' ? 'in_progress' : statusKey },
        'تم إيقاف الجلسة مؤقتاً وحفظ التقدم',
        'Session paused — progress saved'
      );
    }
  };

  const handleMarkReady = () => {
    if (isLocked) return;
    updateSession(
      { status: 'ready_for_review', isPaused: false },
      'تم إرسال التبويب لمراجعة واعتماد المدير العام',
      'Tab marked Ready for General Admin Review'
    );
  };

  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
      {/* Left: Status, Progress, Last Actor & Timestamp */}
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-black whitespace-nowrap ${statusMeta.badgeCls}`}
        >
          {isAr ? statusMeta.labelAr : statusMeta.labelEn}
        </span>

        {isPaused && !isLocked && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
            <Pause className="w-3 h-3" />
            {isAr ? 'موقوفة مؤقتاً' : 'Paused'}
          </span>
        )}

        <div className="flex items-center gap-2 min-w-[140px]">
          <div className="w-24 h-2 rounded-full bg-slate-200 overflow-hidden shrink-0">
            <div
              className="h-full bg-brand-600 rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono text-[11px] font-black text-slate-700 whitespace-nowrap tabular-nums">
            {completed} / {total || '—'}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[10px] font-semibold text-slate-500">
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <User className="w-3 h-3 text-slate-400" />
            {session?.lastActiveUserName || (isAr ? 'لا يوجد نشاط بعد' : 'No activity yet')}
          </span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono">
            <Clock className="w-3 h-3 text-slate-400" />
            {formatTimestamp(session?.lastSavedAt, isAr)}
          </span>
        </div>
      </div>

      {/* Right: Session Controls, Mobile QR, Comments, Admin Approval Slot */}
      <div className="flex flex-wrap items-center gap-2">
        {!isLocked && (
          <button
            type="button"
            disabled={busy}
            onClick={handleTogglePause}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer disabled:opacity-50"
          >
            {busy ? (
              <PeacockLoader size="xxs" inline />
            ) : isPaused ? (
              <Play className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Pause className="w-3.5 h-3.5 text-amber-600" />
            )}
            <span>
              {isPaused ? (isAr ? 'استئناف' : 'Resume') : isAr ? 'إيقاف مؤقت' : 'Pause'}
            </span>
          </button>
        )}

        {!isLocked && statusKey !== 'ready_for_review' && (
          <button
            type="button"
            disabled={busy}
            onClick={handleMarkReady}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-[11px] font-black text-sky-800 transition cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isAr ? 'جاهز للمراجعة' : 'Ready for Review'}</span>
          </button>
        )}

        {tab?.supportsMobileQr && mobileQrUrl && (
          <MobileDeepLinkQrButton
            targetUrl={mobileQrUrl}
            isAr={isAr}
            buttonLabelAr="QR للجرد"
            buttonLabelEn="Count QR"
            titleAr={`امسح لفتح تبويب (${tab.shortLabelAr}) على الموبايل`}
            titleEn={`Scan to open ${tab.shortLabelEn} on mobile`}
          />
        )}

        <RowCommentButton
          docId={`OB-SESSION-${tab.id}`}
          docNumber={`${isAr ? 'أرصدة افتتاحية' : 'Opening'} • ${isAr ? tab.shortLabelAr : tab.shortLabelEn}`}
          tab="opening_balances"
          module="opening_balances"
        />

        {isAdmin &&
          (isLocked ? (
            <button
              type="button"
              disabled={!onUnlockForEdit}
              onClick={onUnlockForEdit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-300 bg-violet-50 hover:bg-violet-100 text-[11px] font-black text-violet-800 transition cursor-pointer disabled:opacity-50"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{isAr ? 'فتح للتعديل' : 'Unlock to Edit'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={adminActionDisabled || !onApproveAndPost}
              onClick={onApproveAndPost}
              title={isAr ? adminActionHintAr : adminActionHintEn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-[11px] font-black transition cursor-pointer disabled:cursor-not-allowed shadow-2xs"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{isAr ? 'اعتماد وترحيل التبويب' : 'Approve & Post Tab'}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

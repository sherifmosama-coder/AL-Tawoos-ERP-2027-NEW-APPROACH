import React, { useState } from 'react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Send,
  ShieldCheck,
  Unlock,
  Clock,
  User,
} from 'lucide-react';
import MobileDeepLinkQrButton from '../MobileDeepLinkQrButton';
import { RowCommentButton } from '../comments';
import OpeningTabAttachmentsButton from './OpeningTabAttachmentsButton';
import { useNotification } from '../../context/NotificationContext';
import { createNotification } from '../../utils/notificationEngine';
import {
  OPENING_SESSIONS_COLLECTION,
  OPENING_SESSION_STATUSES,
  isOpeningAdmin,
  toOpeningRouteTabId,
} from '../../utils/openingBalancesSchema';

const SHORT_STATUS_LABELS = {
  draft: { ar: 'مسودة', en: 'Draft' },
  in_progress: { ar: 'قيد الإدخال', en: 'In Progress' },
  ready_for_review: { ar: 'للمراجعة', en: 'In Review' },
  posted_locked: { ar: 'مُرحّل ومقفل', en: 'Posted' },
  unlocked_for_edit: { ar: 'مفتوح', en: 'Unlocked' },
};

function formatTimestamp(ts, isAr) {
  if (!ts) return isAr ? 'غير محفوظ' : 'Unsaved';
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
 * Single-row Session Tracker & Action Bar for each Opening Balances sidebar tab.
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
  const shortStatus = SHORT_STATUS_LABELS[statusKey] || SHORT_STATUS_LABELS.draft;
  const isLocked = statusKey === 'posted_locked';

  const completed = Math.max(0, Number(session?.completedItems) || 0);
  const total = Math.max(0, Number(session?.totalItems) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const routeTabId = toOpeningRouteTabId(tab?.id);
  const mobileQrUrl =
    tab?.supportsMobileQr && routeTabId && typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}#${routeTabId}?module=opening_balances&mobileCount=1`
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
      return true;
    } catch (err) {
      console.error('Failed to update opening balance session:', err);
      showAlert({
        title: isAr ? 'فشل التحديث' : 'Update Failed',
        message: err?.message || 'Could not update session state.',
        variant: 'error',
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleMarkReady = async () => {
    if (isLocked) return;
    const ok = await updateSession(
      { status: 'ready_for_review' },
      'تم إرسال التبويب لمراجعة المدير العام',
      'Marked ready for review'
    );
    if (!ok) return;
    try {
      const targetTab = routeTabId || `ob_${tab.id}`;
      const tabLabelAr = tab?.shortLabelAr || tab?.labelAr || tab?.id;
      const tabLabelEn = tab?.shortLabelEn || tab?.labelEn || tab?.id;
      await createNotification({
        type: 'info',
        title: `أرصدة افتتاحية جاهزة للمراجعة: ${tabLabelAr}`,
        titleEn: `Opening Balances Ready for Review: ${tabLabelEn}`,
        message: `قام ${actorName} بتحويل تبويب (${tabLabelAr}) إلى جاهز للمراجعة والاعتماد.`,
        messageEn: `${actorName} marked (${tabLabelEn}) ready for General Admin review.`,
        targetModule: 'opening_balances',
        targetTab,
        targetRoles: ['general_admin'],
        includeGeneralAdmins: true,
        createdBy: actorId,
        createdByName: actorName,
      });
    } catch (notifErr) {
      console.error('Failed to send opening balance ready_for_review notification:', notifErr);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-slate-50 border border-slate-200">
      {/* Start: Status + Progress + Last Activity */}
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        <span
          title={isAr ? statusMeta.labelAr : statusMeta.labelEn}
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-black whitespace-nowrap ${statusMeta.badgeCls}`}
        >
          {isAr ? shortStatus.ar : shortStatus.en}
        </span>

        <div
          title={
            isAr
              ? `نسبة الإنجاز: ${pct}% (${completed} من ${total || 0})`
              : `Completion: ${pct}% (${completed} of ${total || 0})`
          }
          className="flex items-center gap-2"
        >
          <div className="w-20 h-1.5 rounded-full bg-slate-200 overflow-hidden shrink-0">
            <div
              className="h-full bg-brand-600 rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono text-[11px] font-black text-slate-700 whitespace-nowrap tabular-nums">
            {completed}/{total || '—'}
          </span>
        </div>

        <span
          title={isAr ? 'آخر مستخدم نشط' : 'Last active user'}
          className="hidden md:inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 whitespace-nowrap"
        >
          <User className="w-3 h-3 text-slate-400" />
          {session?.lastActiveUserName || '—'}
        </span>
        <span
          title={isAr ? 'آخر حفظ' : 'Last saved'}
          className="hidden md:inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-slate-500 whitespace-nowrap"
        >
          <Clock className="w-3 h-3 text-slate-400" />
          {formatTimestamp(session?.lastSavedAt, isAr)}
        </span>
      </div>

      {/* End: Actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        {!isLocked && statusKey !== 'ready_for_review' && (
          <button
            type="button"
            disabled={busy}
            onClick={handleMarkReady}
            title={
              isAr
                ? 'إرسال التبويب لمراجعة المدير العام'
                : 'Mark tab ready for General Admin review'
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-black text-sky-800 transition cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isAr ? 'للمراجعة' : 'Submit'}</span>
          </button>
        )}

        {tab?.supportsMobileQr && mobileQrUrl && (
          <MobileDeepLinkQrButton
            targetUrl={mobileQrUrl}
            isAr={isAr}
            buttonLabelAr="QR"
            buttonLabelEn="QR"
            titleAr={`فتح (${tab.shortLabelAr}) على الموبايل`}
            titleEn={`Open ${tab.shortLabelEn} on mobile`}
          />
        )}

        <OpeningTabAttachmentsButton
          tab={tab}
          currentUser={currentUser}
          isAr={isAr}
          isLocked={isLocked}
        />

        <RowCommentButton
          docId={`OB-SESSION-${tab.id}`}
          docNumber={`${isAr ? 'افتتاحي' : 'Opening'} • ${isAr ? tab.shortLabelAr : tab.shortLabelEn}`}
          tab={routeTabId || 'opening_balances'}
          module="opening_balances"
        />

        {isAdmin &&
          (isLocked ? (
            <button
              type="button"
              disabled={!onUnlockForEdit}
              onClick={onUnlockForEdit}
              title={
                isAr
                  ? 'إعادة فتح التبويب لتعديلات الإدارة العامة'
                  : 'Unlock tab for General Admin edits'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-300 bg-violet-50 hover:bg-violet-100 text-[11px] font-black text-violet-800 transition cursor-pointer disabled:opacity-50"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{isAr ? 'فتح للتعديل' : 'Unlock'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={adminActionDisabled || !onApproveAndPost}
              onClick={onApproveAndPost}
              title={isAr ? adminActionHintAr : adminActionHintEn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-600 text-white text-[11px] font-black transition cursor-pointer disabled:cursor-not-allowed"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{isAr ? 'اعتماد وترحيل' : 'Approve & Post'}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

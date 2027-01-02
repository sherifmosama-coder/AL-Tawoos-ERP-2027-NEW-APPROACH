import React, { useState } from 'react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Send,
  ShieldCheck,
  Unlock,
  Clock,
  User,
  HelpCircle,
  History,
  Check,
  ChevronRight,
  ChevronLeft,
  X,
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
 * Single-row Unified Workflow Bar with:
 * - Compact 4-step progress strip (`1. Enter & Save -> 2. Submit -> 3. Approve & Post -> 4. Balance & Lock`)
 * - One dynamic hint line for the current stage
 * - Toggleable `?` help panel showing full tab checklist & GL accounts
 * - Strict button hierarchy: ONE primary CTA per stage, quiet secondary utilities (QR, Files, Comments, History)
 */
export default function OpeningSessionBar({
  tab,
  session,
  currentUser,
  isAr = true,
  isGloballyLocked = false,
  isClosingTab = false,
  historyOpen = false,
  onToggleHistory,
  onApproveAndPost,
  onUnlockForEdit,
  adminActionDisabled = true,
  adminActionHintAr = '',
  adminActionHintEn = '',
}) {
  const { showAlert, showToast } = useNotification();
  const [busy, setBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const isAdmin = isOpeningAdmin(currentUser);
  const statusKey = session?.status || 'draft';
  const statusMeta = OPENING_SESSION_STATUSES[statusKey] || OPENING_SESSION_STATUSES.draft;
  const shortStatus = SHORT_STATUS_LABELS[statusKey] || SHORT_STATUS_LABELS.draft;
  const isLocked = isGloballyLocked || statusKey === 'posted_locked';
  const isReady = statusKey === 'ready_for_review';

  const completed = Math.max(0, Number(session?.completedItems) || 0);
  const total = Math.max(0, Number(session?.totalItems) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  // Determine current workflow step (1-4)
  const activeStep = isGloballyLocked
    ? 5 // all done
    : isClosingTab
    ? 4
    : statusKey === 'posted_locked'
    ? 4
    : isReady
    ? 3
    : completed > 0
    ? 2
    : 1;

  const steps = [
    { num: 1, labelAr: 'إدخال وحفظ', labelEn: 'Enter & Save' },
    { num: 2, labelAr: 'إرسال للمراجعة', labelEn: 'Submit' },
    { num: 3, labelAr: 'اعتماد وترحيل', labelEn: 'Approve & Post' },
    { num: 4, labelAr: 'موازنة وإقفال', labelEn: 'Balance & Lock' },
  ];

  const hintText = isGloballyLocked
    ? isAr
      ? 'فترة القطع مقفلة نهائياً. كل الأرصدة الافتتاحية معتمدة.'
      : 'Cutover is globally locked. All opening balances are finalized.'
    : statusKey === 'posted_locked'
    ? isAr
      ? 'تم ترحيل هذا التبويب وقفله. انتقل للتبويب التالي أو اضغط «فتح للتعديل» إذا لزم التصحيح.'
      : 'This tab is posted & locked. Move to the next tab, or Unlock (Admin) to make corrections.'
    : isReady
    ? isAdmin
      ? isAr
        ? 'هذا التبويب جاهز لمراجعتك — راجع الأرقام بالأسفل ثم اضغط «اعتماد وترحيل».'
        : 'Ready for your review — check the figures below, then click Approve & Post.'
      : isAr
      ? 'تم الإرسال للمراجعة — في انتظار اعتماد المدير العام وترحيل القيد.'
      : 'Submitted — waiting for General Admin to review and post.'
    : isClosingTab
    ? isAr
      ? 'أدخل أصول والتزامات الميزانية المتبقية وبداية الترقيم، ثم تأكد من تصفير حساب 20105 واضغط «إقفال نهائي».'
      : 'Enter remaining balance sheet accounts & serials, verify 20105 = 0.00, then Lock Cutover.'
    : completed === 0
    ? isAr
      ? 'ابدأ بإدخال الأرصدة في الجدول بالأسفل مباشرة، ثم اضغط «حفظ المسودة».'
      : 'Enter balances directly in the table below, then click Save Draft.'
    : isAdmin
    ? isAr
      ? 'المسودة محفوظة — راجع الأرقام ثم اضغط «اعتماد وترحيل» لقيدها محاسبياً.'
      : 'Draft saved — review figures, then click Approve & Post to record the opening JE.'
    : isAr
    ? 'المسودة محفوظة — اضغط «إرسال للمراجعة» لإبلاغ المدير العام بالاعتماد.'
    : 'Draft saved — click Submit for Review to notify General Admin.';

  const StepArrow = isAr ? ChevronLeft : ChevronRight;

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
        notificationType: 'opening_balance_ready_for_review',
        title: `أرصدة افتتاحية جاهزة للمراجعة: ${tabLabelAr}`,
        titleEn: `Opening Balances Ready for Review: ${tabLabelEn}`,
        message: `قام ${actorName} بتحويل تبويب (${tabLabelAr}) إلى جاهز للمراجعة والاعتماد.`,
        messageEn: `${actorName} marked (${tabLabelEn}) ready for General Admin review.`,
        targetModule: 'opening_balances',
        targetTab,
        highlightId: `OB-SESSION-${tab.id}`,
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
    <div className="space-y-2">
      {/* Unified Stepper + Hint + Single Action Bar */}
      <div
        className={`rounded-xl border p-3 space-y-2.5 ${
          isClosingTab
            ? 'bg-slate-900 border-slate-800 text-white'
            : 'bg-slate-50/90 border-slate-200 text-slate-800'
        }`}
      >
        {/* Row 1: Compact 4-Step Progress Strip + Status */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 text-[10px] font-bold">
            {steps.map((s, idx) => {
              const done = s.num < activeStep;
              const current = s.num === activeStep;
              return (
                <React.Fragment key={s.num}>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full transition ${
                      done
                        ? isClosingTab
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : current
                        ? isClosingTab
                          ? 'bg-emerald-500 text-slate-950 font-black'
                          : 'bg-brand-600 text-white font-black'
                        : isClosingTab
                        ? 'text-slate-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {done ? (
                      <Check className="w-2.5 h-2.5" />
                    ) : (
                      <span className="font-mono text-[9px] opacity-85">{s.num}</span>
                    )}
                    <span>{isAr ? s.labelAr : s.labelEn}</span>
                  </span>
                  {idx < steps.length - 1 && (
                    <StepArrow className={`w-3 h-3 ${isClosingTab ? 'text-slate-600' : 'text-slate-300'}`} />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5">
            <span
              title={isAr ? statusMeta.labelAr : statusMeta.labelEn}
              className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-black whitespace-nowrap ${
                isClosingTab && !isLocked
                  ? 'bg-slate-800 border-slate-600 text-emerald-300'
                  : statusMeta.badgeCls
              }`}
            >
              {isAr ? shortStatus.ar : shortStatus.en}
            </span>

            <div
              title={
                isAr
                  ? `نسبة الإنجاز: ${pct}% (${completed} من ${total || 0})`
                  : `Completion: ${pct}% (${completed} of ${total || 0})`
              }
              className="flex items-center gap-1.5"
            >
              <div
                className={`w-16 h-1.5 rounded-full overflow-hidden shrink-0 ${
                  isClosingTab ? 'bg-slate-700' : 'bg-slate-200'
                }`}
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isClosingTab ? 'bg-emerald-400' : 'bg-brand-600'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span
                className={`font-mono text-[10px] font-black whitespace-nowrap tabular-nums ${
                  isClosingTab ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                {completed}/{total || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Row 2: Dynamic Guidance Line + Hierarchical Actions */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t ${
            isClosingTab ? 'border-slate-700/80' : 'border-slate-200/80'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <p
              className={`text-[11px] font-semibold leading-snug ${
                isClosingTab ? 'text-slate-200' : 'text-slate-600'
              }`}
            >
              {hintText}
            </p>
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              title={isAr ? 'دليل وقواعد هذا التبويب' : 'Guide & checklist for this tab'}
              className={`p-1 rounded-md border transition cursor-pointer shrink-0 ${
                showHelp
                  ? 'bg-sky-600 text-white border-sky-600'
                  : isClosingTab
                  ? 'border-slate-600 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Quiet meta */}
            <span
              title={isAr ? 'آخر مستخدم نشط' : 'Last active user'}
              className={`hidden xl:inline-flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap me-1 ${
                isClosingTab ? 'text-slate-400' : 'text-slate-400'
              }`}
            >
              <User className="w-3 h-3" />
              {session?.lastActiveUserName || '—'}
              <Clock className="w-3 h-3 ms-1.5" />
              <span className="font-mono">{formatTimestamp(session?.lastSavedAt, isAr)}</span>
            </span>

            {/* Secondary Utilities (Quiet Ghost / Outlined) */}
            {onToggleHistory && (
              <button
                type="button"
                onClick={onToggleHistory}
                title={
                  isAr
                    ? 'سجل الجلسات والتعديلات المتعددة (اختياري)'
                    : 'Optional multi-user sessions & history drawer'
                }
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                  historyOpen
                    ? 'border-brand-400 bg-brand-50 text-brand-800'
                    : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-600'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>{isAr ? 'السجل' : 'History'}</span>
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

            <div
              data-comment-doc={`OB-SESSION-${tab.id}`}
              data-highlight-id={`OB-SESSION-${tab.id}`}
              id={`row-OB-SESSION-${tab.id}`}
              className="inline-flex items-center rounded-xl scroll-mt-44"
            >
              <RowCommentButton
                docId={`OB-SESSION-${tab.id}`}
                docNumber={`${isAr ? 'افتتاحي' : 'Opening'} • ${isAr ? tab.shortLabelAr : tab.shortLabelEn}`}
                tab={routeTabId || 'opening_balances'}
                module="opening_balances"
              />
            </div>

            {/* Strict Single Primary CTA per Stage */}
            {isLocked ? (
              isAdmin && !isGloballyLocked && onUnlockForEdit ? (
                <button
                  type="button"
                  onClick={onUnlockForEdit}
                  title={
                    isAr
                      ? 'إعادة فتح التبويب لتعديلات الإدارة العامة'
                      : 'Unlock tab for General Admin edits'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-300 bg-violet-50 hover:bg-violet-100 text-[11px] font-black text-violet-800 transition cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{isAr ? 'فتح للتعديل' : 'Unlock'}</span>
                </button>
              ) : null
            ) : isAdmin ? (
              !isClosingTab && (
                <button
                  type="button"
                  disabled={adminActionDisabled || !onApproveAndPost}
                  onClick={onApproveAndPost}
                  title={isAr ? adminActionHintAr : adminActionHintEn}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-45 text-white text-[11px] font-black transition cursor-pointer disabled:cursor-not-allowed shadow-sm"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'اعتماد وترحيل' : 'Approve & Post'}</span>
                </button>
              )
            ) : !isReady && completed > 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleMarkReady}
                title={
                  isAr
                    ? 'إرسال التبويب لمراجعة المدير العام'
                    : 'Mark tab ready for General Admin review'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-black transition cursor-pointer disabled:opacity-45 shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isAr ? 'إرسال للمراجعة' : 'Submit for Review'}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Toggleable `?` Tab Checklist & Accounting Rules Box */}
      {showHelp && (
        <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 text-xs text-sky-950 space-y-2 relative">
          <button
            type="button"
            onClick={() => setShowHelp(false)}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="absolute top-2.5 end-2.5 p-1 rounded-md text-sky-700 hover:bg-sky-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <div className="font-black text-sky-900 pe-6">
            {isAr ? tab.labelAr : tab.labelEn}
          </div>
          <p className="text-[11px] text-sky-800 leading-relaxed">
            {isAr ? tab.descriptionAr : tab.descriptionEn}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] font-semibold text-sky-900">
            {(isAr ? tab.checklistAr : tab.checklistEn)?.map((item, idx) => (
              <span key={idx} className="inline-flex items-center gap-1">
                <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                <span>{item}</span>
              </span>
            ))}
          </div>
          {Array.isArray(tab.glAccounts) && tab.glAccounts.length > 0 && (
            <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="font-bold text-sky-700">
                {isAr ? 'حسابات الأستاذ العام:' : 'GL Accounts:'}
              </span>
              {tab.glAccounts.map((code) => (
                <span
                  key={code}
                  className="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-mono font-bold text-sky-900"
                >
                  {code}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

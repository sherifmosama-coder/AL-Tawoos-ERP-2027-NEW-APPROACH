import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import {
  Calendar,
  Settings2,
  Lock,
  CheckCircle2,
} from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import OpeningAccessControlModal from './OpeningAccessControlModal';
import OpeningSessionBar from './OpeningSessionBar';
import OpeningTabSessionsPanel from './OpeningTabSessionsPanel';
import OpeningSafesTab from './OpeningSafesTab';
import OpeningBanksTab from './OpeningBanksTab';
import OpeningChequesTab from './OpeningChequesTab';
import OpeningRawMaterialsTab from './OpeningRawMaterialsTab';
import OpeningWipLiquidsTab from './OpeningWipLiquidsTab';
import OpeningFinishedGoodsTab from './OpeningFinishedGoodsTab';
import OpeningClientsTab from './OpeningClientsTab';
import OpeningSuppliersTab from './OpeningSuppliersTab';
import OpeningStaffCustodiesTab from './OpeningStaffCustodiesTab';
import OpeningStaffLeavesTab from './OpeningStaffLeavesTab';
import OpeningBalanceSheetTab from './OpeningBalanceSheetTab';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_BALANCE_TABS,
  OPENING_SESSIONS_COLLECTION,
  OPENING_SUSPENSE_ACCOUNT_CODE,
  isOpeningAdmin,
  getAssignedOpeningTabs,
  computeOpeningHubRollup,
  ensureOpeningSuspenseAccount,
  ensureOpeningLeaveLiabilityAccount,
} from '../../utils/openingBalancesSchema';

const PHASE_2_TABS = new Set(['safes', 'banks', 'cheques']);
const PHASE_3_TABS = new Set(['raw_materials', 'wip_liquids', 'finished_goods']);
const PHASE_4_TABS = new Set(['clients', 'suppliers', 'staff_custodies', 'staff_leaves']);
const PHASE_5_TABS = new Set(['balance_sheet']);
const LIVE_TABS = new Set([...PHASE_2_TABS, ...PHASE_3_TABS, ...PHASE_4_TABS, ...PHASE_5_TABS]);

/**
 * Go-Live Opening Balances Workspace (Sidebar-driven `#ob_*` tabs).
 *
 * All 10 domain tabs are live across Phases 2–5:
 *  - Treasury (`safes`, `banks`, `cheques`)
 *  - Inventory (`raw_materials`, `wip_liquids`, `finished_goods`)
 *  - Partners & Staff (`clients`, `suppliers`, `staff_custodies`)
 *  - Closing (`balance_sheet` — PPE, Equity, Serial Counters, 20105 Reconciliation & Global Lock)
 */
export default function OpeningBalancesHub({
  activeDomainId = 'safes',
  currentUser,
  openingConfig = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isAdmin = isOpeningAdmin(currentUser);
  const { showAlert, showConfirm, showToast } = useNotification();

  const permittedTabIds = useMemo(
    () => getAssignedOpeningTabs(openingConfig, currentUser),
    [openingConfig, currentUser]
  );

  const [sessionsMap, setSessionsMap] = useState({});
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [postingTab, setPostingTab] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Reset history drawer when switching tabs
  useEffect(() => {
    setHistoryOpen(false);
  }, [activeDomainId]);

  // Ensure COA accounts 20105 & 2020306 exist (General Admin only, idempotent)
  useEffect(() => {
    if (!isAdmin) return;
    ensureOpeningSuspenseAccount(db).catch((err) => {
      console.warn('Could not verify COA 20105:', err?.message);
    });
    ensureOpeningLeaveLiabilityAccount(db).catch((err) => {
      console.warn('Could not verify COA 2020306:', err?.message);
    });
  }, [isAdmin]);

  // Subscribe to opening_balance_sessions (Admin reads all; delegated reads assigned docs only)
  useEffect(() => {
    if (permittedTabIds.length === 0) {
      setSessionsMap({});
      setLoadingSessions(false);
      return undefined;
    }

    setLoadingSessions(true);
    if (isAdmin) {
      const unsub = onSnapshot(
        collection(db, OPENING_SESSIONS_COLLECTION),
        (snap) => {
          const map = {};
          snap.docs.forEach((d) => {
            map[d.id] = { id: d.id, ...d.data() };
          });
          setSessionsMap(map);
          setLoadingSessions(false);
        },
        (err) => {
          console.warn('Failed to listen to opening_balance_sessions:', err?.message);
          setLoadingSessions(false);
        }
      );
      return () => unsub();
    }

    const unsubs = permittedTabIds.map((tabId) =>
      onSnapshot(
        doc(db, OPENING_SESSIONS_COLLECTION, tabId),
        (snap) => {
          setSessionsMap((prev) => {
            if (!snap.exists()) {
              const next = { ...prev };
              delete next[tabId];
              return next;
            }
            return { ...prev, [tabId]: { id: snap.id, ...snap.data() } };
          });
          setLoadingSessions(false);
        },
        (err) => {
          console.warn(`Could not read opening session ${tabId}:`, err?.message);
          setLoadingSessions(false);
        }
      )
    );
    return () => unsubs.forEach((u) => u && u());
  }, [isAdmin, permittedTabIds.join(',')]);

  const rollup = useMemo(() => computeOpeningHubRollup(sessionsMap), [sessionsMap]);
  const activeTabDef =
    OPENING_BALANCE_TABS.find((t) => t.id === activeDomainId && permittedTabIds.includes(t.id)) ||
    OPENING_BALANCE_TABS.find((t) => permittedTabIds.includes(t.id)) ||
    null;
  const activeSession = activeTabDef ? sessionsMap[activeTabDef.id] || null : null;
  const isGloballyLocked = Boolean(openingConfig?.isGloballyLocked);
  const isLocked = isGloballyLocked || activeSession?.status === 'posted_locked';
  const isTabLive = Boolean(activeTabDef && LIVE_TABS.has(activeTabDef.id));
  const postingFnName = activeTabDef
    ? activeTabDef.id === 'staff_leaves'
      ? 'openingBalancesPostStaffLeaves'
      : PHASE_2_TABS.has(activeTabDef.id)
      ? 'financePostOpeningTreasuryTab'
      : PHASE_3_TABS.has(activeTabDef.id)
      ? 'inventoryPostOpeningStockTab'
      : PHASE_4_TABS.has(activeTabDef.id)
      ? 'financePostOpeningPartnersTab'
      : 'financePostOpeningBalanceSheetTab'
    : '';

  const handleCutoverLockAction = async (action, reconciliation = null) => {
    if (!isAdmin || lockBusy) return;
    if (action === 'lock_cutover') {
      const hasVariance = reconciliation && !reconciliation.isZeroBalanced;
      const confirmed = await showConfirm({
        title: isAr ? 'إقفال فترة القطع' : 'Lock Cutover',
        message: hasVariance
          ? isAr
            ? `تنبيه: حساب التسوية ${OPENING_SUSPENSE_ACCOUNT_CODE} ليس صفراً حالياً (${reconciliation.suspense20105Balance} EGP). سيؤدي الإقفال إلى إيقاف صلاحيات التفويض وقفل كافة التبويبات. هل تريد المتابعة رغماً عن الفرق؟`
            : `Warning: Suspense ${OPENING_SUSPENSE_ACCOUNT_CODE} is not zero (${reconciliation.suspense20105Balance} EGP). Locking disables delegated access and locks all 10 tabs. Force lock anyway?`
          : isAr
          ? 'سيتم قفل جميع تبويبات الأرصدة الافتتاحية العشرة وإيقاف صلاحية التفويض تلقائياً لباقي المستخدمين. هل تريد المتابعة؟'
          : 'This will lock all 10 Opening Balances tabs and automatically disable delegated access for non-admin users. Continue?',
        confirmLabel: isAr ? 'إقفال نهائي' : 'Lock Cutover',
        cancelLabel: isAr ? 'إلغاء' : 'Cancel',
        variant: hasVariance ? 'danger' : 'warning',
      });
      if (!confirmed) return;

      setLockBusy(true);
      try {
        const fn = httpsCallable(functions, 'financePostOpeningBalanceSheetTab');
        await fn({
          action: 'lock_cutover',
          forceLockWithVariance: Boolean(hasVariance),
          currentUser: {
            id: currentUser?.id,
            uid: currentUser?.uid,
            name: currentUser?.name,
            nameAr: currentUser?.nameAr,
          },
        });
        showToast(isAr ? 'تم إقفال الأرصدة الافتتاحية وإيقاف التفويض' : 'Cutover locked & delegated access disabled');
      } catch (err) {
        showAlert({
          title: isAr ? 'تعذر الإقفال' : 'Lock Failed',
          message: err?.message || 'Failed to lock cutover.',
          variant: 'error',
        });
      } finally {
        setLockBusy(false);
      }
      return;
    }

    if (action === 'reopen_cutover') {
      const confirmed = await showConfirm({
        title: isAr ? 'إعادة فتح القطع' : 'Reopen Cutover',
        message: isAr
          ? 'هل تريد إعادة فتح وحدة الأرصدة الافتتاحية للسماح بتعديلات الإدارة العامة؟ (تبقى صلاحيات التفويض مغلقة حتى تفعلها يدوياً).'
          : 'Reopen the Opening Balances Hub for General Admin edits? (Delegated access remains disabled unless re-enabled manually).',
        confirmLabel: isAr ? 'إعادة فتح' : 'Reopen',
        cancelLabel: isAr ? 'إلغاء' : 'Cancel',
        variant: 'warning',
      });
      if (!confirmed) return;

      setLockBusy(true);
      try {
        const fn = httpsCallable(functions, 'financePostOpeningBalanceSheetTab');
        await fn({
          action: 'reopen_cutover',
          currentUser: {
            id: currentUser?.id,
            uid: currentUser?.uid,
            name: currentUser?.name,
            nameAr: currentUser?.nameAr,
          },
        });
        showToast(isAr ? 'تمت إعادة فتح فترة القطع بنجاح' : 'Cutover hub reopened');
      } catch (err) {
        showAlert({
          title: isAr ? 'تعذر إعادة الفتح' : 'Reopen Failed',
          message: err?.message || 'Failed to reopen cutover.',
          variant: 'error',
        });
      } finally {
        setLockBusy(false);
      }
    }
  };

  const handleApproveAndPost = async () => {
    if (!isAdmin || !activeTabDef || !isTabLive || postingTab) return false;
    const confirmed = await showConfirm({
      title: isAr ? 'اعتماد وترحيل' : 'Approve & Post',
      message: isAr
        ? `سيتم ترحيل الأرصدة الافتتاحية لتبويب (${activeTabDef.shortLabelAr}) وتحديث الحسابات الفرعية وإنشاء/تحديث القيد الافتتاحي مقابل حساب التسوية ${OPENING_SUSPENSE_ACCOUNT_CODE}. تأكد من حفظ المسودة أولاً. هل تريد المتابعة؟`
        : `This will post opening balances for (${activeTabDef.shortLabelEn}) to live sub-ledgers and update its Opening JE against Suspense ${OPENING_SUSPENSE_ACCOUNT_CODE}. Make sure your draft is saved first. Continue?`,
      confirmLabel: isAr ? 'اعتماد وترحيل' : 'Approve & Post',
      cancelLabel: isAr ? 'إلغاء' : 'Cancel',
      variant: 'warning',
    });
    if (!confirmed) return false;

    setPostingTab(true);
    try {
      const fn = httpsCallable(functions, postingFnName);
      const res = await fn({
        tabId: activeTabDef.id,
        action: 'post',
        currentUser: {
          id: currentUser?.id,
          uid: currentUser?.uid,
          name: currentUser?.name,
          nameAr: currentUser?.nameAr,
        },
      });
      const jeId = res?.data?.jeId || '';
      showToast(
        isAr
          ? `تم اعتماد وترحيل التبويب بنجاح (${jeId})`
          : `Tab approved & posted successfully (${jeId})`
      );
      return true;
    } catch (err) {
      console.error('Opening balance post failed:', err);
      showAlert({
        title: isAr ? 'فشل الترحيل' : 'Post Failed',
        message: err?.message || 'Failed to post opening balances tab.',
        variant: 'error',
      });
      return false;
    } finally {
      setPostingTab(false);
    }
  };

  const handleUnlockForEdit = async () => {
    if (!isAdmin || !activeTabDef || !isTabLive || postingTab) return;
    const confirmed = await showConfirm({
      title: isAr ? 'فتح للتعديل' : 'Unlock Tab',
      message: isAr
        ? `هل تريد فتح تبويب (${activeTabDef.shortLabelAr}) لإجراء تعديلات؟ عند إعادة الترحيل سيتم التحقق من عدم المساس بأي حركات لاحقة (مثل فئات مصروفة أو شيكات محصلة).`
        : `Unlock (${activeTabDef.shortLabelEn}) for admin edits? Re-posting will automatically guard downstream spent notes and cleared cheques.`,
      confirmLabel: isAr ? 'فتح للتعديل' : 'Unlock',
      cancelLabel: isAr ? 'إلغاء' : 'Cancel',
      variant: 'warning',
    });
    if (!confirmed) return;

    setPostingTab(true);
    try {
      const fn = httpsCallable(functions, postingFnName);
      await fn({
        tabId: activeTabDef.id,
        action: 'unlock',
        currentUser: {
          id: currentUser?.id,
          uid: currentUser?.uid,
          name: currentUser?.name,
          nameAr: currentUser?.nameAr,
        },
      });
      showToast(isAr ? 'تم فتح التبويب للتعديل' : 'Tab unlocked for editing');
    } catch (err) {
      console.error('Opening balance unlock failed:', err);
      showAlert({
        title: isAr ? 'فشل الفتح' : 'Unlock Failed',
        message: err?.message || 'Failed to unlock tab.',
        variant: 'error',
      });
    } finally {
      setPostingTab(false);
    }
  };

  if (!activeTabDef) {
    return (
      <div className="py-12 text-center space-y-2">
        <Lock className="w-6 h-6 text-slate-400 mx-auto" />
        <p
          className="text-xs font-bold text-slate-600"
          title={
            isAr
              ? 'لا توجد صلاحية للوصول إلى هذا التبويب.'
              : 'You do not have access to this opening balances tab.'
          }
        >
          {isAr ? 'غير مصرح بالوصول' : 'Access Denied'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. Temporary Cutover Equation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-xl bg-amber-50/40 border border-dashed border-amber-300 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span
            title={
              isAr
                ? 'وحدة مؤقتة لتجهيز أرصدة الإطلاق قبل الترحيل النهائي'
                : 'Temporary cutover workspace for go-live opening balances'
            }
            className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 border border-dashed border-amber-400 text-amber-900 text-[10px] font-black"
          >
            {isAr ? 'قطع مؤقت' : 'Cutover Setup'}
          </span>
          <span
            title={
              isAr
                ? 'تاريخ القطع الموحد لكافة القيود الافتتاحية'
                : 'Global cutover date for all opening journal entries'
            }
            className="inline-flex items-center gap-1.5 font-bold text-slate-700"
          >
            <Calendar className="w-3.5 h-3.5 text-brand-600" />
            <span className="text-slate-500">{isAr ? 'تاريخ القطع:' : 'Cutover:'}</span>
            <span className="font-mono font-black text-slate-900">
              {openingConfig?.cutoverDate || '—'}
            </span>
          </span>

          <span className="text-slate-300 select-none">|</span>

          <span className="font-semibold text-slate-500">
            DR{' '}
            <span className="font-mono font-black text-slate-900 tabular-nums">
              {rollup.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>

          <span className="font-semibold text-slate-500">
            CR{' '}
            <span className="font-mono font-black text-slate-900 tabular-nums">
              {rollup.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>

          <span
            title={
              isAr
                ? `رصيد حساب التسوية (${OPENING_SUSPENSE_ACCOUNT_CODE}) — يجب أن يساوي 0.00 عند الإقفال`
                : `Suspense account (${OPENING_SUSPENSE_ACCOUNT_CODE}) balance — must equal 0.00 at cutover lock`
            }
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-[11px] font-black tabular-nums ${
              rollup.isBalanced
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {rollup.isBalanced && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
            <span>
              {OPENING_SUSPENSE_ACCOUNT_CODE} Δ {rollup.suspenseBalance20105.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </span>

          <span
            title={isAr ? 'عدد التبويبات المُرحّلة من الإجمالي' : 'Posted tabs out of total tabs'}
            className="font-semibold text-slate-500"
          >
            {isAr ? 'مُرحّل:' : 'Posted:'}{' '}
            <span className="font-mono font-black text-brand-700 tabular-nums">
              {rollup.postedTabsCount}/{rollup.totalTabsCount}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            title={
              openingConfig?.delegatedAccessEnabled
                ? isAr
                  ? 'التفويض مفتوح للمستخدمين المحددين فقط'
                  : 'Delegated access is enabled for assigned users only'
                : isAr
                ? 'الوحدة مخفية عن غير المدير العام'
                : 'Module is visible to General Admin only'
            }
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                openingConfig?.delegatedAccessEnabled ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {openingConfig?.delegatedAccessEnabled
              ? isAr ? 'مفوض' : 'Delegated'
              : isAr ? 'الإدارة فقط' : 'Admin Only'}
          </span>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              title={
                isAr
                  ? 'إدارة الصلاحيات وتفويض التبويبات وتاريخ القطع'
                  : 'Manage access switch, tab delegation & cutover date'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-black transition cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'الصلاحيات والقطع' : 'Access & Cutover'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Session Tracker Bar + Active Tab Body */}
      {loadingSessions ? (
        <div className="py-10 flex items-center justify-center">
          <PeacockLoader
            size="md"
            variant="royal"
            text={isAr ? 'جاري التحميل...' : 'Loading...'}
          />
        </div>
      ) : (
        <>
          <OpeningSessionBar
            tab={activeTabDef}
            session={activeSession}
            currentUser={currentUser}
            isAr={isAr}
            isGloballyLocked={isGloballyLocked}
            isClosingTab={activeTabDef.id === 'balance_sheet'}
            historyOpen={historyOpen}
            onToggleHistory={activeTabDef.id === 'balance_sheet' ? undefined : () => setHistoryOpen((v) => !v)}
            onApproveAndPost={
              isTabLive && !isGloballyLocked && activeTabDef.id !== 'balance_sheet'
                ? handleApproveAndPost
                : undefined
            }
            onUnlockForEdit={isTabLive && !isGloballyLocked ? handleUnlockForEdit : undefined}
            adminActionDisabled={!isTabLive || postingTab || isGloballyLocked}
            adminActionHintAr={
              isTabLive
                ? 'اعتماد وترحيل هذا التبويب إلى الحسابات الفعلية'
                : `سيتم تفعيل الترحيل في المرحلة ${activeTabDef.phase}`
            }
            adminActionHintEn={
              isTabLive
                ? 'Approve and post this tab to live sub-ledgers & GL'
                : `Posting activates in Phase ${activeTabDef.phase}`
            }
          />

          {/* Optional Collapsed Multi-User / Historical Sessions Drawer */}
          {historyOpen && activeTabDef.id !== 'balance_sheet' && (
            <OpeningTabSessionsPanel
              tab={activeTabDef}
              tabSessionMeta={activeSession}
              currentUser={currentUser}
              isAr={isAr}
              isGloballyLocked={isGloballyLocked}
              isDrawerMode
              onCloseDrawer={() => setHistoryOpen(false)}
              onTriggerPostTab={isTabLive && !isGloballyLocked ? handleApproveAndPost : undefined}
              onTriggerUnlockTab={isTabLive && !isGloballyLocked ? handleUnlockForEdit : undefined}
              postingTab={postingTab}
            />
          )}

          {/* Direct-Edit Form — ALWAYS immediately visible */}
          <div>
            {activeTabDef.id === 'safes' ? (
            <OpeningSafesTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'banks' ? (
            <OpeningBanksTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'cheques' ? (
            <OpeningChequesTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'raw_materials' ? (
            <OpeningRawMaterialsTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'wip_liquids' ? (
            <OpeningWipLiquidsTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'finished_goods' ? (
            <OpeningFinishedGoodsTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'clients' ? (
            <OpeningClientsTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'suppliers' ? (
            <OpeningSuppliersTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'staff_custodies' ? (
            <OpeningStaffCustodiesTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
            />
          ) : activeTabDef.id === 'staff_leaves' ? (
            <OpeningStaffLeavesTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={isLocked}
              isGloballyLocked={isGloballyLocked}
            />
          ) : (
            <OpeningBalanceSheetTab
              tab={activeTabDef}
              session={activeSession}
              openingConfig={openingConfig}
              sessionsMap={sessionsMap}
              currentUser={currentUser}
              isAr={isAr}
              isLocked={activeSession?.status === 'posted_locked'}
              isGloballyLocked={isGloballyLocked}
              isAdmin={isAdmin}
              onCutoverLockAction={handleCutoverLockAction}
              lockBusy={lockBusy}
            />
          )}
          </div>
        </>
      )}

      {/* General Admin Access & Delegation Modal */}
      {isAdmin && (
        <OpeningAccessControlModal
          isOpen={accessModalOpen}
          onClose={() => setAccessModalOpen(false)}
          config={openingConfig}
          currentUser={currentUser}
          isAr={isAr}
        />
      )}
    </div>
  );
}

import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Scale,
  ShieldCheck,
  Calendar,
  Settings2,
  Coins,
  Landmark,
  FileCheck2,
  Boxes,
  FlaskConical,
  PackageCheck,
  Users,
  Building2,
  Wallet,
  CheckCircle2,
  Lock,
  EyeOff,
  Eye,
  Calculator,
  QrCode,
  Info,
} from 'lucide-react';
import FolderTabs from '../FolderTabs';
import PeacockLoader from '../PeacockLoader';
import MultiplierCountInput from '../shared/MultiplierCountInput';
import OpeningAccessControlModal from './OpeningAccessControlModal';
import OpeningSessionBar from './OpeningSessionBar';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';
import {
  OPENING_BALANCE_TABS,
  OPENING_SESSIONS_COLLECTION,
  OPENING_SUSPENSE_ACCOUNT_CODE,
  isOpeningAdmin,
  getAssignedOpeningTabs,
  computeOpeningHubRollup,
  ensureOpeningSuspenseAccount,
} from '../../utils/openingBalancesSchema';

const TAB_ICONS = {
  safes: Coins,
  banks: Landmark,
  cheques: FileCheck2,
  raw_materials: Boxes,
  wip_liquids: FlaskConical,
  finished_goods: PackageCheck,
  clients: Users,
  suppliers: Building2,
  staff_custodies: Wallet,
  balance_sheet: Scale,
};

/**
 * Go-Live Opening Balances Hub (`#opening_balances`).
 * Dedicated, strictly Admin/delegation-gated module covering all 10 opening balance domains.
 *
 * Phase 1 delivers:
 *  - Secure Hub shell, Global Cutover Date, Access & Delegation Modal
 *  - COA `20105` auto-seeding (General Admin only)
 *  - Live sticky Accounting Equation Bar (`DR`, `CR`, `Suspense 20105 Δ`)
 *  - FolderTabs deep-URL routing scoped to user's assigned tabs
 *  - Persistent Session Tracker Bar with Comments & Mobile QR Deep-Links
 *  - Interactive MultiplierCountInput preview on physical-count tabs
 */
export default function OpeningBalancesHub({ currentUser, openingConfig = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isAdmin = isOpeningAdmin(currentUser);

  const permittedTabIds = useMemo(
    () => getAssignedOpeningTabs(openingConfig, currentUser),
    [openingConfig, currentUser]
  );

  const permittedTabs = useMemo(
    () =>
      OPENING_BALANCE_TABS.filter((t) => permittedTabIds.includes(t.id)).map((t) => ({
        ...t,
        icon: TAB_ICONS[t.id] || Scale,
      })),
    [permittedTabIds]
  );

  const [activeSubTab, setActiveSubTab] = useState(() => {
    const params = getScopedHashParams(['opening_balances']);
    const fromHash = params.get('subTab');
    if (fromHash && permittedTabIds.includes(fromHash)) return fromHash;
    return permittedTabIds[0] || '';
  });

  const [sessionsMap, setSessionsMap] = useState({});
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [previewCalcState, setPreviewCalcState] = useState({ total: 0, breakdown: null });

  // Keep activeSubTab valid whenever delegation config updates
  useEffect(() => {
    if (permittedTabIds.length === 0) return;
    if (!activeSubTab || !permittedTabIds.includes(activeSubTab)) {
      setActiveSubTab(permittedTabIds[0]);
    }
  }, [permittedTabIds, activeSubTab]);

  // Deep URL routing sync
  useEffect(() => {
    if (!activeSubTab) return;
    syncTabHashParams(['opening_balances'], 'opening_balances', (params) => {
      params.set('subTab', activeSubTab);
    });
  }, [activeSubTab]);

  // Ensure COA account 20105 exists (General Admin only, idempotent)
  useEffect(() => {
    if (!isAdmin) return;
    ensureOpeningSuspenseAccount(db).catch((err) => {
      console.warn('Could not verify COA 20105:', err?.message);
    });
  }, [isAdmin]);

  // Subscribe to opening_balance_sessions (Admin reads collection; delegated reads only assigned tab docs)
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

    // Delegated users subscribe strictly to their explicitly assigned tab session docs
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
  const activeTabDef = permittedTabs.find((t) => t.id === activeSubTab) || permittedTabs[0] || null;
  const activeSession = activeTabDef ? sessionsMap[activeTabDef.id] || null : null;

  if (permittedTabs.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-sm font-black text-slate-800">
          {isAr ? 'غير مصرح بالوصول إلى مركز الأرصدة الافتتاحية' : 'Access Restricted'}
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          {isAr
            ? 'هذه الوحدة مخفية ومقتصرة على المدير العام فقط ما لم يتم تفعيل مفتاح التفويض وتعيين تبويبات محددة لحسابك.'
            : 'This module is restricted to General Admin unless the Cutover Access Switch is enabled and specific tabs are assigned to your account.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-center text-brand-600 shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-black text-slate-900 truncate">
                {isAr ? 'مركز الأرصدة الافتتاحية (Go-Live Hub)' : 'Go-Live Opening Balances Hub'}
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-slate-600">
                #opening_balances
              </span>
              {openingConfig?.delegatedAccessEnabled ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-black text-emerald-700">
                  <Eye className="w-3 h-3" />
                  {isAr ? 'التفويض مفتوح' : 'Delegated Open'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-[10px] font-black text-slate-600">
                  <EyeOff className="w-3 h-3" />
                  {isAr ? 'المدير العام فقط' : 'Admin Only'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              {isAr
                ? 'إدخال ومراجعة واعتماد كافة الأرصدة الافتتاحية للنظام بترحيل مرحلي متوازن عبر حساب التسوية 20105.'
                : 'Capture, review, approve, and post every ERP opening balance via staged balancing through Suspense 20105.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-brand-600" />
            <span>{isAr ? 'تاريخ القطع:' : 'Cutover:'}</span>
            <span className="font-mono font-black text-slate-900">
              {openingConfig?.cutoverDate || (isAr ? 'غير محدد' : 'Not set')}
            </span>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
            >
              <Settings2 className="w-4 h-4" />
              <span>{isAr ? 'الصلاحيات وتاريخ القطع' : 'Access & Cutover'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Sticky Accounting Equation & Suspense 20105 Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-2xs">
          <span className="block text-[10px] font-bold text-slate-500">
            {isAr ? 'إجمالي المدين المرحّل (DR)' : 'Total Posted Debits (DR)'}
          </span>
          <span className="font-mono text-sm sm:text-base font-black text-slate-900 tabular-nums">
            {rollup.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
            <span className="text-[10px] text-slate-400 font-sans">EGP</span>
          </span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-2xs">
          <span className="block text-[10px] font-bold text-slate-500">
            {isAr ? 'إجمالي الدائن المرحّل (CR)' : 'Total Posted Credits (CR)'}
          </span>
          <span className="font-mono text-sm sm:text-base font-black text-slate-900 tabular-nums">
            {rollup.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
            <span className="text-[10px] text-slate-400 font-sans">EGP</span>
          </span>
        </div>

        <div
          className={`rounded-xl border px-4 py-3 shadow-2xs ${
            rollup.isBalanced
              ? 'bg-emerald-50 border-emerald-200'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <span className="flex items-center gap-1 text-[10px] font-bold text-slate-600">
            {rollup.isBalanced && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
            <span>
              {isAr
                ? `رصيد التسوية (${OPENING_SUSPENSE_ACCOUNT_CODE}) Δ`
                : `Suspense (${OPENING_SUSPENSE_ACCOUNT_CODE}) Δ`}
            </span>
          </span>
          <span
            className={`font-mono text-sm sm:text-base font-black tabular-nums ${
              rollup.isBalanced ? 'text-emerald-800' : 'text-amber-800'
            }`}
          >
            {rollup.suspenseBalance20105.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}{' '}
            <span className="text-[10px] font-sans opacity-75">EGP</span>
          </span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-2xs">
          <span className="block text-[10px] font-bold text-slate-500">
            {isAr ? 'التبويبات المعتمدة والمرحّلة' : 'Posted & Locked Tabs'}
          </span>
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-sm sm:text-base font-black text-brand-700 tabular-nums">
              {rollup.postedTabsCount} / {rollup.totalTabsCount}
            </span>
            {rollup.readyTabsCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[10px] font-black text-sky-700">
                {rollup.readyTabsCount} {isAr ? 'للمراجعة' : 'review'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Folder Tabs + Active Workspace Card */}
      <div>
        <FolderTabs
          size="md"
          activeId={activeTabDef?.id || ''}
          onChange={(id) => setActiveSubTab(id)}
          ariaLabel={isAr ? 'تبويبات الأرصدة الافتتاحية' : 'Opening Balances Tabs'}
          tabs={permittedTabs.map((t) => {
            const s = sessionsMap[t.id];
            const isPosted = s?.status === 'posted_locked';
            return {
              id: t.id,
              label: isAr ? t.shortLabelAr : t.shortLabelEn,
              title: isAr ? t.labelAr : t.labelEn,
              icon: t.icon,
              dotClass: isPosted
                ? 'bg-emerald-500'
                : s?.status === 'ready_for_review'
                ? 'bg-sky-500'
                : s?.status === 'in_progress'
                ? 'bg-amber-500'
                : '',
            };
          })}
        />

        <div className="bg-white rounded-b-2xl rounded-se-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4">
          {loadingSessions ? (
            <div className="py-12 flex items-center justify-center">
              <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري تحميل جلسات الأرصدة الافتتاحية...' : 'Loading opening balance sessions...'} />
            </div>
          ) : activeTabDef ? (
            <>
              <OpeningSessionBar
                tab={activeTabDef}
                session={activeSession}
                currentUser={currentUser}
                isAr={isAr}
                adminActionDisabled
                adminActionHintAr={`سيتم تفعيل الترحيل الذري لهذا التبويب في المرحلة ${activeTabDef.phase}`}
                adminActionHintEn={`Atomic GL posting for this tab activates in Phase ${activeTabDef.phase}`}
              />

              {/* Active Tab Readiness Overview (Phases 2–5 replace this body with full data grid + Excel) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-black text-slate-900">
                        {isAr ? activeTabDef.labelAr : activeTabDef.labelEn}
                      </h2>
                      <span className="px-2 py-0.5 rounded-full bg-brand-50 border border-brand-200 text-[10px] font-black text-brand-700">
                        {isAr ? `المرحلة ${activeTabDef.phase}` : `Phase ${activeTabDef.phase}`}
                      </span>
                      {activeTabDef.supportsMobileQr && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                          <QrCode className="w-3 h-3" />
                          {isAr ? 'يدعم QR موبايل' : 'Mobile QR Ready'}
                        </span>
                      )}
                      {activeTabDef.supportsMultiplier && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                          <Calculator className="w-3 h-3" />
                          {isAr ? 'يدعم حاسبة الضرب' : 'Multiplier Ready'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {isAr ? activeTabDef.descriptionAr : activeTabDef.descriptionEn}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeTabDef.glAccounts.map((code) => (
                      <span
                        key={code}
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono text-[11px] font-black text-slate-700"
                      >
                        GL {code}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Scope Checklist */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(isAr ? activeTabDef.checklistAr : activeTabDef.checklistEn).map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-brand-600 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>

                {/* Phase 1 Info Notice */}
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-brand-50/70 border border-brand-200 text-xs text-brand-900">
                  <Info className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
                  <p className="font-semibold leading-relaxed">
                    {isAr
                      ? `هيكل المرحلة 1 جاهز بالكامل (الصلاحيات، جلسة المتابعة، التعليقات، QR، وحساب التسوية 20105). سيتم إضافة شاشة الإدخال التفصيلية وقوالب Excel والترحيل الذري لهذا التبويب في المرحلة ${activeTabDef.phase}.`
                      : `Phase 1 foundation is live (access control, session tracker, comments, Mobile QR, and Suspense 20105). Full entry grids, Excel templates, and atomic posting for this tab will land in Phase ${activeTabDef.phase}.`}
                  </p>
                </div>

                {/* Interactive MultiplierCountInput Preview on Physical-Count Tabs */}
                {activeTabDef.supportsMultiplier && (
                  <div className="rounded-xl bg-white border border-slate-200 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-800">
                        <Calculator className="w-4 h-4 text-brand-600" />
                        {isAr
                          ? 'معاينة حاسبة الجرد التفاعلية (مفعّلة بالفعل داخل الجرد اليومي للمنتج التام)'
                          : 'Interactive Multiplier Count Preview (Already live in Daily FG Stocktake)'}
                      </span>
                    </div>
                    <MultiplierCountInput
                      isAr={isAr}
                      value={previewCalcState.total}
                      breakdown={previewCalcState.breakdown}
                      onChange={setPreviewCalcState}
                      groupLabelAr={activeTabDef.id === 'safes' ? 'عدد الأوراق' : 'عدد الباليتات / المجموعات'}
                      groupLabelEn={activeTabDef.id === 'safes' ? 'Note Count' : 'Pallets / Groups'}
                      unitLabelAr={activeTabDef.id === 'safes' ? 'فئة العملة (ج.م)' : 'وحدة / كرتونة بالمجموعة'}
                      unitLabelEn={activeTabDef.id === 'safes' ? 'Denomination (EGP)' : 'Units / Group'}
                      looseLabelAr={activeTabDef.id === 'safes' ? 'عملات معدنية/فرط' : 'إضافي / فرط'}
                      looseLabelEn={activeTabDef.id === 'safes' ? 'Coins / Loose' : 'Loose Units'}
                      resultUnitLabelAr={activeTabDef.id === 'safes' ? 'ج.م' : 'وحدة'}
                      resultUnitLabelEn={activeTabDef.id === 'safes' ? 'EGP' : 'units'}
                    />
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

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

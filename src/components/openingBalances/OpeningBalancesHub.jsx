import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Calendar,
  Settings2,
  Lock,
  CheckCircle2,
  Calculator,
} from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import MultiplierCountInput from '../shared/MultiplierCountInput';
import OpeningAccessControlModal from './OpeningAccessControlModal';
import OpeningSessionBar from './OpeningSessionBar';
import {
  OPENING_BALANCE_TABS,
  OPENING_SESSIONS_COLLECTION,
  OPENING_SUSPENSE_ACCOUNT_CODE,
  isOpeningAdmin,
  getAssignedOpeningTabs,
  computeOpeningHubRollup,
  ensureOpeningSuspenseAccount,
} from '../../utils/openingBalancesSchema';

/**
 * Simplified Go-Live Opening Balances Workspace.
 *
 * Navigation lives in the main ERP Sidebar (`#ob_safes` .. `#ob_balance_sheet`),
 * and the tab title/icon/category is already rendered by `TabPageHeaderBanner` in `App.jsx`.
 * This component stays flat and distraction-free:
 *  1. One-line Cutover Equation Strip (Date, DR, CR, Suspense 20105 Δ, Posted count, Access button)
 *  2. One-row Session Bar (Status, Progress, Pause/Resume, Submit, QR, Comments, Approve & Post)
 *  3. Clean tab workspace (GL codes, concise summary, and live MultiplierCountInput preview on count tabs)
 */
export default function OpeningBalancesHub({
  activeDomainId = 'safes',
  currentUser,
  openingConfig = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isAdmin = isOpeningAdmin(currentUser);

  const permittedTabIds = useMemo(
    () => getAssignedOpeningTabs(openingConfig, currentUser),
    [openingConfig, currentUser]
  );

  const [sessionsMap, setSessionsMap] = useState({});
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [previewCalcState, setPreviewCalcState] = useState({ total: 0, breakdown: null });

  // Ensure COA account 20105 exists (General Admin only, idempotent)
  useEffect(() => {
    if (!isAdmin) return;
    ensureOpeningSuspenseAccount(db).catch((err) => {
      console.warn('Could not verify COA 20105:', err?.message);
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

  if (!activeTabDef) {
    return (
      <div className="py-12 text-center space-y-2">
        <Lock className="w-6 h-6 text-slate-400 mx-auto" />
        <p className="text-xs font-bold text-slate-600">
          {isAr
            ? 'لا توجد صلاحية للوصول إلى هذا التبويب.'
            : 'You do not have access to this opening balances tab.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. Flat Cutover Equation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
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

          <span className="font-semibold text-slate-500">
            {isAr ? 'مُرحّل:' : 'Posted:'}{' '}
            <span className="font-mono font-black text-brand-700 tabular-nums">
              {rollup.postedTabsCount}/{rollup.totalTabsCount}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
            <span
              className={`w-2 h-2 rounded-full ${
                openingConfig?.delegatedAccessEnabled ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {openingConfig?.delegatedAccessEnabled
              ? isAr ? 'التفويض مفتوح' : 'Delegated Open'
              : isAr ? 'الإدارة فقط' : 'Admin Only'}
          </span>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-black transition cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'الصلاحيات وتاريخ القطع' : 'Access & Cutover'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Session Tracker Bar */}
      {loadingSessions ? (
        <div className="py-10 flex items-center justify-center">
          <PeacockLoader
            size="md"
            variant="royal"
            text={isAr ? 'جاري تحميل الجلسة...' : 'Loading session...'}
          />
        </div>
      ) : (
        <>
          <OpeningSessionBar
            tab={activeTabDef}
            session={activeSession}
            currentUser={currentUser}
            isAr={isAr}
            adminActionDisabled
            adminActionHintAr={`سيتم تفعيل الترحيل في المرحلة ${activeTabDef.phase}`}
            adminActionHintEn={`Posting activates in Phase ${activeTabDef.phase}`}
          />

          {/* 3. Flat, Airy Active Tab Body */}
          <div className="space-y-4 pt-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                {isAr ? activeTabDef.descriptionAr : activeTabDef.descriptionEn}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeTabDef.glAccounts.map((code) => (
                  <span
                    key={code}
                    className="px-2 py-0.5 rounded-md bg-slate-100 font-mono text-[10px] font-bold text-slate-600"
                  >
                    GL {code}
                  </span>
                ))}
              </div>
            </div>

            {activeTabDef.supportsMultiplier && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-700">
                  <Calculator className="w-3.5 h-3.5 text-brand-600" />
                  <span>
                    {isAr
                      ? 'حاسبة الجرد التفاعلية (معاينة)'
                      : 'Multiplier Count Calculator (Preview)'}
                  </span>
                </div>
                <MultiplierCountInput
                  isAr={isAr}
                  value={previewCalcState.total}
                  breakdown={previewCalcState.breakdown}
                  onChange={setPreviewCalcState}
                  groupLabelAr={activeTabDef.id === 'safes' ? 'عدد الأوراق' : 'باليت / مجموعة'}
                  groupLabelEn={activeTabDef.id === 'safes' ? 'Notes' : 'Pallets / Groups'}
                  unitLabelAr={activeTabDef.id === 'safes' ? 'الفئة (ج.م)' : 'وحدة بالمجموعة'}
                  unitLabelEn={activeTabDef.id === 'safes' ? 'Denom (EGP)' : 'Units / Group'}
                  looseLabelAr={activeTabDef.id === 'safes' ? 'فكة' : 'فرط'}
                  looseLabelEn={activeTabDef.id === 'safes' ? 'Coins' : 'Loose'}
                  resultUnitLabelAr={activeTabDef.id === 'safes' ? 'ج.م' : 'وحدة'}
                  resultUnitLabelEn={activeTabDef.id === 'safes' ? 'EGP' : 'units'}
                />
              </div>
            )}

            <div className="py-8 border-t border-dashed border-slate-200 text-center text-xs text-slate-400 font-semibold">
              {isAr
                ? `جدول إدخال البيانات وقالب Excel والترحيل الذري لهذا التبويب جاهز للتنفيذ في المرحلة ${activeTabDef.phase}.`
                : `Entry grid, Excel template, and atomic posting for this tab land in Phase ${activeTabDef.phase}.`}
            </div>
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

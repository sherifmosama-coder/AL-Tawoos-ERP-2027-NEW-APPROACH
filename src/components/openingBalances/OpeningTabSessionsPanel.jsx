import React, { useEffect, useState, useMemo } from 'react';
import RowActionMenu from '../RowActionMenu';
import HairlineEmptyState from '../HairlineEmptyState';
import CopyableCode from '../CopyableCode';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Plus,
  Play,
  Eye,
  X,
  Save,
  Send,
  ShieldCheck,
  Unlock,
  Layers,
  Clock,
  User,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useNotification } from '../../context/NotificationContext';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
  isOpeningAdmin,
} from '../../utils/openingBalancesSchema';
import {
  SESSION_RECORD_KIND,
  SESSION_MERGE_MODES,
  SESSION_STATUS_META,
  isSessionEntryDoc,
  isLiveOpeningRecord,
  getRecordNumericValue,
  resolveRecordDisplayLabel,
  summarizeSessionSnapshot,
  detectAndMergeCumulativeSessions,
  buildLegacySessionFromLiveRows,
} from '../../utils/openingBalanceSessionsHelpers';

const SHORT_MODE_LABELS = {
  cumulative: { ar: 'تراكمي', en: 'Cumulative' },
  snapshot: { ar: 'استبدال كامل', en: 'Snapshot' },
};

const SHORT_SESSION_STATUS_LABELS = {
  draft: { ar: 'مسودة', en: 'Draft' },
  in_progress: { ar: 'قيد الإدخال', en: 'In Progress' },
  ready_for_review: { ar: 'للمراجعة', en: 'In Review' },
  posted_locked: { ar: 'مُرحّل', en: 'Posted' },
  superseded: { ar: 'مستبدل', en: 'Superseded' },
};

function formatShortTime(ts, isAr) {
  if (!ts) return '—';
  try {
    const d = typeof ts?.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(isAr ? 'ar-EG' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function stripUndefinedDeep(obj) {
  if (Array.isArray(obj)) return obj.map(stripUndefinedDeep);
  if (obj && typeof obj === 'object') {
    // Only recurse into plain objects so Firestore FieldValue sentinels (e.g. serverTimestamp()),
    // Timestamp instances, and Dates are never stripped of their prototypes.
    const proto = Object.getPrototypeOf(obj);
    if (proto === Object.prototype || proto === null) {
      const out = {};
      Object.entries(obj).forEach(([k, v]) => {
        if (v !== undefined) out[k] = stripUndefinedDeep(v);
      });
      return out;
    }
  }
  return obj;
}

/**
 * Multi-Session Wrapper for ALL 10 Opening Balances tabs:
 *  - "+ New Session" inline creator (Option A: Cumulative Merge vs Option B: Snapshot Replace)
 *  - Inline Entry Form container (opens on New Session or Resume)
 *  - Read-only Filled Form viewer (opens when clicking any session row)
 *  - Sessions Log table underneath with legacy auto-migration as "Session #1 (Legacy)"
 */
export default function OpeningTabSessionsPanel({
  tab,
  tabSessionMeta = null,
  currentUser,
  isAr = true,
  isGloballyLocked = false,
  isDrawerMode = false,
  onCloseDrawer,
  onTriggerPostTab,
  onTriggerUnlockTab,
  postingTab = false,
  children,
}) {
  const { showAlert, showConfirm, showToast } = useNotification();
  const isAdmin = isOpeningAdmin(currentUser);
  const tabId = tab?.id || '';

  const [sessionDocs, setSessionDocs] = useState([]);
  const [liveRows, setLiveRows] = useState([]);
  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newMode, setNewMode] = useState('cumulative');
  const [newNotes, setNewNotes] = useState('');
  const [savingSession, setSavingSession] = useState(false);

  // Panel view state: null | { mode: 'edit' | 'view', sessionId: string }
  const [activePanel, setActivePanel] = useState(null);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  // Reset inline UI when switching sidebar tabs
  useEffect(() => {
    setCreating(false);
    setActivePanel(null);
    setNewLabel('');
    setNewNotes('');
  }, [tabId]);

  // Subscribe to this tab's `opening_balance_records` (both live rows & session entries)
  useEffect(() => {
    if (!tabId) return undefined;
    const q = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', tabId)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const sessions = all
          .filter(isSessionEntryDoc)
          .sort((a, b) => (Number(b.sessionNumber) || 0) - (Number(a.sessionNumber) || 0));
        const live = all.filter(isLiveOpeningRecord);
        setSessionDocs(sessions);
        setLiveRows(live);
      },
      (err) => {
        console.warn(`Could not load sessions for ${tabId}:`, err?.message);
      }
    );
    return () => unsub();
  }, [tabId]);

  // Auto-surface existing live records as "Session #1 (Legacy)" if no session_entry exists yet
  const displaySessions = useMemo(() => {
    if (sessionDocs.length > 0) return sessionDocs;
    const legacy = buildLegacySessionFromLiveRows(tabId, liveRows, tabSessionMeta);
    return legacy ? [legacy] : [];
  }, [sessionDocs, liveRows, tabId, tabSessionMeta]);

  const nextSessionNumber = useMemo(() => {
    if (displaySessions.length === 0) return 1;
    const maxNum = displaySessions.reduce((m, s) => Math.max(m, Number(s.sessionNumber) || 0), 0);
    return maxNum + 1;
  }, [displaySessions]);

  const activeSession = useMemo(() => {
    if (!activePanel?.sessionId) return null;
    return displaySessions.find((s) => s.id === activePanel.sessionId) || null;
  }, [displaySessions, activePanel]);

  const isSessionEditable = (ses) => {
    if (!ses || isGloballyLocked) return false;
    return ses.status !== 'posted_locked' && ses.status !== 'superseded';
  };

  const handleCreateSession = async () => {
    if (isGloballyLocked || savingSession) return;
    const label = newLabel.trim() || (isAr ? `جلسة #${nextSessionNumber}` : `Session #${nextSessionNumber}`);
    const sesId = `OBSES-${tabId}-${String(nextSessionNumber).padStart(3, '0')}`;
    setSavingSession(true);
    try {
      const batch = writeBatch(db);
      // If migrating from legacy live rows on first explicit session, persist Legacy as Session #1 first
      if (sessionDocs.length === 0 && liveRows.length > 0) {
        const legacy = buildLegacySessionFromLiveRows(tabId, liveRows, tabSessionMeta);
        if (legacy) {
          batch.set(
            doc(db, OPENING_RECORDS_COLLECTION, `OBSES-${tabId}-legacy-1`),
            stripUndefinedDeep({
              ...legacy,
              id: `OBSES-${tabId}-legacy-1`,
              isLegacySynthetic: false,
              createdBy: actorId,
              createdAt: serverTimestamp(),
              updatedBy: actorId,
              updatedAt: serverTimestamp(),
            })
          );
        }
      }

      batch.set(doc(db, OPENING_RECORDS_COLLECTION, sesId), {
        id: sesId,
        tabId,
        entityId: sesId,
        recordKind: SESSION_RECORD_KIND,
        sessionNumber: nextSessionNumber,
        sessionLabel: label,
        mergeMode: newMode,
        status: 'in_progress',
        notes: newNotes.trim(),
        rows: [],
        summary: { totalItems: 0, completedItems: 0, totalValue: 0 },
        isDeleted: false,
        createdBy: actorId,
        createdByName: actorName,
        createdAt: serverTimestamp(),
        updatedBy: actorId,
        updatedByName: actorName,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setCreating(false);
      setNewLabel('');
      setNewNotes('');
      setActivePanel({ mode: 'edit', sessionId: sesId });
      showToast(
        isAr
          ? `تم فتح (${label}) — احفظ المسودة ثم اضغط حفظ اللقطة بالجلسة`
          : `Created (${label}) — save your draft then click Sync to Session`
      );
    } catch (err) {
      console.error('Failed to create session:', err);
      showAlert({
        title: isAr ? 'فشل الإنشاء' : 'Create Failed',
        message: err?.message || 'Failed to create opening balance session.',
        variant: 'error',
      });
    } finally {
      setSavingSession(false);
    }
  };

  const handleSyncLiveToSession = async (targetSes, overrideStatus = null) => {
    if (!targetSes || isGloballyLocked || savingSession) return;
    setSavingSession(true);
    try {
      const targetId = targetSes.isLegacySynthetic
        ? `OBSES-${tabId}-legacy-1`
        : targetSes.id;

      // Always read the freshest persisted live rows straight from Firestore (never rely on stale state)
      const freshSnap = await getDocs(
        query(collection(db, OPENING_RECORDS_COLLECTION), where('tabId', '==', tabId))
      );
      const freshLiveRows = freshSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter(isLiveOpeningRecord);

      const snapSum = summarizeSessionSnapshot(tabId, freshLiveRows);

      // Guard against accidentally submitting a completely empty/unsaved session!
      if (snapSum.completedItems === 0 && overrideStatus === 'ready_for_review') {
        showAlert({
          title: isAr ? 'لا توجد إدخالات' : 'No Entries',
          message: isAr
            ? 'يرجى إدخال القيم داخل النموذج بالأسفل ثم الضغط على زر «حفظ المسودة» أولاً قبل إرسال الجلسة للمراجعة.'
            : 'Please enter values in the form below and click "Save Draft" first before submitting this session for review.',
          variant: 'warning',
        });
        setSavingSession(false);
        return;
      }

      const nextStatus = overrideStatus || (targetSes.status === 'draft' ? 'in_progress' : targetSes.status);
      const batch = writeBatch(db);
      batch.set(
        doc(db, OPENING_RECORDS_COLLECTION, targetId),
        stripUndefinedDeep({
          id: targetId,
          tabId,
          entityId: targetId,
          recordKind: SESSION_RECORD_KIND,
          sessionNumber: targetSes.sessionNumber || 1,
          sessionLabel: targetSes.sessionLabel || `Session #${targetSes.sessionNumber || 1}`,
          mergeMode: targetSes.mergeMode || 'snapshot',
          status: nextStatus,
          notes: targetSes.notes || '',
          rows: freshLiveRows,
          summary: snapSum,
          isDeleted: false,
          ...(targetSes.isLegacySynthetic
            ? { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }
            : {}),
          updatedBy: actorId,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
        }),
        { merge: true }
      );
      if (overrideStatus === 'ready_for_review') {
        batch.set(
          doc(db, OPENING_SESSIONS_COLLECTION, tabId),
          {
            tabId,
            status: 'ready_for_review',
            lastActiveUserId: actorId,
            lastActiveUserName: actorName,
            lastSavedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      await batch.commit();
      if (targetSes.isLegacySynthetic) {
        setActivePanel({ mode: 'edit', sessionId: targetId });
      }
      showToast(
        overrideStatus === 'ready_for_review'
          ? isAr
            ? `تم حفظ (${snapSum.completedItems}) إدخال وإرسال الجلسة للمراجعة`
            : `Synced ${snapSum.completedItems} entries & submitted for review`
          : snapSum.completedItems === 0
          ? isAr
            ? 'تمت مزامنة 0 إدخال غير صفري — تأكد من الضغط على «حفظ المسودة» بالأسفل أولاً'
            : 'Synced 0 non-zero entries — click "Save Draft" inside the form below first'
          : isAr
          ? `تم حفظ ${snapSum.completedItems} إدخال غير صفري داخل الجلسة`
          : `Synced ${snapSum.completedItems} non-zero entries to session`,
        snapSum.completedItems === 0 ? 'warning' : 'success'
      );
    } catch (err) {
      showAlert({
        title: isAr ? 'فشل الحفظ' : 'Sync Failed',
        message: err?.message || 'Failed to sync session snapshot.',
        variant: 'error',
      });
    } finally {
      setSavingSession(false);
    }
  };

  const handleApproveSession = async (ses) => {
    if (!isAdmin || !ses || isGloballyLocked || postingTab) return;

    const isLegacy = Boolean(ses.isLegacySynthetic);
    const mode = ses.mergeMode || 'snapshot';

    // Option A — Cumulative Merge with Zero-as-Null Conflict Detection
    if (!isLegacy && mode === 'cumulative') {
      const pool = displaySessions.filter(
        (s) => s.status !== 'superseded' && (s.status === 'posted_locked' || s.id === ses.id)
      );
      const mergeResult = detectAndMergeCumulativeSessions(tabId, pool, isAr);
      if (!mergeResult.ok) {
        const lines = mergeResult.conflicts.slice(0, 8).map((c) => {
          const detail = c.entries
            .map((e) => `${e.sessionLabel}: ${e.value.toLocaleString()}`)
            .join(' | ');
          return `• ${c.label} (${detail})`;
        });
        showAlert({
          title: isAr ? 'تعارض جلسات' : 'Session Conflict',
          message:
            (isAr
              ? 'تم العثور على قيَم غير صفرية متعارضة لنفس البند في أكثر من جلسة. القيمة (0) تُعامل كفارغة ولا تسبب تعارضاً:\n\n'
              : 'Conflicting non-zero entries were found for the same item across sessions (zero values are ignored as null):\n\n') +
            lines.join('\n'),
          variant: 'error',
        });
        return;
      }

      const confirmed = await showConfirm({
        title: isAr ? 'دمج وترحيل' : 'Merge & Post',
        message: isAr
          ? `لا توجد تعارضات! سيتم دمج (${mergeResult.mergedRows.length}) سجل غير صفري من الجلسات النشطة وترحيلها رسمياً إلى الحسابات.`
          : `Zero conflicts found! Merge ${mergeResult.mergedRows.length} non-zero entries across active sessions and post to GL?`,
        confirmLabel: isAr ? 'دمج وترحيل' : 'Merge & Post',
        cancelLabel: isAr ? 'إلغاء' : 'Cancel',
        variant: 'warning',
      });
      if (!confirmed) return;

      // Write merged canonical rows into live slots before invoking the Cloud Function
      try {
        const batch = writeBatch(db);
        const keepIds = new Set();
        mergeResult.mergedRows.forEach((row) => {
          if (!row?.id) return;
          keepIds.add(row.id);
          batch.set(
            doc(db, OPENING_RECORDS_COLLECTION, row.id),
            stripUndefinedDeep({ ...row, tabId, isDeleted: false }),
            { merge: true }
          );
        });
        liveRows.forEach((old) => {
          if (!keepIds.has(old.id)) {
            batch.set(
              doc(db, OPENING_RECORDS_COLLECTION, old.id),
              { tabId, isDeleted: true },
              { merge: true }
            );
          }
        });
        await batch.commit();
      } catch (err) {
        showAlert({
          title: isAr ? 'فشل الدمج' : 'Merge Failed',
          message: err?.message || 'Could not write merged rows.',
          variant: 'error',
        });
        return;
      }

      const postedOk = onTriggerPostTab ? await onTriggerPostTab() : true;
      if (postedOk) {
        await writeBatch(db)
          .set(
            doc(db, OPENING_RECORDS_COLLECTION, ses.id),
            {
              status: 'posted_locked',
              approvedBy: actorId,
              approvedByName: actorName,
              approvedAt: serverTimestamp(),
            },
            { merge: true }
          )
          .commit()
          .catch(() => {});
      }
      return;
    }

    // Option B — Snapshot Replace (or Legacy Session #1)
    if (!isLegacy && Array.isArray(ses.rows) && ses.rows.length > 0) {
      try {
        const batch = writeBatch(db);
        const keepIds = new Set();
        ses.rows.forEach((row) => {
          if (!row?.id) return;
          keepIds.add(row.id);
          batch.set(
            doc(db, OPENING_RECORDS_COLLECTION, row.id),
            stripUndefinedDeep({ ...row, tabId, isDeleted: false }),
            { merge: true }
          );
        });
        liveRows.forEach((old) => {
          if (!keepIds.has(old.id)) {
            batch.set(
              doc(db, OPENING_RECORDS_COLLECTION, old.id),
              { tabId, isDeleted: true },
              { merge: true }
            );
          }
        });
        await batch.commit();
      } catch (err) {
        showAlert({
          title: isAr ? 'فشل التطبيق' : 'Apply Failed',
          message: err?.message || 'Failed to apply session snapshot.',
          variant: 'error',
        });
        return;
      }
    }

    const postedOk = onTriggerPostTab ? await onTriggerPostTab() : true;
    if (postedOk && !isLegacy) {
      const statusBatch = writeBatch(db);
      displaySessions.forEach((other) => {
        if (other.id === ses.id || other.isLegacySynthetic) return;
        statusBatch.set(
          doc(db, OPENING_RECORDS_COLLECTION, other.id),
          { status: 'superseded', updatedAt: serverTimestamp() },
          { merge: true }
        );
      });
      statusBatch.set(
        doc(db, OPENING_RECORDS_COLLECTION, ses.id),
        {
          status: 'posted_locked',
          approvedBy: actorId,
          approvedByName: actorName,
          approvedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await statusBatch.commit().catch(() => {});
    }
  };

  const handleUnlockSession = async (ses) => {
    if (!isAdmin || !ses || isGloballyLocked) return;
    if (onTriggerUnlockTab) {
      await onTriggerUnlockTab();
    }
    if (!ses.isLegacySynthetic) {
      await writeBatch(db)
        .set(
          doc(db, OPENING_RECORDS_COLLECTION, ses.id),
          { status: 'in_progress', updatedAt: serverTimestamp() },
          { merge: true }
        )
        .commit()
        .catch(() => {});
    }
  };

  const nonZeroViewRows = useMemo(() => {
    if (!activeSession || activePanel?.mode !== 'view') return [];
    const src = Array.isArray(activeSession.rows) ? activeSession.rows : [];
    return src.filter((r) => isLiveOpeningRecord(r) && getRecordNumericValue(tabId, r) > 0);
  }, [activeSession, activePanel, tabId]);

  return (
    <div
      className={
        isDrawerMode
          ? 'space-y-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/80'
          : 'space-y-4'
      }
    >
      {/* 1. Top Sessions Header + New Session CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div
          className="flex items-center gap-2 text-xs font-black text-slate-800"
          title={
            isAr
              ? 'جلسات الإدخال التاريخية لهذا التبويب'
              : 'Historical entry sessions for this tab'
          }
        >
          <Layers className="w-4 h-4 text-brand-600" />
          <span>{isAr ? 'سجل الجلسات (متقدم / متعدد المستخدمين)' : 'Sessions History (Multi-User)'}</span>
          <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 font-mono text-[10px] font-bold text-slate-600 tabular-nums">
            {displaySessions.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!isGloballyLocked && (
            <button
              type="button"
              onClick={() => {
                setNewLabel(isAr ? `جلسة #${nextSessionNumber}` : `Session #${nextSessionNumber}`);
                setCreating((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-brand-300 bg-white hover:bg-brand-50 text-brand-800 text-[11px] font-bold transition cursor-pointer"
            >
              {creating ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{creating ? (isAr ? 'إلغاء' : 'Cancel') : (isAr ? 'جلسة جديدة' : 'New Session')}</span>
            </button>
          )}
          {isDrawerMode && onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              title={isAr ? 'إغلاق السجل' : 'Close History'}
              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Inline New Session Form */}
      {creating && (
        <div className="p-4 rounded-xl border border-brand-200 bg-brand-50/40 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-bold text-slate-700">
                {isAr ? 'اسم الجلسة' : 'Session Name'}
              </span>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={isAr ? `جلسة #${nextSessionNumber}` : `Session #${nextSessionNumber}`}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-brand-500/30"
              />
            </label>
            <label className="space-y-1" title={isAr ? 'ملاحظات اختيارية' : 'Optional notes'}>
              <span className="font-bold text-slate-700">
                {isAr ? 'ملاحظات' : 'Notes'}
              </span>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder={isAr ? 'ملاحظة مختصرة...' : 'Short note...'}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-brand-500/30"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {Object.values(SESSION_MERGE_MODES).map((m) => {
              const selected = newMode === m.id;
              const shortMode = SHORT_MODE_LABELS[m.id] || { ar: m.labelAr, en: m.labelEn };
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setNewMode(m.id)}
                  title={isAr ? `${m.labelAr} — ${m.descAr}` : `${m.labelEn} — ${m.descEn}`}
                  className={`text-start px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                    selected
                      ? 'bg-white border-brand-500 ring-2 ring-brand-500/20'
                      : 'bg-white/70 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="font-black text-slate-900">
                    {isAr ? shortMode.ar : shortMode.en}
                  </span>
                  <span
                    className={`w-3.5 h-3.5 rounded-full border-2 shrink-0 ${
                      selected ? 'border-brand-600 bg-brand-600' : 'border-slate-300 bg-white'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-bold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={savingSession}
              onClick={handleCreateSession}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isAr ? 'بدء الجلسة' : 'Start Session'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Active Session Inline Form (Edit / Resume) */}
      {activePanel?.mode === 'edit' && activeSession && (
        <div className="rounded-xl border border-brand-300 bg-white overflow-hidden">
          <div className="px-3.5 py-2.5 bg-brand-50 border-b border-brand-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-col leading-tight">
                <span className="font-black text-brand-900">
                  #{activeSession.sessionNumber} — {activeSession.sessionLabel}
                </span>
                <CopyableCode code={activeSession.id} />
              </div>
              {(() => {
                const editModeMeta = SESSION_MERGE_MODES[activeSession.mergeMode] || SESSION_MERGE_MODES.snapshot;
                const editShortMode = SHORT_MODE_LABELS[editModeMeta.id] || { ar: editModeMeta.labelAr, en: editModeMeta.labelEn };
                return (
                  <span
                    title={isAr ? `${editModeMeta.labelAr} — ${editModeMeta.descAr}` : `${editModeMeta.labelEn} — ${editModeMeta.descEn}`}
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${editModeMeta.badgeCls}`}
                  >
                    {isAr ? editShortMode.ar : editShortMode.en}
                  </span>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={savingSession}
                onClick={() => handleSyncLiveToSession(activeSession)}
                title={
                  isAr
                    ? 'مزامنة وحفظ القيم المحفوظة بالمسودة داخل هذه الجلسة'
                    : 'Sync saved draft values into this session snapshot'
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand-300 hover:bg-brand-100 text-brand-800 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isAr ? 'حفظ اللقطة' : 'Sync Session'}</span>
              </button>
              <button
                type="button"
                disabled={savingSession}
                onClick={() => handleSyncLiveToSession(activeSession, 'ready_for_review')}
                title={
                  isAr
                    ? 'حفظ اللقطة وإرسال الجلسة لمراجعة المدير العام'
                    : 'Sync snapshot and submit session for review'
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isAr ? 'للمراجعة' : 'Submit'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                title={isAr ? 'إغلاق' : 'Close'}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-bold cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{isAr ? 'إغلاق' : 'Close'}</span>
              </button>
            </div>
          </div>

          <div
            title={
              isAr
                ? '1) أدخل القيم بالأسفل واضغط «حفظ المسودة» داخل النموذج — 2) ثم اضغط «حفظ اللقطة» أو «للمراجعة» بالأعلى.'
                : 'Step 1: Enter values below & click "Save Draft" inside the form — Step 2: Click "Sync Session" or "Submit" above.'
            }
            className="px-3.5 py-2 bg-amber-50/70 border-b border-amber-200/80 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              {isAr
                ? 'احفظ المسودة أولاً ثم اضغط «حفظ اللقطة»'
                : 'Save Draft first, then click Sync Session'}
            </span>
          </div>

          {!isDrawerMode && <div className="p-3">{children}</div>}
        </div>
      )}

      {/* 4. Read-only Filled Session Viewer */}
      {activePanel?.mode === 'view' && activeSession && (
        <div className="rounded-xl border border-slate-300 bg-white overflow-hidden">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Eye className="w-4 h-4 text-slate-500" />
              <div className="flex flex-col leading-tight">
                <span className="font-black text-slate-900">
                  #{activeSession.sessionNumber} — {activeSession.sessionLabel}
                </span>
                <CopyableCode code={activeSession.id} />
              </div>
              {(() => {
                const viewStatusMeta = SESSION_STATUS_META[activeSession.status] || SESSION_STATUS_META.draft;
                const viewShortStatus = SHORT_SESSION_STATUS_LABELS[activeSession.status] || SHORT_SESSION_STATUS_LABELS.draft;
                return (
                  <span
                    title={isAr ? viewStatusMeta.labelAr : viewStatusMeta.labelEn}
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${viewStatusMeta.badgeCls}`}
                  >
                    {isAr ? viewShortStatus.ar : viewShortStatus.en}
                  </span>
                );
              })()}
              {activeSession.notes && (
                <span className="text-[11px] text-slate-500 truncate max-w-[220px]" title={activeSession.notes}>
                  — {activeSession.notes}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {isSessionEditable(activeSession) && (
                <button
                  type="button"
                  onClick={() => setActivePanel({ mode: 'edit', sessionId: activeSession.id })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isAr ? 'استكمال' : 'Resume'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                className="p-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label={isAr ? 'إغلاق' : 'Close'}
                title={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/80 border-b border-slate-200 text-[11px] text-slate-500 sticky top-0">
                <tr>
                  <th className="py-2 px-3 text-start">{isAr ? 'البند' : 'Item'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'القيمة' : 'Value'}</th>
                  <th className="py-2 px-3 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {nonZeroViewRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3}
                      className="py-6 text-center text-slate-400"
                      title={
                        isAr
                          ? 'لا توجد إدخالات غير صفرية محفوظة في لقطة هذه الجلسة بعد.'
                          : 'No non-zero entries saved in this session snapshot yet.'
                      }
                    >
                      {isAr ? 'لا توجد إدخالات محفوظة' : 'No saved entries'}
                    </td>
                  </tr>
                ) : (
                  nonZeroViewRows.map((r, i) => (
                    <tr key={r.id || i}>
                      <td className="py-1.5 px-3">
                        <div className="font-semibold text-slate-800">
                          {resolveRecordDisplayLabel(tabId, r, isAr)}
                        </div>
                        {r.id && <CopyableCode code={r.id} />}
                      </td>
                      <td className="py-1.5 px-3 text-end font-mono font-bold text-slate-900 tabular-nums">
                        {getRecordNumericValue(tabId, r).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="py-1.5 px-3 text-slate-500">{r.notes || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. Sessions Log Table (Always Visible Underneath) */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
              <tr>
                <th className="py-2 px-3 text-center w-12">#</th>
                <th className="py-2 px-3 text-start">{isAr ? 'الجلسة' : 'Session'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'الوضع' : 'Mode'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-2 px-3 text-end">{isAr ? 'الإدخالات' : 'Entries'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'آخر تحديث' : 'Updated'}</th>
                <th className="py-2 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displaySessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد جلسات بعد' : 'No sessions yet'}
                      subtitle={
                        isAr
                          ? 'اضغط «جلسة جديدة» لبدء إدخال الأرصدة الافتتاحية.'
                          : 'Click "New Session" to start entering opening balances.'
                      }
                      actionLabel={!isGloballyLocked ? (isAr ? 'جلسة جديدة' : 'New Session') : ''}
                      onAction={
                        !isGloballyLocked
                          ? () => {
                              setNewLabel(isAr ? `جلسة #${nextSessionNumber}` : `Session #${nextSessionNumber}`);
                              setCreating(true);
                            }
                          : null
                      }
                    />
                  </td>
                </tr>
              ) : (
                displaySessions.map((ses) => {
                  const modeMeta = SESSION_MERGE_MODES[ses.mergeMode] || SESSION_MERGE_MODES.snapshot;
                  const shortMode = SHORT_MODE_LABELS[modeMeta.id] || { ar: modeMeta.labelAr, en: modeMeta.labelEn };
                  const statusMeta = SESSION_STATUS_META[ses.status] || SESSION_STATUS_META.draft;
                  const shortStatus = SHORT_SESSION_STATUS_LABELS[ses.status] || SHORT_SESSION_STATUS_LABELS.draft;
                  const editable = isSessionEditable(ses);
                  const sum = ses.summary || summarizeSessionSnapshot(tabId, ses.rows || []);
                  const isSelected = activePanel?.sessionId === ses.id;

                  return (
                    <tr
                      key={ses.id}
                      onClick={() => setActivePanel({ mode: 'view', sessionId: ses.id })}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-brand-50/50' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-600 tabular-nums">
                        {ses.sessionNumber}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900" title={ses.notes || ses.sessionLabel}>
                          {ses.sessionLabel}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <CopyableCode code={ses.id} />
                          {ses.notes && (
                            <span
                              className="text-[10px] text-slate-400 truncate max-w-[180px]"
                              title={ses.notes}
                            >
                              {ses.notes}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          title={isAr ? `${modeMeta.labelAr} — ${modeMeta.descAr}` : `${modeMeta.labelEn} — ${modeMeta.descEn}`}
                          className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${modeMeta.badgeCls}`}
                        >
                          {isAr ? shortMode.ar : shortMode.en}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          title={isAr ? statusMeta.labelAr : statusMeta.labelEn}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusMeta.badgeCls}`}
                        >
                          {ses.status === 'posted_locked' && <CheckCircle2 className="w-3 h-3" />}
                          {ses.status === 'in_progress' && <AlertTriangle className="w-3 h-3" />}
                          {isAr ? shortStatus.ar : shortStatus.en}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-end font-mono font-bold text-slate-700 tabular-nums whitespace-nowrap">
                        {sum.completedItems || 0} / {sum.totalItems || 0}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 me-2">
                          <User className="w-3 h-3 text-slate-400" />
                          {ses.updatedByName || ses.createdByName || '—'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {formatShortTime(ses.updatedAt, isAr)}
                        </span>
                      </td>
                      <td
                        className="py-2.5 px-3 text-end whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <RowActionMenu
                            isAr={isAr}
                            size="xs"
                            items={[
                              {
                                key: 'view',
                                label: isAr ? 'عرض' : 'View',
                                icon: Eye,
                                onClick: () => setActivePanel({ mode: 'view', sessionId: ses.id }),
                              },
                              {
                                key: 'resume',
                                label: isAr ? 'استكمال' : 'Resume',
                                icon: Play,
                                tone: 'info',
                                hidden: !editable,
                                onClick: () => setActivePanel({ mode: 'edit', sessionId: ses.id }),
                              },
                              {
                                key: 'unlock',
                                label: isAr ? 'فتح للتعديل' : 'Unlock',
                                icon: Unlock,
                                tone: 'purple',
                                dividerBefore: true,
                                disabled: postingTab,
                                hidden: !(isAdmin && !isGloballyLocked && ses.status === 'posted_locked'),
                                onClick: () => handleUnlockSession(ses),
                              },
                              {
                                key: 'approve',
                                label: isAr ? 'اعتماد وترحيل' : 'Approve & Post',
                                icon: ShieldCheck,
                                tone: 'success',
                                dividerBefore: true,
                                disabled: postingTab,
                                hidden: !(isAdmin && !isGloballyLocked && ses.status !== 'posted_locked' && ses.status !== 'superseded'),
                                onClick: () => handleApproveSession(ses),
                              },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

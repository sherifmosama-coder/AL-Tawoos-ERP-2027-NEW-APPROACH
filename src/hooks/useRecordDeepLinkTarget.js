import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { readRecordDeepLinkParams } from '../utils/urlRouting';

function escapeAttrValue(raw) {
  return String(raw || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function findDeepLinkElement(recordId) {
  if (!recordId || typeof document === 'undefined') return null;
  const raw = String(recordId);
  const escaped = escapeAttrValue(raw);
  return (
    document.querySelector(`[data-comment-doc="${escaped}"]`) ||
    document.querySelector(`[data-highlight-id="${escaped}"]`) ||
    document.querySelector(`[data-row-id="${escaped}"]`) ||
    document.getElementById(`row-${raw}`) ||
    document.getElementById(`po-row-${raw}`) ||
    document.getElementById(`grn-row-${raw}`) ||
    document.getElementById(`wo-row-${raw}`) ||
    document.getElementById(`sales-order-row-${raw}`) ||
    document.getElementById(`loading-plan-card-${raw}`) ||
    document.getElementById(`inv-order-card-${raw}`) ||
    document.getElementById(`item-row-${raw}`) ||
    document.getElementById(raw)
  );
}

/**
 * Universal async-aware deep-link target hook for all ERP modules.
 *
 * - Reads `#<routeTabId>?module=<mod>&recordId=<id>[&subTab=<subTab>][&commentThread=<threadId>]`
 *   (plus legacy `highlight` and optional `extraIdParams`)
 * - Listens to live `hashchange` and `app_highlight_row` events (same-tab jumps)
 * - Waits until `enabled && !loading` (Firestore rows loaded)
 * - Switches `subTab` via `onSubTabChange` when specified
 * - Calls `onRevealRecord(recordId)` to clear blocking search/status/date/safe/pagination filters
 * - Scrolls smoothly into center view, applies a 4.5s amber highlight ring (both state & DOM class fallback),
 *   and dispatches `app_open_comment_thread` anchored to the row's live `DOMRect`
 * - If `recordId` is missing from loaded records, invokes `onNotFound(recordId)` once and still
 *   opens `app_open_comment_thread` centered when `commentThreadId` is present.
 */
export function useRecordDeepLinkTarget({
  routeTabId,
  acceptedTabs = [],
  extraIdParams = [],
  loading = false,
  enabled = true,
  hasRecord,
  onSubTabChange,
  onRevealRecord,
  onNotFound,
} = {}) {
  const expectedTabsKey = [routeTabId, ...(Array.isArray(acceptedTabs) ? acceptedTabs : [])]
    .filter(Boolean)
    .join('|');
  const expectedTabs = useMemo(
    () => (expectedTabsKey ? Array.from(new Set(expectedTabsKey.split('|'))) : []),
    [expectedTabsKey]
  );

  const extraParamsKey = (Array.isArray(extraIdParams) ? extraIdParams : [])
    .filter(Boolean)
    .join('|');
  const normalizedExtraParams = useMemo(
    () => (extraParamsKey ? extraParamsKey.split('|') : []),
    [extraParamsKey]
  );

  const [pendingTarget, setPendingTarget] = useState(() => {
    if (expectedTabs.length === 0 || typeof window === 'undefined') return null;
    const { recordId, commentThreadId, subTab } = readRecordDeepLinkParams(
      expectedTabs,
      normalizedExtraParams
    );
    if (!recordId && !commentThreadId && !subTab) return null;
    if (!recordId && !commentThreadId) return null;
    return { recordId, commentThreadId, subTab, seq: Date.now() };
  });
  const [highlightedRecordId, setHighlightedRecordId] = useState('');

  const handledSeqRef = useRef(0);
  const highlightTimerRef = useRef(null);
  const domHighlightRef = useRef(null);
  const hasRecordRef = useRef(hasRecord);
  const onSubTabChangeRef = useRef(onSubTabChange);
  const onRevealRef = useRef(onRevealRecord);
  const onNotFoundRef = useRef(onNotFound);

  useEffect(() => {
    hasRecordRef.current = hasRecord;
    onSubTabChangeRef.current = onSubTabChange;
    onRevealRef.current = onRevealRecord;
    onNotFoundRef.current = onNotFound;
  }, [hasRecord, onSubTabChange, onRevealRecord, onNotFound]);

  useEffect(() => {
    if (expectedTabs.length === 0 || typeof window === 'undefined') return undefined;

    const handleHashChange = () => {
      const { recordId, commentThreadId, subTab } = readRecordDeepLinkParams(
        expectedTabs,
        normalizedExtraParams
      );
      if (!recordId && !commentThreadId) return;
      setPendingTarget({ recordId, commentThreadId, subTab, seq: Date.now() + Math.random() });
    };

    const handleHighlightEvent = (e) => {
      const detail = e?.detail || {};
      const detailTab = String(detail.targetTab || '').trim();
      if (detailTab && !expectedTabs.includes(detailTab)) return;
      const recId = String(detail.recordId || detail.highlightId || '').trim();
      const threadId = String(detail.commentThreadId || '').trim();
      const subTab = String(detail.subTab || '').trim();
      if (!recId && !threadId) return;
      setPendingTarget({ recordId: recId, commentThreadId: threadId, subTab, seq: Date.now() + Math.random() });
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('app_highlight_row', handleHighlightEvent);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('app_highlight_row', handleHighlightEvent);
    };
  }, [expectedTabs, normalizedExtraParams]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (domHighlightRef.current?.el) {
        domHighlightRef.current.el.classList.remove(...domHighlightRef.current.classes);
      }
    };
  }, []);

  const triggerHighlightAndScroll = useCallback((el, recordId, commentThreadId) => {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      el.scrollIntoView();
    }

    // Remove previous DOM ring if jumping rapidly between rows
    if (domHighlightRef.current?.el) {
      domHighlightRef.current.el.classList.remove(...domHighlightRef.current.classes);
    }
    const ringClasses = ['ring-2', 'ring-inset', 'ring-amber-400', 'bg-amber-50/90', 'transition-colors'];
    el.classList.add(...ringClasses);
    domHighlightRef.current = { el, classes: ringClasses };

    setHighlightedRecordId(String(recordId || ''));
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      if (domHighlightRef.current?.el === el) {
        el.classList.remove(...ringClasses);
        domHighlightRef.current = null;
      }
      setHighlightedRecordId((prev) => (prev === String(recordId || '') ? '' : prev));
    }, 4500);

    if (commentThreadId) {
      setTimeout(() => {
        const rect = el.getBoundingClientRect();
        window.dispatchEvent(
          new CustomEvent('app_open_comment_thread', {
            detail: { threadId: commentThreadId, docId: String(recordId || ''), rect },
          })
        );
      }, 220);
    }
  }, []);

  useEffect(() => {
    if (!enabled || loading || !pendingTarget) return undefined;
    if (handledSeqRef.current === pendingTarget.seq) return undefined;

    const { recordId, commentThreadId, subTab, seq } = pendingTarget;
    handledSeqRef.current = seq;

    if (subTab && typeof onSubTabChangeRef.current === 'function') {
      onSubTabChangeRef.current(subTab);
    }

    // Session-level comment anchor inside OpeningSessionBar
    if (recordId && recordId.startsWith('OB-SESSION-')) {
      const el = findDeepLinkElement(recordId);
      if (el) {
        triggerHighlightAndScroll(el, recordId, commentThreadId);
      } else if (commentThreadId) {
        window.dispatchEvent(
          new CustomEvent('app_open_comment_thread', {
            detail: { threadId: commentThreadId, docId: recordId, rect: null },
          })
        );
      }
      return undefined;
    }

    // Comment-thread-only deep link (no recordId)
    if (!recordId && commentThreadId) {
      window.dispatchEvent(
        new CustomEvent('app_open_comment_thread', {
          detail: { threadId: commentThreadId, docId: '', rect: null },
        })
      );
      return undefined;
    }

    const exists = typeof hasRecordRef.current === 'function' ? Boolean(hasRecordRef.current(recordId)) : true;
    if (!exists) {
      if (typeof onNotFoundRef.current === 'function') {
        onNotFoundRef.current(recordId);
      }
      if (commentThreadId) {
        window.dispatchEvent(
          new CustomEvent('app_open_comment_thread', {
            detail: { threadId: commentThreadId, docId: recordId, rect: null },
          })
        );
      }
      return undefined;
    }

    // Reveal hidden row (clear search/filters/date ranges/pagination & expand collapsed groups)
    if (typeof onRevealRef.current === 'function') {
      onRevealRef.current(recordId);
    }

    let cancelled = false;
    let observer = null;
    let timeoutId = null;

    const tryLocate = () => {
      if (cancelled) return true;
      const el = findDeepLinkElement(recordId);
      if (el) {
        if (observer) observer.disconnect();
        if (timeoutId) clearTimeout(timeoutId);
        triggerHighlightAndScroll(el, recordId, commentThreadId);
        return true;
      }
      return false;
    };

    const rafId = requestAnimationFrame(() => {
      if (tryLocate()) return;
      if (typeof MutationObserver !== 'undefined' && document.body) {
        observer = new MutationObserver(() => {
          tryLocate();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        timeoutId = setTimeout(() => {
          if (observer) observer.disconnect();
          if (!cancelled && commentThreadId) {
            window.dispatchEvent(
              new CustomEvent('app_open_comment_thread', {
                detail: { threadId: commentThreadId, docId: recordId, rect: null },
              })
            );
          }
        }, 3500);
      }
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [enabled, loading, pendingTarget, triggerHighlightAndScroll]);

  return {
    highlightedRecordId,
    targetRecordId: pendingTarget?.recordId || '',
    targetSubTab: pendingTarget?.subTab || '',
  };
}

import { useEffect, useState, useRef, useCallback } from 'react';
import { readRecordDeepLinkParams } from '../utils/urlRouting';

function escapeAttrValue(raw) {
  return String(raw || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function findDeepLinkElement(recordId) {
  if (!recordId || typeof document === 'undefined') return null;
  const escaped = escapeAttrValue(recordId);
  return (
    document.querySelector(`[data-comment-doc="${escaped}"]`) ||
    document.querySelector(`[data-highlight-id="${escaped}"]`) ||
    document.getElementById(`row-${recordId}`) ||
    document.getElementById(String(recordId))
  );
}

/**
 * Reusable async-aware deep-link target hook for Opening Balances tabs.
 *
 * - Reads `#<routeTabId>?module=opening_balances&recordId=<id>[&commentThread=<threadId>]`
 * - Listens to live `hashchange` and `app_highlight_row` events (same-tab jumps)
 * - Waits until `loading === false` (Firestore rows fetched)
 * - Calls `onRevealRecord(recordId)` to clear blocking search/filters & expand collapsed groups
 * - Scrolls smoothly into view, highlights the row for 4.5s, and opens `app_open_comment_thread` if requested
 * - If `recordId` is missing from the loaded records, calls `onNotFound(recordId)` once (and still opens the comment thread centered if `commentThreadId` was provided)
 */
export function useOpeningDeepLinkTarget({
  routeTabId,
  loading = false,
  hasRecord,
  onRevealRecord,
  onNotFound,
} = {}) {
  const [pendingTarget, setPendingTarget] = useState(() => {
    if (!routeTabId || typeof window === 'undefined') return null;
    const { recordId, commentThreadId } = readRecordDeepLinkParams([routeTabId, 'opening_balances']);
    if (!recordId && !commentThreadId) return null;
    return { recordId, commentThreadId, seq: Date.now() };
  });
  const [highlightedRecordId, setHighlightedRecordId] = useState('');

  const handledSeqRef = useRef(0);
  const highlightTimerRef = useRef(null);
  const hasRecordRef = useRef(hasRecord);
  const onRevealRef = useRef(onRevealRecord);
  const onNotFoundRef = useRef(onNotFound);

  useEffect(() => {
    hasRecordRef.current = hasRecord;
    onRevealRef.current = onRevealRecord;
    onNotFoundRef.current = onNotFound;
  }, [hasRecord, onRevealRecord, onNotFound]);

  useEffect(() => {
    if (!routeTabId || typeof window === 'undefined') return undefined;

    const handleHashChange = () => {
      const { recordId, commentThreadId } = readRecordDeepLinkParams([routeTabId, 'opening_balances']);
      if (!recordId && !commentThreadId) return;
      setPendingTarget({ recordId, commentThreadId, seq: Date.now() + Math.random() });
    };

    const handleHighlightEvent = (e) => {
      const detail = e?.detail || {};
      const recId = String(detail.recordId || detail.highlightId || '').trim();
      const threadId = String(detail.commentThreadId || '').trim();
      if (!recId && !threadId) return;
      setPendingTarget({ recordId: recId, commentThreadId: threadId, seq: Date.now() + Math.random() });
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('app_highlight_row', handleHighlightEvent);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('app_highlight_row', handleHighlightEvent);
    };
  }, [routeTabId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const triggerHighlightAndScroll = useCallback((el, recordId, commentThreadId) => {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      el.scrollIntoView();
    }
    setHighlightedRecordId(String(recordId || ''));
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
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
    if (loading || !pendingTarget) return undefined;
    if (handledSeqRef.current === pendingTarget.seq) return undefined;

    const { recordId, commentThreadId, seq } = pendingTarget;
    handledSeqRef.current = seq;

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

    // Reveal hidden row (clear search/filters & expand collapsed groups)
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
  }, [loading, pendingTarget, triggerHighlightAndScroll]);

  return {
    highlightedRecordId,
    targetRecordId: pendingTarget?.recordId || '',
  };
}

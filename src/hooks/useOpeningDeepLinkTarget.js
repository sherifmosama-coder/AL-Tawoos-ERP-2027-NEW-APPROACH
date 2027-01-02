import { useRecordDeepLinkTarget } from './useRecordDeepLinkTarget';

/**
 * Thin wrapper around `useRecordDeepLinkTarget` for Opening Balances tabs.
 * Preserves 100% backwards compatibility with all 11 Opening Balances screens.
 */
export function useOpeningDeepLinkTarget({
  routeTabId,
  loading = false,
  hasRecord,
  onRevealRecord,
  onNotFound,
} = {}) {
  return useRecordDeepLinkTarget({
    routeTabId,
    acceptedTabs: ['opening_balances'],
    loading,
    hasRecord,
    onRevealRecord,
    onNotFound,
  });
}

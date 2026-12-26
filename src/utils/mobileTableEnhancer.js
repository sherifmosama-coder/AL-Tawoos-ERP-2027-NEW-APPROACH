/**
 * App-Wide Mobile Table -> Card Enhancer (#5)
 * Observes tables inside the ERP workspace `<main>` container, tags eligible data tables
 * (4+ header columns, non-print, non-nested) with `data-mobile-cards="true"`, and stamps
 * `data-label` on each `tbody td` from its matching `thead th` header text.
 *
 * Opt out on any specific table by adding `.no-mobile-cards` or `data-mobile-cards="false"`.
 */

const SKIP_SELECTOR = '.no-mobile-cards, .print-only, [data-print-slip], [data-mobile-cards="false"]';

function extractHeaderLabels(table) {
  const thead = table.tHead;
  if (!thead) return [];
  const headerRows = Array.from(thead.rows || []);
  if (headerRows.length === 0) return [];
  const lastRow = headerRows[headerRows.length - 1];
  return Array.from(lastRow.cells || []).map((cell) => {
    const raw = (cell.textContent || '').replace(/\s+/g, ' ').trim();
    return raw;
  });
}

function isEligibleTable(table) {
  if (!table || table.tagName !== 'TABLE') return false;
  if (table.matches(SKIP_SELECTOR)) return false;
  if (table.closest(SKIP_SELECTOR)) return false;
  if (table.parentElement?.closest('td, th')) return false;

  const labels = extractHeaderLabels(table);
  if (labels.length < 4) return false;
  if (!table.tBodies || table.tBodies.length === 0) return false;

  return true;
}

export function enhanceTableForMobileCards(table) {
  if (!isEligibleTable(table)) return false;

  const labels = extractHeaderLabels(table);
  if (table.getAttribute('data-mobile-cards') !== 'true') {
    table.setAttribute('data-mobile-cards', 'true');
  }

  Array.from(table.tBodies).forEach((tbody) => {
    Array.from(tbody.rows || []).forEach((row) => {
      if (row.getAttribute('data-mobile-enhanced-cols') === String(labels.length)) {
        // Still verify first cell label if empty to catch dynamic swaps
        const firstCell = row.cells?.[0];
        if (!firstCell || firstCell.hasAttribute('colspan') || firstCell.hasAttribute('data-label')) {
          return;
        }
      }

      let colIdx = 0;
      Array.from(row.cells || []).forEach((cell) => {
        const span = Math.max(1, Number(cell.getAttribute('colspan')) || 1);
        if (span > 1) {
          cell.removeAttribute('data-label');
        } else {
          const label = labels[colIdx] || '';
          if (label && cell.getAttribute('data-label') !== label) {
            cell.setAttribute('data-label', label);
          }
        }
        colIdx += span;
      });
      row.setAttribute('data-mobile-enhanced-cols', String(labels.length));
    });
  });

  return true;
}

export function enhanceAllTables(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
  const tables = rootEl.querySelectorAll('table');
  tables.forEach((table) => enhanceTableForMobileCards(table));
}

export function initMobileTableCardsObserver(rootEl) {
  if (!rootEl || typeof MutationObserver === 'undefined') return () => {};

  let rafId = 0;
  const scheduleScan = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      enhanceAllTables(rootEl);
    });
  };

  enhanceAllTables(rootEl);

  const observer = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
        scheduleScan();
        return;
      }
    }
  });

  observer.observe(rootEl, { childList: true, subtree: true });

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    observer.disconnect();
  };
}

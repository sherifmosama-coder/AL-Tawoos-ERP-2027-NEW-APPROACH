import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  TAB_ALLOWED_PARAMS,
  buildCanonicalHash,
  parseHashLocation,
} from '../src/utils/urlRouting.js';

test('TAB_ALLOWED_PARAMS preserves subTab and subSubTab on all 5 non-finance standardized workspaces', () => {
  assert.ok(TAB_ALLOWED_PARAMS.sales_invoicing.includes('subTab'));
  assert.ok(TAB_ALLOWED_PARAMS.sales_invoicing.includes('subSubTab'));
  assert.ok(TAB_ALLOWED_PARAMS.client_contracts.includes('subTab'));
  assert.ok(TAB_ALLOWED_PARAMS.fg_balances.includes('subTab'));
  assert.ok(TAB_ALLOWED_PARAMS.work_orders.includes('subTab'));
  assert.ok(TAB_ALLOWED_PARAMS.stock.includes('subTab'));

  const invHash = buildCanonicalHash(
    'sales_invoicing',
    'sales',
    new URLSearchParams('subTab=pending&subSubTab=needs_revision&orderId=SO-10')
  );
  assert.equal(invHash, '#sales_invoicing?module=sales&subTab=pending&subSubTab=needs_revision&orderId=SO-10');
  const invParsed = parseHashLocation(invHash);
  assert.equal(invParsed.params.get('subTab'), 'pending');
  assert.equal(invParsed.params.get('subSubTab'), 'needs_revision');

  const conHash = buildCanonicalHash('client_contracts', 'sales', new URLSearchParams('subTab=deductions'));
  assert.equal(conHash, '#client_contracts?module=sales&subTab=deductions');

  const fgHash = buildCanonicalHash('fg_balances', 'production', new URLSearchParams('subTab=stocktake'));
  assert.equal(fgHash, '#fg_balances?module=production&subTab=stocktake');
});

test('All 5 non-finance core workspaces standardize on FolderTabs and deep URL routing (leaving AdminControlPanel untouched)', () => {
  const invoicingSrc = fs.readFileSync(new URL('../src/components/SalesInvoicingMaster.jsx', import.meta.url), 'utf8');
  const contractsSrc = fs.readFileSync(new URL('../src/components/ClientContractsMaster.jsx', import.meta.url), 'utf8');
  const fgSrc = fs.readFileSync(new URL('../src/components/FgBalancesMaster.jsx', import.meta.url), 'utf8');
  const woSrc = fs.readFileSync(new URL('../src/components/WorkOrdersMaster.jsx', import.meta.url), 'utf8');
  const stockSrc = fs.readFileSync(new URL('../src/components/StockBalances.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/components/AdminControlPanel.jsx', import.meta.url), 'utf8');

  assert.match(invoicingSrc, /<FolderTabs[\s\S]*size="md"/);
  assert.match(invoicingSrc, /<FolderTabs[\s\S]*size="sm"/);
  assert.match(invoicingSrc, /getScopedHashParams\(\['sales_invoicing'\]\)/);
  assert.match(invoicingSrc, /syncTabHashParams\(\['sales_invoicing'\],\s*'sales'/);

  assert.match(contractsSrc, /<FolderTabs[\s\S]*size="md"/);
  assert.match(contractsSrc, /getScopedHashParams\(\['client_contracts'\]\)/);
  assert.match(contractsSrc, /syncTabHashParams\(\['client_contracts'\],\s*'sales'/);

  assert.match(fgSrc, /<FolderTabs[\s\S]*size="md"/);
  assert.match(fgSrc, /getScopedHashParams\(\['fg_balances'\]\)/);
  assert.match(fgSrc, /syncTabHashParams\(\['fg_balances'\],\s*'production'/);

  assert.match(woSrc, /<FolderTabs[\s\S]*size="md"/);
  assert.match(woSrc, /syncTabHashParams\(\['work_orders'\],\s*'production'/);

  assert.match(stockSrc, /<FolderTabs[\s\S]*size="md"/);
  assert.match(stockSrc, /syncTabHashParams\(\['stock'\],\s*'purchases'/);

  // Admin panel intentionally excluded per user scope ("5 core workspaces only")
  assert.equal(/FolderTabs/.test(adminSrc), false);
});

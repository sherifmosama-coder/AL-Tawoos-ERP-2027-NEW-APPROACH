import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  TAB_ALLOWED_PARAMS,
  buildCanonicalHash,
  parseHashLocation,
} from '../src/utils/urlRouting.js';

const READ_SRC = (relPath) => fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');

test('TAB_ALLOWED_PARAMS preserves stocktakeDate & mobileStocktake for fg_balances mobile QR deep-link', () => {
  const allowed = TAB_ALLOWED_PARAMS.fg_balances;
  assert.ok(allowed.includes('subTab'));
  assert.ok(allowed.includes('stocktakeDate'));
  assert.ok(allowed.includes('mobileStocktake'));
  assert.ok(allowed.includes('highlight'));

  const hash = buildCanonicalHash(
    'fg_balances',
    'production',
    new URLSearchParams('subTab=stocktake&stocktakeDate=2026-12-16&mobileStocktake=1')
  );
  assert.equal(hash, '#fg_balances?module=production&subTab=stocktake&stocktakeDate=2026-12-16&mobileStocktake=1');

  const parsed = parseHashLocation(hash);
  assert.equal(parsed.tab, 'fg_balances');
  assert.equal(parsed.params.get('module'), 'production');
  assert.equal(parsed.params.get('subTab'), 'stocktake');
  assert.equal(parsed.params.get('stocktakeDate'), '2026-12-16');
  assert.equal(parsed.params.get('mobileStocktake'), '1');
});

test('FilterToggleButton enforces unified icon-only <Filter /> button contract with floating blue badge', () => {
  const src = READ_SRC('../src/components/FilterToggleButton.jsx');
  assert.match(src, /import \{ Filter \} from 'lucide-react';/);
  assert.match(src, /data-filter-toggle="true"/);
  assert.match(src, /aria-expanded=\{isOpen\}/);
  assert.match(src, /bg-blue-600/);
  assert.match(src, /<Filter className=\{`\$\{iconClasses\} \$\{iconToneClasses\}`\} \/>/);
});

test('All ERP workspace components standardize collapsible filter bars onto FilterToggleButton (no SlidersHorizontal filter toggles)', () => {
  const standardizedComponents = [
    '../src/components/SalesLoadingPlanMaster.jsx',
    '../src/components/SalesOrdersMaster.jsx',
    '../src/components/SalesInvoicingMaster.jsx',
    '../src/components/invoicing/EtaSyncSubtab.jsx',
    '../src/components/TruckDispatchMaster.jsx',
    '../src/components/banks/BankTransactionsJournal.jsx',
    '../src/components/banks/BankChequesWorkspace.jsx',
    '../src/components/BanksMaster.jsx',
    '../src/components/DuesTrackingMaster.jsx',
    '../src/components/ClientReceivablesSubTab.jsx',
    '../src/components/CashSafesMaster.jsx',
    '../src/components/CustodiesAdvancesMaster.jsx',
    '../src/components/PartnerStatementsMaster.jsx',
    '../src/components/FinancialStatementsMaster.jsx',
    '../src/components/ChartOfAccountsMaster.jsx',
    '../src/components/FgBalancesMaster.jsx',
    '../src/components/FgDailyStocktakePanel.jsx',
    '../src/components/WorkOrdersMaster.jsx',
    '../src/components/FinishedGoodsInward.jsx',
    '../src/components/FaultyFGReturnMaster.jsx',
    '../src/components/ProductionPerformanceReports.jsx',
    '../src/components/LiquidTanksMaster.jsx',
    '../src/components/POCreation.jsx',
    '../src/components/GoodsReceipt.jsx',
    '../src/components/StockTransfers.jsx',
    '../src/components/StockBalances.jsx',
    '../src/components/StockLifecycleSubTab.jsx',
    '../src/components/SparePartsConsumption.jsx',
    '../src/components/ClientMaster.jsx',
    '../src/components/ClientContractsMaster.jsx',
    '../src/components/ClientSegmentsMaster.jsx',
    '../src/components/PriceListsMaster.jsx',
    '../src/components/FinishedProductsMaster.jsx',
    '../src/components/ItemMaster.jsx',
    '../src/components/SupplierMaster.jsx',
    '../src/components/BOMRecipesMaster.jsx',
    '../src/components/IntermediateBOMMaster.jsx',
    '../src/components/ProductionProcessesMaster.jsx',
    '../src/components/VehiclesMaster.jsx',
    '../src/components/WarehouseMaster.jsx',
    '../src/components/SafesMaster.jsx',
    '../src/components/BankAccountsMaster.jsx',
    '../src/components/DepartmentsMaster.jsx',
    '../src/components/EmployeesDirectoryMaster.jsx',
    '../src/components/ProductionWorkersMaster.jsx',
    '../src/components/UsersMaster.jsx',
    '../src/components/CategoriesMaster.jsx',
    '../src/components/FGCategoriesMaster.jsx',
    '../src/components/AuditLogsHub.jsx',
    '../src/components/AdminControlPanel.jsx',
    '../src/components/TabAppearanceManager.jsx',
  ];

  for (const rel of standardizedComponents) {
    const src = READ_SRC(rel);
    assert.match(src, /FilterToggleButton/, `${rel} must import/use FilterToggleButton`);
  }

  // Ensure previously mismatched SlidersHorizontal filter buttons were replaced
  for (const rel of [
    '../src/components/DuesTrackingMaster.jsx',
    '../src/components/ClientReceivablesSubTab.jsx',
    '../src/components/StockBalances.jsx',
    '../src/components/FinancialStatementsMaster.jsx',
  ]) {
    const src = READ_SRC(rel);
    assert.equal(/<SlidersHorizontal/.test(src), false, `${rel} must not use <SlidersHorizontal for filter toggles`);
  }

  // ClientMaster keeps SlidersHorizontal strictly for the Batch Quick Replace tool, while FilterToggleButton toggles isFilterBarOpen
  const clientSrc = READ_SRC('../src/components/ClientMaster.jsx');
  assert.match(clientSrc, /<FilterToggleButton[\s\S]*?isOpen=\{isFilterBarOpen\}/);
});

test('FG Daily Stocktake integrates QR deep-link, merge-safe local draft tracking, and mobile card view', () => {
  const stocktakeSrc = READ_SRC('../src/components/FgDailyStocktakePanel.jsx');
  const balancesSrc = READ_SRC('../src/components/FgBalancesMaster.jsx');
  const appSrc = READ_SRC('../src/App.jsx');

  assert.match(stocktakeSrc, /import MobileDeepLinkQrButton from '\.\/MobileDeepLinkQrButton';/);
  assert.match(stocktakeSrc, /<MobileDeepLinkQrButton[\s\S]*targetUrl=\{stocktakeQrUrl\}/);
  assert.match(stocktakeSrc, /mobileStocktake:\s*'1'/);
  assert.match(stocktakeSrc, /dirtyLineKeysRef/);
  assert.match(stocktakeSrc, /const stepLineDraft =/);
  assert.match(stocktakeSrc, /aria-label="Increase Cartons"/);
  assert.match(stocktakeSrc, /aria-label="Decrease Cartons"/);
  assert.match(stocktakeSrc, /inventorySaveFgDailyStocktake/);

  assert.match(balancesSrc, /stocktakeDate/);
  assert.match(balancesSrc, /mobileStocktake/);
  assert.match(appSrc, /window\.__appFocusFgBalances/);
  assert.match(appSrc, /app_focus_fg_balances/);
});

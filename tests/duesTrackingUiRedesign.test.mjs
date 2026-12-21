import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('DuesTrackingMaster uses folder-style merged subtabs and separates action triggers inside workspace header', () => {
  const src = fs.readFileSync(new URL('../src/components/DuesTrackingMaster.jsx', import.meta.url), 'utf8');
  const folderTabsSrc = fs.readFileSync(new URL('../src/components/FolderTabs.jsx', import.meta.url), 'utf8');
  const urlRoutingSrc = fs.readFileSync(new URL('../src/utils/urlRouting.js', import.meta.url), 'utf8');

  // Shared FolderTabs component implements role="tablist" with merged active tab & recessed inactive layer
  assert.match(folderTabsSrc, /role="tablist"/);
  assert.match(folderTabsSrc, /rounded-t-2xl/);
  assert.match(folderTabsSrc, /-mb-px z-20/);
  assert.match(folderTabsSrc, /border-b-0/);

  // DuesTrackingMaster renders FolderTabs at both Level-1 (suppliers/clients) and Level-2 (tranches/all_payments)
  assert.match(src, /<FolderTabs[\s\S]*?size="md"/);
  assert.match(src, /<FolderTabs[\s\S]*?size="sm"/);

  // Suppliers actions separated cleanly inside Workspace Header (not inside the Level-1 folder-tab rail)
  const tablistStart = src.indexOf('Level-1 Subtab Strip');
  const tablistEnd = src.indexOf('Merged Workspace Content Canvas');
  const tablistSlice = src.slice(tablistStart, tablistEnd);
  assert.equal(/setIsAllocModalOpen\(true\)|handleOpenPaymentModal/.test(tablistSlice), false);
  const allocBtnIdx = src.indexOf('setIsAllocModalOpen(true)', tablistEnd);
  const batchBtnIdx = src.indexOf('handleOpenPaymentModal([])', tablistEnd);
  assert.ok(tablistEnd > tablistStart && allocBtnIdx > tablistEnd && batchBtnIdx > tablistEnd);

  // Multi-level URL routing (subTab + subSubTab) synced cleanly and whitelisted
  assert.match(urlRoutingSrc, /subSubTab/);
  assert.match(src, /params\.set\('subSubTab'/);

  // 4-column KPI strip + collapsed-by-default filter & prepared drawers + Brand primary theme
  assert.match(src, /lg:grid-cols-4/);
  assert.match(src, /const \[showFiltersDrawer, setShowFiltersDrawer\] = useState\(false\)/);
  assert.match(src, /const \[showPreparedDrawer, setShowPreparedDrawer\] = useState\(false\)/);
  assert.match(src, /bg-brand-600/);
});

test('ClientReceivablesSubTab uses FolderTabs Level-2 sub-subtabs, separated header, 4-column KPIs & URL view sync', () => {
  const src = fs.readFileSync(new URL('../src/components/ClientReceivablesSubTab.jsx', import.meta.url), 'utf8');

  assert.match(src, /<FolderTabs[\s\S]*?size="sm"/);
  assert.match(src, /Separated Workspace Header & Action Buttons/);
  assert.match(src, /lg:grid-cols-4/);
  assert.match(src, /const \[showFiltersDrawer, setShowFiltersDrawer\] = useState\(false\)/);
  assert.match(src, /const \[showPreparedDrawer, setShowPreparedDrawer\] = useState\(false\)/);
  assert.match(src, /bg-brand-600/);
});

test('All Finance module workspaces standardize on FolderTabs & subTab/subSubTab URL routing', () => {
  const urlRoutingSrc = fs.readFileSync(new URL('../src/utils/urlRouting.js', import.meta.url), 'utf8');
  for (const key of ['cash_safes', 'banks', 'dues_tracking', 'accounts', 'party_statements', 'financial_statements']) {
    const line = urlRoutingSrc.split('\n').find((l) => l.includes(`${key}:`)) || '';
    assert.match(line, /subSubTab/, `${key} must whitelist subSubTab in TAB_ALLOWED_PARAMS`);
  }

  for (const relPath of [
    '../src/components/BanksMaster.jsx',
    '../src/components/banks/BankStatementsWorkspace.jsx',
    '../src/components/banks/BankChequesWorkspace.jsx',
    '../src/components/banks/BanksConfigTab.jsx',
    '../src/components/CashSafesMaster.jsx',
    '../src/components/ChartOfAccountsMaster.jsx',
    '../src/components/PartnerStatementsMaster.jsx',
    '../src/components/FinancialStatementsMaster.jsx',
  ]) {
    const compSrc = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');
    assert.match(compSrc, /<FolderTabs/, `${relPath} must use shared <FolderTabs />`);
  }
});

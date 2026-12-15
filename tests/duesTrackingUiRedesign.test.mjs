import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('DuesTrackingMaster uses folder-style merged subtabs and separates action triggers inside workspace header', () => {
  const src = fs.readFileSync(new URL('../src/components/DuesTrackingMaster.jsx', import.meta.url), 'utf8');

  // Folder-tab rail with merged active tab & recessed inactive tab
  assert.match(src, /role="tablist"/);
  assert.match(src, /rounded-t-2xl/);
  assert.match(src, /-mb-px z-20/);
  assert.match(src, /border-b-0/);

  // Suppliers actions separated cleanly inside Workspace Header (not inside the folder-tab rail)
  const tablistStart = src.indexOf('role="tablist"');
  const tablistEnd = src.indexOf('Merged Workspace Content Canvas');
  const tablistSlice = src.slice(tablistStart, tablistEnd);
  assert.equal(/setIsAllocModalOpen\(true\)|handleOpenPaymentModal/.test(tablistSlice), false);
  const allocBtnIdx = src.indexOf('setIsAllocModalOpen(true)', tablistEnd);
  const batchBtnIdx = src.indexOf('handleOpenPaymentModal([])', tablistEnd);
  assert.ok(tablistEnd > tablistStart && allocBtnIdx > tablistEnd && batchBtnIdx > tablistEnd);

  // 4-column KPI strip + collapsed-by-default filter & prepared drawers + Blue primary theme
  assert.match(src, /lg:grid-cols-4/);
  assert.match(src, /const \[showFiltersDrawer, setShowFiltersDrawer\] = useState\(false\)/);
  assert.match(src, /const \[showPreparedDrawer, setShowPreparedDrawer\] = useState\(false\)/);
  assert.match(src, /bg-blue-600/);
});

test('ClientReceivablesSubTab uses matching separated header, 4-column interactive KPIs, and collapsed filters', () => {
  const src = fs.readFileSync(new URL('../src/components/ClientReceivablesSubTab.jsx', import.meta.url), 'utf8');

  assert.match(src, /Separated Workspace Header & Action Buttons/);
  assert.match(src, /lg:grid-cols-4/);
  assert.match(src, /const \[showFiltersDrawer, setShowFiltersDrawer\] = useState\(false\)/);
  assert.match(src, /const \[showPreparedDrawer, setShowPreparedDrawer\] = useState\(false\)/);
  assert.match(src, /bg-blue-600/);
});

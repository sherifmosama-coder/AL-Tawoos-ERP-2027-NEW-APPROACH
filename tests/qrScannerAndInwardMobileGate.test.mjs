import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TAB_ALLOWED_PARAMS, buildCanonicalHash } from '../src/utils/urlRouting.js';
import {
  resolveScannedQrRoute,
  buildFgInwardMobileGateUrl,
} from '../src/utils/qrNavigationHelpers.js';

const READ_SRC = (relPath) => fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');

test('resolveScannedQrRoute resolves internal ERP URLs, bare hashes, raw pallet codes, and JSON payloads', () => {
  // 1. Hosted ERP hash deep link (e.g. FG Stocktake mobile QR)
  const stocktakeUrl =
    'https://al-tawoos-erp.web.app/#fg_balances?module=production&subTab=stocktake&stocktakeDate=2026-12-16&mobileStocktake=1';
  const r1 = resolveScannedQrRoute(stocktakeUrl, 'https://al-tawoos-erp.web.app');
  assert.equal(r1.kind, 'internal_route');
  assert.equal(r1.tabId, 'fg_balances');
  assert.equal(
    r1.canonicalHash,
    '#fg_balances?module=production&subTab=stocktake&stocktakeDate=2026-12-16&mobileStocktake=1'
  );

  // 2. Hosted ERP pallet sticker query URL (?palletId=...)
  const r2 = resolveScannedQrRoute(
    'https://al-tawoos-erp.web.app/?palletId=PAL-WO-105-P02',
    'https://al-tawoos-erp.web.app'
  );
  assert.equal(r2.kind, 'internal_route');
  assert.equal(r2.tabId, 'fg_inward');
  assert.equal(r2.palletId, 'PAL-WO-105-P02');
  assert.equal(r2.canonicalHash, '#fg_inward?module=production&palletId=PAL-WO-105-P02');

  // 3. Raw pallet ID barcode
  const r3 = resolveScannedQrRoute('PAL-2026-99-P01');
  assert.equal(r3.kind, 'internal_route');
  assert.equal(r3.tabId, 'fg_inward');
  assert.equal(r3.palletId, 'PAL-2026-99-P01');

  // 4. Bare hash route
  const r4 = resolveScannedQrRoute('#fg_inward?module=production&mobileGate=1');
  assert.equal(r4.kind, 'internal_route');
  assert.equal(r4.tabId, 'fg_inward');
  assert.equal(r4.canonicalHash, '#fg_inward?module=production&mobileGate=1');

  // 5. External domain rejected as external_url
  const r5 = resolveScannedQrRoute('https://example.com/foo', 'https://al-tawoos-erp.web.app');
  assert.equal(r5.kind, 'external_url');
  assert.equal(r5.url, 'https://example.com/foo');

  // 6. Unknown text
  assert.equal(resolveScannedQrRoute('random plain text').kind, 'unknown');
  assert.equal(resolveScannedQrRoute('').kind, 'unknown');
});

test('fg_inward URL routing preserves mobileGate & palletId and builds canonical deep-link URL', () => {
  assert.ok(TAB_ALLOWED_PARAMS.fg_inward.includes('palletId'));
  assert.ok(TAB_ALLOWED_PARAMS.fg_inward.includes('mobileGate'));

  const hash = buildCanonicalHash(
    'fg_inward',
    'production',
    new URLSearchParams('mobileGate=1&palletId=PAL-01')
  );
  assert.equal(hash, '#fg_inward?module=production&palletId=PAL-01&mobileGate=1');

  const fullUrl = buildFgInwardMobileGateUrl('https://al-tawoos-erp.web.app');
  assert.equal(fullUrl, 'https://al-tawoos-erp.web.app#fg_inward?module=production&mobileGate=1');
});

test('FinishedGoodsInward, DepartmentsMaster, and EmployeesDirectoryMaster prevent flex-col shrink with w-full', () => {
  for (const rel of [
    '../src/components/FinishedGoodsInward.jsx',
    '../src/components/DepartmentsMaster.jsx',
    '../src/components/EmployeesDirectoryMaster.jsx',
  ]) {
    const src = READ_SRC(rel);
    assert.match(src, /\bw-full\b[^"\n]*\bmax-w-7xl\b[^"\n]*\bmx-auto\b/, `${rel} must include w-full alongside max-w-7xl mx-auto`);
  }
});

test('LandingPage, TopNavbar, and FinishedGoodsInward wire QrScannerModal and Mobile Gate safely without TDZ', () => {
  const scannerSrc = READ_SRC('../src/components/QrScannerModal.jsx');
  const landingSrc = READ_SRC('../src/components/LandingPage.jsx');
  const navbarSrc = READ_SRC('../src/components/TopNavbar.jsx');
  const appSrc = READ_SRC('../src/App.jsx');
  const inwardSrc = READ_SRC('../src/components/FinishedGoodsInward.jsx');

  // Cross-device pure-JS decoder + photo capture fallback
  assert.match(scannerSrc, /import jsQR from 'jsqr';/);
  assert.match(scannerSrc, /navigator\.mediaDevices\?\.getUserMedia/);
  assert.match(scannerSrc, /capture="environment"/);

  // Entry triggers visible on LandingPage + App root (and intentionally removed from TopNavbar)
  assert.match(landingSrc, /onOpenQrScanner/);
  assert.equal(/onOpenQrScanner/.test(navbarSrc), false);
  assert.match(appSrc, /<QrScannerModal/);
  assert.match(appSrc, /app_focus_fg_inward/);

  // FinishedGoodsInward integrates MobileDeepLinkQrButton & QrScannerModal without TDZ
  assert.match(inwardSrc, /<MobileDeepLinkQrButton[\s\S]*targetUrl=\{fgInwardQrUrl\}/);
  assert.match(inwardSrc, /<QrScannerModal[\s\S]*isOpen=\{isPalletScannerOpen\}/);

  const pendingIdx = inwardSrc.indexOf('const pendingInwardPallets = useMemo');
  const focusEffectIdx = inwardSrc.indexOf("window.addEventListener('app_focus_fg_inward'");
  assert.ok(pendingIdx > 0 && focusEffectIdx > pendingIdx, 'app_focus_fg_inward effect must come after pendingInwardPallets declaration (TDZ guard)');
});

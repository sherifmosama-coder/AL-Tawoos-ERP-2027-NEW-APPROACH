import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getCompanyLogoSrc, getCompanyLogoFallbackSrc } from '../src/utils/brandLogos.js';

const READ_SRC = (relPath) => fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');

function walkFiles(dirUrl) {
  let out = [];
  for (const e of fs.readdirSync(dirUrl, { withFileTypes: true })) {
    const childUrl = new URL(e.name + (e.isDirectory() ? '/' : ''), dirUrl);
    if (e.isDirectory()) out = out.concat(walkFiles(childUrl));
    else if (/\.(js|jsx)$/.test(e.name)) out.push(childUrl);
  }
  return out;
}

test('TopNavbar does not render QR scanner button while LandingPage retains Scan QR', () => {
  const navbarSrc = READ_SRC('../src/components/TopNavbar.jsx');
  const landingSrc = READ_SRC('../src/components/LandingPage.jsx');
  const appSrc = READ_SRC('../src/App.jsx');

  assert.equal(/onOpenQrScanner|<QrCode/.test(navbarSrc), false);
  assert.match(landingSrc, /onOpenQrScanner/);
  assert.match(appSrc, /onOpenQrScanner=\{/);
});

test('Zero native browser alert/confirm/prompt dialogs remain in src/', () => {
  const files = walkFiles(new URL('../src/', import.meta.url));
  const offenders = [];

  for (const fileUrl of files) {
    const content = fs.readFileSync(fileUrl, 'utf8');
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      if (/\b(window\.)?(alert|confirm|prompt)\s*\(/.test(line)) {
        offenders.push(`${path.basename(fileUrl.pathname)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(offenders, [], `Found native browser dialogs:\n${offenders.join('\n')}`);
});

test('NotificationContext provides showAlert, showConfirm, and showPrompt (both object and positional signatures)', () => {
  const ctxSrc = READ_SRC('../src/context/NotificationContext.jsx');
  assert.match(ctxSrc, /const showConfirm = useCallback/);
  assert.match(ctxSrc, /const showAlert = useCallback/);
  assert.match(ctxSrc, /const showPrompt = useCallback/);
  assert.match(ctxSrc, /THEMED PROMPT MODAL/);
});

test('English logo asset exists and all printout components switch cleanly via getCompanyLogoSrc', () => {
  assert.ok(fs.existsSync(new URL('../public/logo-en.png', import.meta.url)));
  assert.equal(getCompanyLogoSrc(true), '/logo.svg');
  assert.equal(getCompanyLogoSrc(false), '/logo-en.png');
  assert.equal(getCompanyLogoSrc(false, 'https://al-tawoos-erp.web.app'), 'https://al-tawoos-erp.web.app/logo-en.png');
  assert.equal(getCompanyLogoFallbackSrc(false), '/logo.svg');

  const printoutFiles = [
    '../src/utils/invoicePrintBuilder.js',
    '../src/components/CashVoucherPrintSlip.jsx',
    '../src/components/CustodyAcknowledgmentPrintSlip.jsx',
    '../src/components/SupplierPaymentPrintSlip.jsx',
    '../src/components/JournalVoucherPrintSlip.jsx',
    '../src/components/GoodsReceiptPrintSlip.jsx',
    '../src/components/StockTransferPrintSlip.jsx',
    '../src/components/StockBalances.jsx',
    '../src/components/POCreation.jsx',
    '../src/components/GoodsReceipt.jsx',
    '../src/components/StockTransfers.jsx',
  ];

  for (const rel of printoutFiles) {
    const src = READ_SRC(rel);
    assert.match(src, /getCompanyLogoSrc/, `${rel} must use getCompanyLogoSrc`);
    assert.equal(/src="\/logo\.svg"/.test(src), false, `${rel} must not hardcode src="/logo.svg"`);
  }
});

test('PeacockLoader animation replaces generic Loader2 / text loading placeholders consistently', () => {
  const loaderSrc = READ_SRC('../src/components/PeacockLoader.jsx');
  assert.match(loaderSrc, /xxs:\s*'w-4 h-auto'/);
  assert.match(loaderSrc, /white:\s*\{/);

  for (const rel of [
    '../src/components/ClientContractsMaster.jsx',
    '../src/components/ClientMaster.jsx',
    '../src/components/ClientReceivablesSubTab.jsx',
    '../src/components/ClientSegmentsMaster.jsx',
    '../src/components/PriceListsMaster.jsx',
    '../src/components/PricingStrategiesModal.jsx',
    '../src/components/banks/BankSmartChipPopover.jsx',
    '../src/components/banks/BankStatementsWorkspace.jsx',
    '../src/components/banks/BankTransactionModal.jsx',
    '../src/components/banks/BankJournalInlineRow.jsx',
    '../src/components/invoicing/EtaUnitMappingModal.jsx',
    '../src/components/invoicing/InvoiceAuditTrailModal.jsx',
    '../src/components/shared/QuickDocumentPreviewModal.jsx',
    '../src/components/ClientManyToManySettlementModal.jsx',
    '../src/components/FgDailyStocktakePanel.jsx',
  ]) {
    const src = READ_SRC(rel);
    assert.match(src, /<PeacockLoader/, `${rel} must use <PeacockLoader />`);
    assert.equal(/<Loader2/.test(src), false, `${rel} must not use <Loader2 />`);
  }
});

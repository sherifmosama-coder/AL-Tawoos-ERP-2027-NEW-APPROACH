import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CHEQUE_FRAME_ASPECT,
  ID_CARD_FRAME_ASPECT,
  buildSupplierVoucherQrUrl,
  computeChequeFrameTransform,
  computeNormalizedImageDimensions,
  getDefaultVoucherSplitMode,
  resolveSupplierPaymentPrintMeta,
} from '../src/utils/supplierVoucherPrintHelpers.js';

test('computeChequeFrameTransform calculates cover-fit scale, rotation swap, pan, and zoom clamps', () => {
  assert.equal(CHEQUE_FRAME_ASPECT, 2.15);

  const tf0 = computeChequeFrameTransform({
    naturalWidth: 1920,
    naturalHeight: 1080,
    frameWidth: 960,
    zoom: 1.5,
    rotationDeg: 0,
    panX: 30,
    panY: -20,
  });
  assert.equal(tf0.frameHeight, 447);
  assert.equal(tf0.finalScale, 0.75); // base 0.5 * 1.5
  assert.equal(tf0.translateX, 510);
  assert.equal(tf0.translateY, 203.5);

  // 90 deg rotation swaps natural width/height for cover scale calculation
  const tf90 = computeChequeFrameTransform({
    naturalWidth: 1000,
    naturalHeight: 2000,
    frameWidth: 960,
    frameHeight: 447,
    zoom: 1,
    rotationDeg: 90,
  });
  assert.equal(tf90.finalScale, 0.48); // max(960/2000, 447/1000) = 0.48
});

test('resolveSupplierPaymentPrintMeta keeps cheque photo optional and handles supplier vs general outgoing payees', () => {
  // 1. Cheque without image -> canPrint = true (optional photo), hasChequeImage = false
  const chqMissing = resolveSupplierPaymentPrintMeta({
    voucherTarget: {
      sourceType: 'bank_tx',
      sourceId: 'BNK-1',
      channel: 'bank_cheque',
      supplierId: 'SUP-1',
      attachments: [{ id: 'pdf-1', mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AAA' }],
    },
  });
  assert.equal(chqMissing.isCheque, true);
  assert.equal(chqMissing.hasChequeImage, false);
  assert.equal(chqMissing.canPrint, true);
  assert.equal(chqMissing.isSupplierPayee, true);
  assert.equal(chqMissing.imageAttachments.length, 0);
  assert.match(chqMissing.undertakingAr, /لا تبرأ الذمة إلا بالصرف/);

  // 2. Cheque with multiple attachments prioritizes cheque_copy and sets hasChequeImage = true
  const chqReady = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'bank_tx', sourceId: 'BNK-1', channel: 'bank_cheque', supplierId: 'SUP-1' },
    bankDoc: {
      tranxType: 'cheque_out',
      partnerType: 'supplier',
      attachments: [
        { id: 'raw-1', mimeType: 'image/png', dataUrl: 'data:image/png;base64,RAW', kind: 'attachment' },
        { id: 'cpy-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,CHQ', kind: 'cheque_copy' },
      ],
    },
    batchDoc: { allocatedItems: [{ docId: 'GRN-1', releasedAmount: 15000 }] },
  });
  assert.equal(chqReady.canPrint, true);
  assert.equal(chqReady.hasChequeImage, true);
  assert.equal(chqReady.imageAttachments.length, 2);
  assert.equal(chqReady.resolvedSelectedImage, 'data:image/jpeg;base64,CHQ');
  assert.equal(chqReady.allocatedItems.length, 1);

  // 3. General (non-supplier) outgoing bank transfer / cheque -> general payee undertaking copy
  const generalOut = resolveSupplierPaymentPrintMeta({
    voucherTarget: {
      sourceType: 'bank_tx',
      sourceId: 'BNK-9',
      channel: 'bank_transfer',
      payeeType: 'general',
      supplierName: 'مصاريف نقل وشحن',
    },
  });
  assert.equal(generalOut.canPrint, true);
  assert.equal(generalOut.isSupplierPayee, false);
  assert.match(generalOut.undertakingAr, /بصفة رسمية/);
  assert.doesNotMatch(generalOut.undertakingAr, /المورد/);

  // 4. Cash disbursement or Bank transfer without image -> canPrint = true
  const cashMeta = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'VCH-1', channel: 'cash_voucher', supplierId: 'SUP-1' },
  });
  assert.equal(cashMeta.isCheque, false);
  assert.equal(cashMeta.isCash, true);
  assert.equal(cashMeta.canPrint, true);
  assert.match(cashMeta.undertakingAr, /استلمت المبلغ الموضح أعلاه/);
});

test('Supplier Payment Voucher print triggers & 2-up A4 slip include company logo and exclude stamp boxes', () => {
  const slipSrc = fs.readFileSync(new URL('../src/components/SupplierPaymentPrintSlip.jsx', import.meta.url), 'utf8');
  assert.match(slipSrc, /renderHalfVoucher\('original'\)/);
  assert.match(slipSrc, /renderHalfVoucher\('copy'\)/);
  assert.match(slipSrc, /getCompanyLogoSrc\(slipIsAr\)/);
  assert.match(slipSrc, /body > \*:not\(#supplier-payment-print-portal\) \{\s*display: none !important;/);
  assert.match(slipSrc, /h-\[132mm\]/);
  assert.equal(/ختم الشركة|ختم المورد|Company Stamp|Rep Sign & Stamp/.test(slipSrc), false);
  assert.match(slipSrc, /financeAttachChequeCopy/);

  const duesSrc = fs.readFileSync(new URL('../src/components/DuesTrackingMaster.jsx', import.meta.url), 'utf8');
  const journalSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionsJournal.jsx', import.meta.url), 'utf8');
  const chequesSrc = fs.readFileSync(new URL('../src/components/banks/BankChequesWorkspace.jsx', import.meta.url), 'utf8');
  const urlRoutingSrc = fs.readFileSync(new URL('../src/utils/urlRouting.js', import.meta.url), 'utf8');
  const fnSrc = fs.readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  const captureSrc = fs.readFileSync(new URL('../src/components/banks/ChequeFrameCaptureModal.jsx', import.meta.url), 'utf8');
  assert.match(duesSrc, /<SupplierPaymentPrintSlip/);
  assert.match(journalSrc, /<SupplierPaymentPrintSlip/);
  assert.match(chequesSrc, /<SupplierPaymentPrintSlip/);
  assert.match(slipSrc, /onSnapshot/);
  assert.match(slipSrc, /buildSupplierVoucherQrUrl/);
  assert.match(slipSrc, /captureKind=\{captureModalKind \|\| 'cheque'\}/);
  assert.match(captureSrc, /ID_CARD_FRAME_ASPECT/);
  assert.match(urlRoutingSrc, /printVoucher/);
  assert.match(urlRoutingSrc, /printSrc/);
  assert.match(fnSrc, /cash_transactions/);
  assert.match(fnSrc, /dues_batches/);
  assert.match(fnSrc, /recipient_id/);
});

test('ID_CARD_FRAME_ASPECT, buildSupplierVoucherQrUrl, and optional recipient ID support across all payment types', () => {
  assert.equal(ID_CARD_FRAME_ASPECT, 1.585);

  const tfId = computeChequeFrameTransform({
    naturalWidth: 1712,
    naturalHeight: 1080,
    frameWidth: 856,
    aspect: ID_CARD_FRAME_ASPECT,
    zoom: 1,
    rotationDeg: 0,
  });
  assert.equal(tfId.frameHeight, 540);
  assert.equal(tfId.finalScale, 0.5);

  // Mobile companion QR URL routes directly to exact Print Voucher window
  assert.equal(
    buildSupplierVoucherQrUrl({
      origin: 'https://al-tawoos-erp.web.app/',
      originTab: 'banks',
      bankTxId: 'BNK-20261215-001',
    }),
    'https://al-tawoos-erp.web.app/#banks?module=finance&subTab=journal&recordId=BNK-20261215-001&printVoucher=1'
  );
  assert.equal(
    buildSupplierVoucherQrUrl({
      origin: 'https://al-tawoos-erp.web.app',
      originTab: 'dues_tracking',
      sourceType: 'cash_voucher',
      sourceId: 'CSH-101',
      cashTxId: 'CSH-101',
    }),
    'https://al-tawoos-erp.web.app/#dues_tracking?module=finance&subTab=suppliers&printVoucher=CSH-101&printSrc=cash_voucher'
  );
  assert.equal(
    buildSupplierVoucherQrUrl({
      origin: 'https://al-tawoos-erp.web.app',
      originTab: 'dues_tracking',
      sourceType: 'dues_batch',
      sourceId: 'BATCH-77',
      duesBatchId: 'BATCH-77',
    }),
    'https://al-tawoos-erp.web.app/#dues_tracking?module=finance&subTab=suppliers&printVoucher=BATCH-77&printSrc=dues_batch'
  );

  // Cash voucher with optional recipient ID -> separated cleanly from chequeAttachments, printable with or without ID
  const cashWithId = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'CSH-101', channel: 'cash_voucher' },
    cashDoc: {
      attachments: [
        { id: 'RECID-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,IDIMG', kind: 'recipient_id' },
      ],
    },
  });
  assert.equal(cashWithId.isCheque, false);
  assert.equal(cashWithId.canPrint, true);
  assert.equal(cashWithId.chequeAttachments.length, 0);
  assert.equal(cashWithId.recipientIdAttachments.length, 1);
  assert.equal(cashWithId.resolvedRecipientIdImage, 'data:image/jpeg;base64,IDIMG');

  // Toggle includeRecipientId = false hides ID photo from printout while keeping archive list intact
  const cashIdHidden = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'CSH-101', channel: 'cash_voucher' },
    cashDoc: {
      attachments: [
        { id: 'RECID-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,IDIMG', kind: 'recipient_id' },
      ],
    },
    includeRecipientId: false,
  });
  assert.equal(cashIdHidden.recipientIdAttachments.length, 1);
  assert.equal(cashIdHidden.resolvedRecipientIdImage, '');

  // Cheque with ONLY recipient ID (no cheque image yet) is now printable (optional cheque photo)
  const chqOnlyId = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'bank_tx', sourceId: 'BNK-2', channel: 'bank_cheque' },
    bankDoc: {
      tranxType: 'cheque_out',
      attachments: [
        { id: 'RECID-2', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,IDIMG', kind: 'recipient_id' },
      ],
    },
  });
  assert.equal(chqOnlyId.isCheque, true);
  assert.equal(chqOnlyId.hasChequeImage, false);
  assert.equal(chqOnlyId.canPrint, true);
  assert.equal(chqOnlyId.chequeAttachments.length, 0);
  assert.equal(chqOnlyId.resolvedRecipientIdImage, 'data:image/jpeg;base64,IDIMG');

  // Outgoing Bank Transaction Modal & Journal expose Save & Print Voucher and print for general outflows
  const btmSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionModal.jsx', import.meta.url), 'utf8');
  const btmJournalSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionsJournal.jsx', import.meta.url), 'utf8');
  const btmPrintIdx = btmSrc.indexOf('save_and_print');
  assert.ok(btmPrintIdx > 0);
  assert.match(btmSrc, /Save & Print Voucher/);
  assert.match(btmJournalSrc, /openPrintAfterSave/);
});

test('computeNormalizedImageDimensions preserves exact phone camera portrait & landscape ratios without distortion', () => {
  // Portrait 12MP phone shot (3024 x 4032) -> proportionally downscaled to 1350 x 1800 (ratio preserved)
  const portrait = computeNormalizedImageDimensions(3024, 4032, 1800);
  assert.equal(portrait.width, 1350);
  assert.equal(portrait.height, 1800);
  assert.ok(Math.abs(portrait.width / portrait.height - 3024 / 4032) < 0.001);

  // Landscape phone shot (4032 x 3024) -> 1800 x 1350
  const landscape = computeNormalizedImageDimensions(4032, 3024, 1800);
  assert.equal(landscape.width, 1800);
  assert.equal(landscape.height, 1350);

  // Small image below maxEdge remains untouched
  const small = computeNormalizedImageDimensions(1280, 720, 1800);
  assert.equal(small.width, 1280);
  assert.equal(small.height, 720);

  const captureSrc = fs.readFileSync(new URL('../src/components/banks/ChequeFrameCaptureModal.jsx', import.meta.url), 'utf8');
  assert.match(captureSrc, /createImageBitmap/);
  assert.match(captureSrc, /imageOrientation:\s*'from-image'/);
  assert.match(captureSrc, /ResizeObserver/);
  assert.match(captureSrc, /object-contain/);
});

test('2:1 vs 1:1 split defaults, Front+Back ID separation, company-only media, configurator & TDZ safety', () => {
  assert.equal(getDefaultVoucherSplitMode({ isCheque: true }), '2:1');
  assert.equal(getDefaultVoucherSplitMode({ isCheque: false }), '1:1');

  const metaFrontBack = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'CSH-200', channel: 'cash_voucher' },
    cashDoc: {
      attachments: [
        { id: 'RECIDF-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,FRONT', kind: 'recipient_id_front' },
        { id: 'RECIDB-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,BACK', kind: 'recipient_id_back' },
      ],
    },
  });
  assert.equal(metaFrontBack.recipientIdFrontAttachments.length, 1);
  assert.equal(metaFrontBack.recipientIdBackAttachments.length, 1);
  assert.equal(metaFrontBack.resolvedRecipientIdFrontImage, 'data:image/jpeg;base64,FRONT');
  assert.equal(metaFrontBack.resolvedRecipientIdBackImage, 'data:image/jpeg;base64,BACK');

  const metaHidden = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'CSH-200', channel: 'cash_voucher' },
    cashDoc: {
      attachments: [
        { id: 'RECIDF-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,FRONT', kind: 'recipient_id_front' },
        { id: 'RECIDB-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,BACK', kind: 'recipient_id_back' },
      ],
    },
    includeRecipientId: false,
  });
  assert.equal(metaHidden.resolvedRecipientIdFrontImage, '');
  assert.equal(metaHidden.resolvedRecipientIdBackImage, '');

  const slipSrc = fs.readFileSync(new URL('../src/components/SupplierPaymentPrintSlip.jsx', import.meta.url), 'utf8');
  assert.match(slipSrc, /MobileDeepLinkQrButton/);
  assert.match(slipSrc, /h-\[184mm\]/);
  assert.match(slipSrc, /h-\[80mm\]/);
  assert.match(slipSrc, /Recipient Signature/);
  assert.match(slipSrc, /Hander Signature/);
  assert.match(slipSrc, /Accountant/);
  assert.match(slipSrc, /Approved By/);
  assert.match(slipSrc, /isOriginal && qrDataUrl/);
  assert.equal(/setModalLang/.test(slipSrc), false);
  assert.match(slipSrc, /setModalIsAr/);

  // TDZ check: pendingPrintTxId must be declared BEFORE any useEffect referencing it in BankTransactionsJournal
  const journalSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionsJournal.jsx', import.meta.url), 'utf8');
  const declIdx = journalSrc.indexOf('const [pendingPrintTxId');
  const effectIdx = journalSrc.indexOf('[pendingPrintTxId, bankTransactions]');
  assert.ok(declIdx > 0 && effectIdx > declIdx);

  // Skill file & shared QR button existence for mobile-phone-deep-link pattern
  assert.ok(fs.existsSync(new URL('../.agent/skills/mobile-phone-deep-link/SKILL.md', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../src/components/MobileDeepLinkQrButton.jsx', import.meta.url)));
});

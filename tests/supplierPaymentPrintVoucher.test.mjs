import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CHEQUE_FRAME_ASPECT,
  computeChequeFrameTransform,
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

test('resolveSupplierPaymentPrintMeta enforces cheque image requirement while allowing Cash/Transfer', () => {
  // 1. Cheque without any image -> canPrint = false
  const chqMissing = resolveSupplierPaymentPrintMeta({
    voucherTarget: {
      sourceType: 'bank_tx',
      sourceId: 'BNK-1',
      channel: 'bank_cheque',
      attachments: [{ id: 'pdf-1', mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AAA' }],
    },
  });
  assert.equal(chqMissing.isCheque, true);
  assert.equal(chqMissing.canPrint, false);
  assert.equal(chqMissing.imageAttachments.length, 0);
  assert.match(chqMissing.undertakingAr, /لا تبرأ الذمة إلا بالصرف/);

  // 2. Cheque with multiple attachments prioritizes cheque_copy and unlocks print
  const chqReady = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'bank_tx', sourceId: 'BNK-1', channel: 'bank_cheque' },
    bankDoc: {
      tranxType: 'cheque_out',
      attachments: [
        { id: 'raw-1', mimeType: 'image/png', dataUrl: 'data:image/png;base64,RAW', kind: 'attachment' },
        { id: 'cpy-1', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,CHQ', kind: 'cheque_copy' },
      ],
    },
    batchDoc: { allocatedItems: [{ docId: 'GRN-1', releasedAmount: 15000 }] },
  });
  assert.equal(chqReady.canPrint, true);
  assert.equal(chqReady.imageAttachments.length, 2);
  assert.equal(chqReady.resolvedSelectedImage, 'data:image/jpeg;base64,CHQ');
  assert.equal(chqReady.allocatedItems.length, 1);

  // 3. Cash disbursement or Bank transfer without image -> canPrint = true
  const cashMeta = resolveSupplierPaymentPrintMeta({
    voucherTarget: { sourceType: 'cash_voucher', sourceId: 'VCH-1', channel: 'cash_voucher' },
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
  assert.match(slipSrc, /\/logo\.svg/);
  assert.match(slipSrc, /body > \*:not\(#supplier-payment-print-portal\) \{\s*display: none !important;/);
  assert.match(slipSrc, /h-\[132mm\]/);
  assert.equal(/ختم الشركة|ختم المورد|Company Stamp|Rep Sign & Stamp/.test(slipSrc), false);
  assert.match(slipSrc, /financeAttachChequeCopy/);

  const duesSrc = fs.readFileSync(new URL('../src/components/DuesTrackingMaster.jsx', import.meta.url), 'utf8');
  const journalSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionsJournal.jsx', import.meta.url), 'utf8');
  const chequesSrc = fs.readFileSync(new URL('../src/components/banks/BankChequesWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(duesSrc, /<SupplierPaymentPrintSlip/);
  assert.match(journalSrc, /<SupplierPaymentPrintSlip/);
  assert.match(chequesSrc, /<SupplierPaymentPrintSlip/);
});

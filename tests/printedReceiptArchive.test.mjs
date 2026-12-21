import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  PRINTED_RECEIPT_KIND,
  sanitizePrintSnapshotHtml,
  partitionRecordAttachments,
  tokenizeSlipHtmlForArchive,
  hydratePrintedReceiptHtml,
} from '../src/utils/printedReceiptArchiveHelpers.js';

test('sanitizePrintSnapshotHtml strips scripts, iframes, inline event handlers, and javascript URIs', () => {
  const dirty =
    '<div onclick="alert(1)"><script>steal()</script><a href="javascript:void(0)">x</a><img src="data:image/png;base64,ABC" onerror="evil()" /><iframe src="https://bad"></iframe></div>';
  const clean = sanitizePrintSnapshotHtml(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('<iframe'), false);
  assert.equal(/onclick=|onerror=/i.test(clean), false);
  assert.equal(/javascript:/i.test(clean), false);
  assert.match(clean, /data:image\/png;base64,ABC/);
});

test('partitionRecordAttachments separates standalone Cheque/ID photos from sorted printed_receipt versions', () => {
  const attachments = [
    { id: 'PRN-V2', kind: PRINTED_RECEIPT_KIND, version: 2, name: 'v2' },
    { id: 'RECIDF-1', kind: 'recipient_id_front', dataUrl: 'data:image/jpeg;base64,FRONT' },
    { id: 'CHQCPY-1', kind: 'cheque_copy', dataUrl: 'data:image/jpeg;base64,CHQ' },
    { id: 'PRN-V1', kind: PRINTED_RECEIPT_KIND, version: 1, name: 'v1' },
    { id: 'RECIDB-1', kind: 'recipient_id_back', dataUrl: 'data:image/jpeg;base64,BACK' },
  ];
  const { standaloneMedia, printedReceipts } = partitionRecordAttachments(attachments);
  assert.equal(standaloneMedia.length, 3);
  assert.equal(printedReceipts.length, 2);
  assert.deepEqual(
    printedReceipts.map((r) => r.version),
    [1, 2]
  );
});

test('tokenizeSlipHtmlForArchive & hydratePrintedReceiptHtml embed standalone ID/cheque images into printed receipt without duplicating payloads', () => {
  const chequeData = 'data:image/jpeg;base64,CHEQUE_IMAGE_BYTES';
  const idFrontData = 'data:image/jpeg;base64,ID_FRONT_BYTES';
  const idBackData = 'data:image/jpeg;base64,ID_BACK_BYTES';

  const recordAttachments = [
    { id: 'CHQCPY-10', kind: 'cheque_copy', dataUrl: chequeData },
    { id: 'RECIDF-10', kind: 'recipient_id_front', dataUrl: idFrontData },
    { id: 'RECIDB-10', kind: 'recipient_id_back', dataUrl: idBackData },
  ];

  // v1 printed before IDs were included (cheque only)
  const v1HtmlRaw = `<div><img src="${chequeData}" /><span>Company Copy v1</span></div>`;
  const tok1 = tokenizeSlipHtmlForArchive({
    rawHtml: v1HtmlRaw,
    chequeSrc: chequeData,
    recordAttachments,
  });
  assert.equal(tok1.htmlTemplate.includes(chequeData), false);
  assert.equal(tok1.mediaRefs.cheque, 'CHQCPY-10');
  assert.equal(tok1.mediaRefs.idFront, undefined);

  // v2 printed AFTER capturing ID front & back as well
  const v2HtmlRaw = `<div><img src="${chequeData}" /><img src="${idFrontData}" /><img src="${idBackData}" /></div>`;
  const tok2 = tokenizeSlipHtmlForArchive({
    rawHtml: v2HtmlRaw,
    chequeSrc: chequeData,
    idFrontSrc: idFrontData,
    idBackSrc: idBackData,
    recordAttachments,
  });
  assert.equal(tok2.htmlTemplate.includes(idFrontData), false);
  assert.equal(tok2.mediaRefs.idFront, 'RECIDF-10');
  assert.equal(tok2.mediaRefs.idBack, 'RECIDB-10');

  const hydratedV1 = hydratePrintedReceiptHtml({
    receiptAtt: { htmlTemplate: tok1.htmlTemplate, mediaRefs: tok1.mediaRefs },
    recordAttachments,
  });
  assert.equal(hydratedV1.includes(chequeData), true);
  assert.equal(hydratedV1.includes(idFrontData), false);

  const hydratedV2 = hydratePrintedReceiptHtml({
    receiptAtt: { htmlTemplate: tok2.htmlTemplate, mediaRefs: tok2.mediaRefs },
    recordAttachments,
  });
  assert.equal(hydratedV2.includes(chequeData), true);
  assert.equal(hydratedV2.includes(idFrontData), true);
  assert.equal(hydratedV2.includes(idBackData), true);
});

test('Printed receipt archive wiring spans Cloud Function, Bank, Cash Safes, Cheques, Dues Tracking, and Preview-Only Viewer', () => {
  const cfSrc = fs.readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  const idxSrc = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const viewerSrc = fs.readFileSync(new URL('../src/components/AttachmentViewerModal.jsx', import.meta.url), 'utf8');
  const supSlipSrc = fs.readFileSync(new URL('../src/components/SupplierPaymentPrintSlip.jsx', import.meta.url), 'utf8');
  const cashSlipSrc = fs.readFileSync(new URL('../src/components/CashVoucherPrintSlip.jsx', import.meta.url), 'utf8');
  const chipSrc = fs.readFileSync(new URL('../src/components/banks/BankSmartChipPopover.jsx', import.meta.url), 'utf8');
  const safesSrc = fs.readFileSync(new URL('../src/components/CashSafesMaster.jsx', import.meta.url), 'utf8');
  const chqSrc = fs.readFileSync(new URL('../src/components/banks/BankChequesWorkspace.jsx', import.meta.url), 'utf8');
  const duesSrc = fs.readFileSync(new URL('../src/components/DuesTrackingMaster.jsx', import.meta.url), 'utf8');

  assert.match(cfSrc, /export const financeArchivePrintedVoucher/);
  assert.match(cfSrc, /printedReceiptCount/);
  assert.match(cfSrc, /previewOnly:\s*true/);
  assert.match(idxSrc, /financeArchivePrintedVoucher/);

  assert.match(viewerSrc, /!isPrintedPreviewOnly/);
  assert.match(viewerSrc, /print:hidden/);
  assert.match(viewerSrc, /hydratePrintedReceiptHtml/);

  assert.match(supSlipSrc, /financeArchivePrintedVoucher/);
  assert.match(cashSlipSrc, /financeArchivePrintedVoucher/);

  assert.match(chipSrc, /partitionRecordAttachments/);
  assert.match(safesSrc, /PRINTED_RECEIPT_KIND/);
  assert.match(chqSrc, /partitionRecordAttachments/);
  assert.match(duesSrc, /partitionRecordAttachments/);
  assert.match(duesSrc, /<AttachmentViewerModal/);
});

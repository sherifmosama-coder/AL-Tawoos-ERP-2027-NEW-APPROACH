/**
 * Pure Helpers for Supplier Payment Voucher Printouts & Cheque Frame Crop Geometry
 */

export const CHEQUE_FRAME_ASPECT = 2.15;
export const ID_CARD_FRAME_ASPECT = 1.585;

/**
 * Proportionally scales image dimensions so the longest edge does not exceed `maxEdge`
 * while strictly preserving the exact natural aspect ratio (portrait or landscape).
 */
export function computeNormalizedImageDimensions(
  naturalWidth = 1000,
  naturalHeight = 500,
  maxEdge = 1800
) {
  const safeW = Math.max(1, Number(naturalWidth) || 1);
  const safeH = Math.max(1, Number(naturalHeight) || 1);
  const limit = Math.max(64, Number(maxEdge) || 1800);
  const longest = Math.max(safeW, safeH);
  const scale = longest > limit ? limit / longest : 1;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

/**
 * Builds the canonical deep-link URL to open this exact voucher's print preview window directly
 * (used by the desktop/mobile QR code on the voucher header/modal).
 */
export function buildSupplierVoucherQrUrl({
  origin = '',
  originTab = '',
  bankTxId = '',
  duesBatchId = '',
  cashTxId = '',
  sourceType = '',
  sourceId = '',
} = {}) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const cleanBankId = String(bankTxId || '').trim();
  const cleanBatchId = String(duesBatchId || '').trim();
  const cleanCashId = String(cashTxId || '').trim();
  const cleanSrcId = String(sourceId || '').trim();
  const cleanSrcType = String(sourceType || '').trim();

  if (originTab === 'banks' && cleanBankId) {
    return `${cleanOrigin}/#banks?module=finance&subTab=journal&recordId=${encodeURIComponent(cleanBankId)}&printVoucher=1`;
  }

  const targetVoucherId = cleanSrcId || cleanBankId || cleanCashId || cleanBatchId;
  if (!targetVoucherId) return cleanOrigin || '';

  const resolvedSrc =
    cleanSrcType ||
    (cleanBankId && !cleanCashId && !cleanBatchId
      ? 'bank_tx'
      : cleanCashId
        ? 'cash_voucher'
        : 'dues_batch');

  return `${cleanOrigin}/#dues_tracking?module=finance&subTab=suppliers&printVoucher=${encodeURIComponent(targetVoucherId)}&printSrc=${encodeURIComponent(resolvedSrc)}`;
}

/**
 * Computes cover-fit scale and canvas translation/rotation metrics for positioning an image
 * inside a fixed rectangular frame (`aspect` defaults to CHEQUE_FRAME_ASPECT 2.15:1 or ID_CARD_FRAME_ASPECT 1.585:1).
 */
export function computeChequeFrameTransform({
  naturalWidth = 1000,
  naturalHeight = 500,
  frameWidth = 960,
  aspect = CHEQUE_FRAME_ASPECT,
  frameHeight = Math.round(frameWidth / Math.max(0.1, Number(aspect) || CHEQUE_FRAME_ASPECT)),
  zoom = 1,
  rotationDeg = 0,
  panX = 0,
  panY = 0,
} = {}) {
  const rad = (Number(rotationDeg || 0) * Math.PI) / 180;
  const rotSwapped = Math.abs(Math.round(rotationDeg) % 180) === 90;
  const effW = rotSwapped ? naturalHeight : naturalWidth;
  const effH = rotSwapped ? naturalWidth : naturalHeight;

  const baseScale = Math.max(
    frameWidth / Math.max(1, effW),
    frameHeight / Math.max(1, effH)
  );
  const safeZoom = Math.max(0.5, Math.min(4, Number(zoom) || 1));
  const finalScale = baseScale * safeZoom;

  return {
    frameWidth,
    frameHeight,
    rad,
    finalScale,
    translateX: frameWidth / 2 + Number(panX || 0),
    translateY: frameHeight / 2 + Number(panY || 0),
  };
}

/**
 * Resolves payment method classification, image attachments (`cheque_copy` first),
 * print unlock eligibility (`canPrint`), and Arabic/English undertaking clauses.
 */
export function resolveSupplierPaymentPrintMeta({
  voucherTarget = {},
  bankDoc = null,
  cashDoc = null,
  batchDoc = null,
  selectedImageUrl = '',
  selectedRecipientIdUrl = '',
  includeRecipientId = true,
} = {}) {
  const channel = String(voucherTarget.channel || batchDoc?.paymentMethod || '').toLowerCase();
  const tranxType = String(bankDoc?.tranxType || voucherTarget.tranxType || '').toLowerCase();
  const isCheque =
    channel === 'bank_cheque' ||
    channel === 'cheque' ||
    tranxType.includes('cheque');
  const isCash =
    !isCheque &&
    (channel === 'cash_voucher' ||
      channel === 'cash' ||
      voucherTarget.sourceType === 'cash_tx' ||
      voucherTarget.sourceType === 'cash_voucher');

  const rawAttachments = [
    ...(Array.isArray(bankDoc?.attachments) ? bankDoc.attachments : []),
    ...(Array.isArray(cashDoc?.attachments) ? cashDoc.attachments : []),
    ...(Array.isArray(voucherTarget.attachments) ? voucherTarget.attachments : []),
    ...(Array.isArray(batchDoc?.attachments) ? batchDoc.attachments : []),
    ...(batchDoc?.attachment ? [batchDoc.attachment] : []),
  ];
  const seenUrls = new Set();
  const chequeAttachments = [];
  const recipientIdAttachments = [];
  rawAttachments.forEach((att, idx) => {
    if (!att) return;
    const url = String(att.dataUrl || att.url || '').trim();
    if (!url || seenUrls.has(url)) return;
    const mime = String(att.mimeType || att.type || '').toLowerCase();
    const isImage = mime.startsWith('image/') || url.startsWith('data:image/');
    if (!isImage) return;
    seenUrls.add(url);
    const kind = att.kind || 'attachment';
    const item = {
      id: att.id || `att-${idx}`,
      name: att.name || (kind === 'recipient_id' ? `Recipient ID ${idx + 1}` : `Cheque Copy ${idx + 1}`),
      dataUrl: url,
      kind,
    };
    if (kind === 'recipient_id') {
      recipientIdAttachments.push(item);
    } else {
      chequeAttachments.push(item);
    }
  });

  chequeAttachments.sort((a, b) => {
    if (a.kind === 'cheque_copy' && b.kind !== 'cheque_copy') return -1;
    if (b.kind === 'cheque_copy' && a.kind !== 'cheque_copy') return 1;
    return 0;
  });

  const resolvedSelectedImage =
    selectedImageUrl || chequeAttachments[0]?.dataUrl || '';
  const resolvedRecipientIdImage = includeRecipientId === false
    ? ''
    : (selectedRecipientIdUrl || recipientIdAttachments[0]?.dataUrl || '');

  const canPrint = !isCheque || Boolean(resolvedSelectedImage);

  const allocatedItems = Array.isArray(batchDoc?.allocatedItems) && batchDoc.allocatedItems.length > 0
    ? batchDoc.allocatedItems
    : Array.isArray(bankDoc?.duesItems) && bankDoc.duesItems.length > 0
      ? bankDoc.duesItems
      : Array.isArray(voucherTarget.allocatedItems)
        ? voucherTarget.allocatedItems
        : [];

  const undertakingAr = isCheque
    ? 'استلمت أصل الشيك أعلاه تحت التحصيل لحساب المورد، ولا تبرأ الذمة إلا بالصرف.'
    : 'استلمت المبلغ الموضح أعلاه لحساب المورد.';

  const undertakingEn = isCheque
    ? 'Received cheque above for collection; cleared upon bank payment.'
    : 'Received the payment above on behalf of the supplier.';

  return {
    isCheque,
    isCash,
    imageAttachments: chequeAttachments,
    chequeAttachments,
    recipientIdAttachments,
    resolvedSelectedImage,
    resolvedRecipientIdImage,
    canPrint,
    allocatedItems,
    undertakingAr,
    undertakingEn,
  };
}

/**
 * Pure Helpers for Supplier Payment Voucher Printouts & Cheque Frame Crop Geometry
 */

export const CHEQUE_FRAME_ASPECT = 2.15;

/**
 * Computes cover-fit scale and canvas translation/rotation metrics for positioning an image
 * inside a fixed 2.15:1 rectangular cheque frame.
 */
export function computeChequeFrameTransform({
  naturalWidth = 1000,
  naturalHeight = 500,
  frameWidth = 960,
  frameHeight = Math.round(960 / CHEQUE_FRAME_ASPECT),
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
  batchDoc = null,
  selectedImageUrl = '',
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
    ...(Array.isArray(voucherTarget.attachments) ? voucherTarget.attachments : []),
    ...(batchDoc?.attachment ? [batchDoc.attachment] : []),
  ];
  const seenUrls = new Set();
  const imageAttachments = [];
  rawAttachments.forEach((att, idx) => {
    if (!att) return;
    const url = String(att.dataUrl || att.url || '').trim();
    if (!url || seenUrls.has(url)) return;
    const mime = String(att.mimeType || att.type || '').toLowerCase();
    const isImage = mime.startsWith('image/') || url.startsWith('data:image/');
    if (!isImage) return;
    seenUrls.add(url);
    imageAttachments.push({
      id: att.id || `att-${idx}`,
      name: att.name || `Cheque Copy ${idx + 1}`,
      dataUrl: url,
      kind: att.kind || 'attachment',
    });
  });

  imageAttachments.sort((a, b) => {
    if (a.kind === 'cheque_copy' && b.kind !== 'cheque_copy') return -1;
    if (b.kind === 'cheque_copy' && a.kind !== 'cheque_copy') return 1;
    return 0;
  });

  const resolvedSelectedImage =
    selectedImageUrl || imageAttachments[0]?.dataUrl || '';

  const canPrint = !isCheque || Boolean(resolvedSelectedImage);

  const allocatedItems = Array.isArray(batchDoc?.allocatedItems) && batchDoc.allocatedItems.length > 0
    ? batchDoc.allocatedItems
    : Array.isArray(bankDoc?.duesItems) && bankDoc.duesItems.length > 0
      ? bankDoc.duesItems
      : Array.isArray(voucherTarget.allocatedItems)
        ? voucherTarget.allocatedItems
        : [];

  const undertakingAr = isCheque
    ? 'أقر أنا المندوب المفوض عن المورد باستلام أصل الشيك الموضح بياناته وصورته أعلاه تحت التحصيل لحساب المورد، ولا تبرأ ذمة الشركة نهائياً إلا بتمام صرف قيمته من البنك.'
    : 'أقر أنا المندوب المفوض عن المورد باستلام الدفعة الموضحة بياناتها أعلاه بالكامل، ويُعد هذا الإيصال مخالصة رسمية بقيمتها.';

  const undertakingEn = isCheque
    ? 'I acknowledge receiving the original cheque shown above on behalf of the supplier for collection; liability clears strictly upon bank encashment.'
    : 'I acknowledge full receipt of the payment detailed above on behalf of the supplier.';

  return {
    isCheque,
    isCash,
    imageAttachments,
    resolvedSelectedImage,
    canPrint,
    allocatedItems,
    undertakingAr,
    undertakingEn,
  };
}

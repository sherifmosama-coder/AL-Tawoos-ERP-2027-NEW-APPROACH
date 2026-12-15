/**
 * Helpers for Versioning, Sanitizing, Tokenizing, and Preview-Only Hydrating
 * of Printed Payment Vouchers & Cash Disbursement/Receipt Printouts.
 *
 * - Standalone media (cheque copies & recipient IDs) stay in `attachments[]` independently.
 * - Each time a printout is printed, an immutable version (`v1`, `v2`, ...) is saved with
 *   kind === 'printed_receipt', previewOnly === true, and lightweight tokenized media refs
 *   so Firestore documents remain small while preserving exact embedded ID/cheque photos.
 */

export const PRINTED_RECEIPT_KIND = 'printed_receipt';

/**
 * Strips any unsafe executable markup before saving or rendering HTML snapshots.
 */
export function sanitizePrintSnapshotHtml(rawHtml = '') {
  let html = String(rawHtml || '');
  html = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  html = html.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '');
  html = html.replace(/<(object|embed|meta|link)\b[^>]*>/gi, '');
  html = html.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  html = html.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
  return html;
}

/**
 * Partitions a record's `attachments` array into:
 * - `standaloneMedia`: ID photos, cheque photos, PDFs, uploaded slips (not printed_receipt)
 * - `printedReceipts`: Archived preview-only printout versions sorted by version ascending
 */
export function partitionRecordAttachments(attachments = []) {
  const list = Array.isArray(attachments) ? attachments : [];
  const standaloneMedia = [];
  const printedReceipts = [];

  list.forEach((att, idx) => {
    if (!att) return;
    if (typeof att === 'object' && att.kind === PRINTED_RECEIPT_KIND) {
      printedReceipts.push({
        ...att,
        version: Number(att.version) || printedReceipts.length + 1,
      });
    } else {
      standaloneMedia.push(att);
    }
  });

  printedReceipts.sort((a, b) => (Number(a.version) || 0) - (Number(b.version) || 0) || idxFallbackCompare(a, b));
  return { standaloneMedia, printedReceipts };
}

function idxFallbackCompare(a, b) {
  return String(a?.printedAt || a?.uploadedAt || '').localeCompare(String(b?.printedAt || b?.uploadedAt || ''));
}

/**
 * Replaces heavy base64 data-URLs inside rendered A4 HTML with lightweight attachment tokens
 * so repeated printed versions do not bloat Firestore documents beyond 1 MiB.
 */
export function tokenizeSlipHtmlForArchive({
  rawHtml = '',
  chequeSrc = '',
  idFrontSrc = '',
  idBackSrc = '',
  recordAttachments = [],
} = {}) {
  let html = sanitizePrintSnapshotHtml(rawHtml);
  const atts = Array.isArray(recordAttachments) ? recordAttachments : [];

  const findAttBySrc = (srcUrl, preferredKinds = []) => {
    const clean = String(srcUrl || '').trim();
    if (!clean) return null;
    const byUrl = atts.find((a) => String(a?.dataUrl || a?.url || '').trim() === clean);
    if (byUrl) return byUrl;
    for (const k of preferredKinds) {
      const m = atts.find((a) => a?.kind === k);
      if (m) return m;
    }
    return null;
  };

  const slots = [
    { token: '{{MEDIA:cheque}}', src: chequeSrc, key: 'cheque', kinds: ['cheque_copy', 'attachment'] },
    { token: '{{MEDIA:idFront}}', src: idFrontSrc, key: 'idFront', kinds: ['recipient_id_front', 'recipient_id'] },
    { token: '{{MEDIA:idBack}}', src: idBackSrc, key: 'idBack', kinds: ['recipient_id_back'] },
  ];

  const mediaRefs = {};
  const fallbackMedia = {};

  slots.forEach(({ token, src, key, kinds }) => {
    const cleanSrc = String(src || '').trim();
    if (!cleanSrc) return;
    const matchedAtt = findAttBySrc(cleanSrc, kinds);
    if (matchedAtt?.id) {
      mediaRefs[key] = matchedAtt.id;
    } else {
      // Compact fallback if user printed before attachment upload finished
      fallbackMedia[key] = cleanSrc;
    }
    html = html.split(cleanSrc).join(token);
  });

  return {
    htmlTemplate: html,
    mediaRefs,
    fallbackMedia,
  };
}

/**
 * Restores a tokenized archived printed receipt snapshot for Preview-Only display
 * using the record's standalone attachments (and fallbackMedia if any).
 */
export function hydratePrintedReceiptHtml({
  receiptAtt = {},
  recordAttachments = [],
} = {}) {
  const rawHtml = String(receiptAtt?.htmlTemplate || receiptAtt?.html || '');
  if (!rawHtml) return '';

  const atts = Array.isArray(recordAttachments) ? recordAttachments : [];
  const mediaRefs = receiptAtt?.mediaRefs || {};
  const fallbackMedia = receiptAtt?.fallbackMedia || {};

  const resolveSlotSrc = (key, fallbackKinds = []) => {
    const refId = mediaRefs[key];
    if (refId) {
      const byId = atts.find((a) => a?.id === refId);
      if (byId && (byId.dataUrl || byId.url)) {
        return String(byId.dataUrl || byId.url);
      }
    }
    if (fallbackMedia[key]) {
      return String(fallbackMedia[key]);
    }
    for (const k of fallbackKinds) {
      const byKind = atts.find((a) => a?.kind === k && (a.dataUrl || a.url));
      if (byKind) return String(byKind.dataUrl || byKind.url);
    }
    return '';
  };

  let hydrated = rawHtml;
  const resolvedSlots = [
    { token: '{{MEDIA:cheque}}', src: resolveSlotSrc('cheque', ['cheque_copy', 'attachment']) },
    { token: '{{MEDIA:idFront}}', src: resolveSlotSrc('idFront', ['recipient_id_front', 'recipient_id']) },
    { token: '{{MEDIA:idBack}}', src: resolveSlotSrc('idBack', ['recipient_id_back']) },
  ];

  resolvedSlots.forEach(({ token, src }) => {
    hydrated = hydrated.split(token).join(src || '');
  });

  return sanitizePrintSnapshotHtml(hydrated);
}

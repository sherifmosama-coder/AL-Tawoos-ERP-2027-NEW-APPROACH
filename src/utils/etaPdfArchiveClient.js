import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

/**
 * Resolves a Blob URL from a raw `data:application/pdf;base64,...` string OR a
 * gzip-compressed Base64 archive record, then opens or downloads the permanent ETA PDF.
 */
async function extractPdfBlobFromArchiveRecord(archive = {}) {
  if (archive?.encoding === 'gzip_base64' && archive?.dataBase64) {
    const bstr = atob(archive.dataBase64);
    const bytes = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i += 1) {
      bytes[i] = bstr.charCodeAt(i);
    }
    if (typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('gzip');
      const decompressedStream = new Blob([bytes]).stream().pipeThrough(ds);
      const buf = await new Response(decompressedStream).arrayBuffer();
      return new Blob([buf], { type: 'application/pdf' });
    }
    return new Blob([bytes], { type: 'application/gzip' });
  }

  const dataUrl = String(archive?.dataUrl || '').trim();
  if (!dataUrl) return null;
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  const bstr = atob(parts[1]);
  const bytes = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i += 1) {
    bytes[i] = bstr.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'application/pdf' });
}

/**
 * Opens or downloads the permanently archived official ETA PDF from Firestore (`eta_pdf_archives/{docId}`),
 * automatically fetching & archiving from ETA on-demand if `docItem.etaUuid` exists and archive is missing.
 */
export async function openOrArchiveEtaPdf({
  db,
  functions,
  docItem = {},
  currentUser = {},
  download = false,
  forceRefreshFromEta = false,
} = {}) {
  const docId = String(docItem?.docId || docItem?.id || '').trim();
  if (!docId) throw new Error('Document ID is required.');

  let archiveRecord = null;
  if (!forceRefreshFromEta && docItem?.etaPdfArchived) {
    const snap = await getDoc(doc(db, 'eta_pdf_archives', docId));
    if (snap.exists()) {
      archiveRecord = snap.data();
    }
  }

  if (!archiveRecord) {
    const fn = httpsCallable(functions, 'salesArchiveEtaPdf');
    const res = await fn({ docId, currentUser });
    archiveRecord = res?.data || null;
  }

  if (!archiveRecord) {
    throw new Error('Archived ETA PDF is not available.');
  }

  const blob = await extractPdfBlobFromArchiveRecord(archiveRecord);
  if (!blob) {
    throw new Error('Invalid archived ETA PDF data.');
  }

  const fileName =
    archiveRecord.fileName ||
    docItem.etaPdfFileName ||
    `ETA-${docItem.serialNo || docId}.pdf`;
  const blobUrl = URL.createObjectURL(blob);

  if (download) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
  } else {
    const win = window.open(blobUrl, '_blank');
    if (!win) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  }

  return archiveRecord;
}

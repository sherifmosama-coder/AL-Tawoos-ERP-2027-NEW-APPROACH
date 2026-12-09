/**
 * Bank Statement PDF Compression, Chunking & Firestore Persistence Helpers
 * - Supports multi-page bank statement PDFs up to 5 MB without requiring a paid Cloud Storage bucket
 * - Gzip-compresses when beneficial (`CompressionStream('gzip')`) and chunks Base64 into
 *   <= 650,000 character docs inside `bank_statement_blobs` (well within Firestore's 1 MiB limit)
 * - Keeps lightweight metadata in `bank_statements` so live snapshots never download binary blobs
 */

import {
  collection,
  doc,
  getDoc,
  writeBatch,
} from 'firebase/firestore';

export const MAX_BANK_STATEMENT_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_STATEMENT_BLOB_CHUNK_CHARS = 650000;

function uint8ToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode.apply(null, slice));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(b64) {
  const bstr = atob(b64);
  const bytes = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i += 1) {
    bytes[i] = bstr.charCodeAt(i);
  }
  return bytes;
}

export async function compressAndChunkPdfFile(file) {
  if (!file) {
    throw new Error('Please choose a PDF file.');
  }
  const lowerName = String(file.name || '').toLowerCase();
  const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
  if (!isPdf) {
    throw new Error('Only PDF files (.pdf) are allowed for bank statements.');
  }
  if (file.size > MAX_BANK_STATEMENT_PDF_BYTES) {
    throw new Error(
      `PDF exceeds the 5 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB). Please compress or split the statement.`
    );
  }

  const rawBuf = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuf);
  let payloadBytes = rawBytes;
  let blobEncoding = 'raw_base64';

  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('gzip');
      const compressedStream = new Blob([rawBytes]).stream().pipeThrough(cs);
      const compressedBuf = await new Response(compressedStream).arrayBuffer();
      const compressedBytes = new Uint8Array(compressedBuf);
      if (compressedBytes.length > 0 && compressedBytes.length < rawBytes.length) {
        payloadBytes = compressedBytes;
        blobEncoding = 'gzip_base64';
      }
    } catch {
      // Fallback cleanly to raw Base64 if gzip stream fails
    }
  }

  const b64 = uint8ToBase64(payloadBytes);
  const chunks = [];
  for (let offset = 0; offset < b64.length; offset += MAX_STATEMENT_BLOB_CHUNK_CHARS) {
    chunks.push(b64.slice(offset, offset + MAX_STATEMENT_BLOB_CHUNK_CHARS));
  }

  return {
    fileName: file.name || 'statement.pdf',
    fileSizeBytes: file.size,
    compressedBytes: payloadBytes.length,
    blobEncoding,
    chunks,
    blobChunkCount: chunks.length,
  };
}

async function commitBatchedOps(db, ops = []) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    ops.slice(i, i + 400).forEach((fn) => fn(batch));
    await batch.commit();
  }
}

export async function saveBankStatementWithPdf({
  db,
  existingStatement = null,
  bankAccount = {},
  periodStart,
  periodEnd,
  statementClosingBalance,
  erpBalanceAtSave,
  notes = '',
  pdfFile = null,
  currentUser = {},
}) {
  if (!db) throw new Error('Firestore instance is required.');
  const bankAccountId = String(bankAccount.id || existingStatement?.bankAccountId || '').trim();
  if (!bankAccountId) throw new Error('Bank account is required.');
  if (!periodStart || !periodEnd) throw new Error('Statement period start and end dates are required.');
  if (periodEnd < periodStart) throw new Error('Period end date cannot be earlier than start date.');

  const nowIso = new Date().toISOString();
  const statementId =
    existingStatement?.id ||
    `BSTMT-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

  let blobMeta = {
    fileName: existingStatement?.fileName || '',
    fileSizeBytes: Number(existingStatement?.fileSizeBytes || 0),
    compressedBytes: Number(existingStatement?.compressedBytes || 0),
    blobEncoding: existingStatement?.blobEncoding || 'raw_base64',
    blobChunkCount: Number(existingStatement?.blobChunkCount || 0),
    blobId: existingStatement?.blobId || '',
  };

  let newChunks = null;
  let oldBlobIdToDelete = '';
  let oldChunkCountToDelete = 0;

  if (pdfFile) {
    const packed = await compressAndChunkPdfFile(pdfFile);
    if (existingStatement?.blobId && existingStatement?.blobChunkCount > 0) {
      oldBlobIdToDelete = existingStatement.blobId;
      oldChunkCountToDelete = Number(existingStatement.blobChunkCount) || 0;
    }
    const newBlobId = `BBLOB-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    blobMeta = {
      fileName: packed.fileName,
      fileSizeBytes: packed.fileSizeBytes,
      compressedBytes: packed.compressedBytes,
      blobEncoding: packed.blobEncoding,
      blobChunkCount: packed.blobChunkCount,
      blobId: newBlobId,
    };
    newChunks = packed.chunks;
  } else if (!existingStatement || !blobMeta.blobId || blobMeta.blobChunkCount <= 0) {
    throw new Error('Please upload a PDF bank statement.');
  }

  const actorName =
    currentUser?.name || currentUser?.nameAr || currentUser?.email || 'Admin';
  const actorId = currentUser?.id || 'system';

  const recordPayload = {
    id: statementId,
    bankAccountId,
    bankGroup: bankAccount.bankGroup || existingStatement?.bankGroup || '',
    bankAccountNameAr:
      bankAccount.bankNameAr || existingStatement?.bankAccountNameAr || '',
    bankAccountNameEn:
      bankAccount.accountLabel ||
      bankAccount.bankNameEn ||
      existingStatement?.bankAccountNameEn ||
      '',
    currency: bankAccount.currency || existingStatement?.currency || 'EGP',
    periodStart: String(periodStart).slice(0, 10),
    periodEnd: String(periodEnd).slice(0, 10),
    statementClosingBalance: Number(Number(statementClosingBalance || 0).toFixed(2)),
    erpBalanceAtSave: Number(Number(erpBalanceAtSave || 0).toFixed(2)),
    notes: String(notes || '').trim(),
    fileType: 'application/pdf',
    ...blobMeta,
    isDeleted: false,
    uploadedBy: existingStatement?.uploadedBy || actorName,
    uploadedByUserId: existingStatement?.uploadedByUserId || actorId,
    updatedBy: actorName,
    updatedByUserId: actorId,
    createdAt: existingStatement?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const ops = [];

  if (newChunks && newChunks.length > 0) {
    newChunks.forEach((chunkData, idx) => {
      const chunkRef = doc(db, 'bank_statement_blobs', `${blobMeta.blobId}__p${idx}`);
      ops.push((batch) =>
        batch.set(chunkRef, {
          id: `${blobMeta.blobId}__p${idx}`,
          blobId: blobMeta.blobId,
          statementId,
          bankAccountId,
          chunkIndex: idx,
          totalChunks: newChunks.length,
          data: chunkData,
          updatedAt: nowIso,
        })
      );
    });
  }

  ops.push((batch) =>
    batch.set(doc(db, 'bank_statements', statementId), recordPayload, { merge: true })
  );

  if (oldBlobIdToDelete && oldChunkCountToDelete > 0) {
    for (let i = 0; i < oldChunkCountToDelete; i += 1) {
      ops.push((batch) =>
        batch.delete(doc(db, 'bank_statement_blobs', `${oldBlobIdToDelete}__p${i}`))
      );
    }
  }

  await commitBatchedOps(db, ops);
  return recordPayload;
}

export async function deleteBankStatementAndBlobs({ db, statement }) {
  if (!db || !statement?.id) return;
  const ops = [
    (batch) => batch.delete(doc(db, 'bank_statements', statement.id)),
  ];
  const chunkCount = Math.max(0, Number(statement.blobChunkCount || 0));
  if (statement.blobId && chunkCount > 0) {
    for (let i = 0; i < chunkCount; i += 1) {
      ops.push((batch) =>
        batch.delete(doc(db, 'bank_statement_blobs', `${statement.blobId}__p${i}`))
      );
    }
  }
  await commitBatchedOps(db, ops);
}

export async function loadBankStatementPdfBlob({ db, statement }) {
  if (!db || !statement?.blobId || !statement?.blobChunkCount) {
    throw new Error('Statement PDF blob metadata is missing.');
  }
  const chunkRefs = Array.from({ length: Number(statement.blobChunkCount) }, (_, idx) =>
    doc(db, 'bank_statement_blobs', `${statement.blobId}__p${idx}`)
  );
  const snaps = await Promise.all(chunkRefs.map((r) => getDoc(r)));
  const missingIdx = snaps.findIndex((s) => !s.exists());
  if (missingIdx >= 0) {
    throw new Error(`Statement PDF chunk #${missingIdx + 1} could not be found.`);
  }

  const combinedB64 = snaps.map((s) => String(s.data()?.data || '')).join('');
  if (!combinedB64) {
    throw new Error('Statement PDF payload is empty.');
  }

  const payloadBytes = base64ToUint8(combinedB64);
  if (statement.blobEncoding === 'gzip_base64') {
    if (typeof DecompressionStream !== 'function') {
      return new Blob([payloadBytes], { type: 'application/gzip' });
    }
    const ds = new DecompressionStream('gzip');
    const decompressedStream = new Blob([payloadBytes]).stream().pipeThrough(ds);
    const buf = await new Response(decompressedStream).arrayBuffer();
    return new Blob([buf], { type: 'application/pdf' });
  }

  return new Blob([payloadBytes], { type: 'application/pdf' });
}

export async function openBankStatementPdf({ db, statement, download = false }) {
  const blob = await loadBankStatementPdfBlob({ db, statement });
  const fileName = statement.fileName || `statement-${statement.periodStart}_${statement.periodEnd}.pdf`;
  const blobUrl = URL.createObjectURL(blob);

  if (download) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    return;
  }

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
